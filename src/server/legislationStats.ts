/**
 * Live figures about Ukrainian legislation for the home page, taken from the
 * Verkhovna Rada open-data portal (data.rada.gov.ua). Nothing here is invented:
 * totals are the counters the portal prints on its list pages, and the activity
 * numbers are counted from its "new documents" and "updated documents" feeds.
 *
 * Cached in memory so the portal is hit at most a few times per hour.
 */

const HOST = 'https://data.rada.gov.ua';
const CACHE_TTL_MS = 60 * 60 * 1000;
const TIMEOUT_MS = Number(process.env.RADA_FETCH_TIMEOUT_MS) || 15_000;

// Publisher ids and document type ids used by the portal.
const ORG_RADA = 1;
const ORG_CABINET = 2;
const ORG_PRESIDENT = 4;
const TYPE_LAW = 1;

export interface LegislationAct {
  radaId: string;
  number: string;
  title: string;
  date: string; // YYYY-MM-DD
}

export interface LegislationStats {
  totals: {
    all: number | null;
    rada: number | null;
    international: number | null;
    minjust: number | null;
  };
  today: string;
  presidentToday: number;
  presidentWeek: number;
  lawsMonth: number;
  cabinetMonth: number;
  newDocuments: number;
  updatedDocuments: number;
  latestLaws: LegislationAct[];
  latestEditions: LegislationAct[];
  fetchedAt: string;
  source: string;
}

interface FeedItem {
  nreg?: string;
  nazva?: string;
  n_vlas?: string;
  orgid?: number;
  typ?: number;
  orgdat?: number;
  poddat?: number;
}

let cache: { at: number; data: LegislationStats } | null = null;
let inflight: Promise<LegislationStats> | null = null;

function withToken(path: string): string {
  const url = new URL(path, HOST);
  const token = process.env.RADA_OPEN_DATA_TOKEN?.trim();
  if (token) url.searchParams.set('token', token);
  return url.toString();
}

async function get(path: string, accept: string): Promise<string | null> {
  try {
    const res = await fetch(withToken(path), {
      headers: { 'User-Agent': 'OpenData', Accept: accept, 'Accept-Language': 'uk-UA,uk;q=0.9' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/** The portal prints "<h1>Назва <small> <b>[296054]</b>" on each list page. */
async function pageCount(path: string): Promise<number | null> {
  const html = await get(path, 'text/html');
  const m = html?.match(/<h1>[^<]*<small>\s*<b>\[(\d+)\]/);
  return m ? Number(m[1]) : null;
}

async function feed(path: string): Promise<FeedItem[]> {
  const text = await get(path, 'application/json');
  if (!text?.trim().startsWith('{')) return [];
  try {
    const data = JSON.parse(text) as { list?: FeedItem[] };
    return Array.isArray(data.list) ? data.list : [];
  } catch {
    return [];
  }
}

function ymd(n: number | undefined): string | null {
  if (!n) return null;
  const s = String(n);
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;
}

function kyivToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());
}

function daysAgo(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function toAct(x: FeedItem, date: string | null): LegislationAct | null {
  if (!x.nreg || !x.nazva || !date) return null;
  return { radaId: x.nreg, number: x.n_vlas || x.nreg, title: x.nazva, date };
}

async function load(): Promise<LegislationStats> {
  const today = kyivToday();
  const weekAgo = daysAgo(today, 6);
  const monthAgo = daysAgo(today, 29);

  // Sequential on purpose: the portal throttles bursts.
  const all = await pageCount('/laws/main/a');
  const rada = await pageCount('/laws/main/o');
  const international = await pageCount('/laws/main/c');
  const minjust = await pageCount('/laws/main/m');
  const fresh = await feed('/laws/main/n.json');
  const updated = await feed('/laws/main/r.json');

  const adopted = (x: FeedItem) => ymd(x.orgdat) ?? '';
  const president = fresh.filter((x) => x.orgid === ORG_PRESIDENT);
  const laws = fresh.filter((x) => x.orgid === ORG_RADA && x.typ === TYPE_LAW);

  const latestLaws = laws
    .sort((a, b) => adopted(b).localeCompare(adopted(a)))
    .map((x) => toAct(x, ymd(x.orgdat)))
    .filter((x): x is LegislationAct => x !== null)
    .slice(0, 5);

  // In the "updated" feed poddat is the date of the newest edition.
  const seen = new Set<string>();
  const latestEditions = updated
    .filter((x) => x.orgid === ORG_RADA && x.typ === TYPE_LAW)
    .sort((a, b) => (b.poddat ?? 0) - (a.poddat ?? 0))
    .map((x) => toAct(x, ymd(x.poddat)))
    .filter((x): x is LegislationAct => x !== null && !seen.has(x.radaId) && Boolean(seen.add(x.radaId)))
    .slice(0, 5);

  return {
    totals: { all, rada, international, minjust },
    today,
    presidentToday: president.filter((x) => adopted(x) === today).length,
    presidentWeek: president.filter((x) => adopted(x) >= weekAgo).length,
    lawsMonth: laws.filter((x) => adopted(x) >= monthAgo).length,
    cabinetMonth: fresh.filter((x) => x.orgid === ORG_CABINET && adopted(x) >= monthAgo).length,
    newDocuments: fresh.length,
    updatedDocuments: updated.length,
    latestLaws,
    latestEditions,
    fetchedAt: new Date().toISOString(),
    source: 'data.rada.gov.ua',
  };
}

export async function getLegislationStats(): Promise<LegislationStats> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  if (!inflight) {
    inflight = load()
      .then((data) => {
        // Keep the previous figures if the portal was unreachable this time.
        const empty = data.totals.all === null && data.newDocuments === 0;
        if (!empty) cache = { at: Date.now(), data };
        // Nothing came back: retry in five minutes instead of caching the gap for an hour.
        else if (!cache) cache = { at: Date.now() - CACHE_TTL_MS + 5 * 60 * 1000, data };
        return cache?.data ?? data;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}
