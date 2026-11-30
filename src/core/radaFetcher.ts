/**
 * Hybrid acquisition module for Verkhovna Rada Open Data Portal (data.rada.gov.ua).
 * Strictly enforces domain allow-list and conditional HTTP caching.
 */
import { formatUaDate } from '../utils/dateFormat.ts';

export interface RadaFetchResult {
  radaId: string;
  title: string;
  kind: string;
  edDate: string;
  rawText: string;
  lastModified: string | null;
  notModified?: boolean;
}

export type RadaEditionCategory = 'active' | 'historical' | 'scheduled';

export interface RadaEditionOption {
  edDate: string; // YYYY-MM-DD
  edCode: string; // edYYYYMMDD or 'current'
  label: string;
  isCurrent: boolean;
  isScheduled?: boolean;
  category?: RadaEditionCategory;
  sourceNote?: string;
}

export interface RadaConditionalEdition {
  edCode: string; // e.g. 'ed30000101'
  isConditional: true;
  effectiveDate: null;
  statusLabel: string;
  sourceNote: string;
}

export interface RadaDiscoveryResult {
  radaId: string;
  title: string;
  kind: string;
  docStatus?: string | null;
  isNotInForce?: boolean;
  currentEdDate: string | null;
  editions: RadaEditionOption[];
  conditionalEditions: RadaConditionalEdition[];
  cardAvailable: boolean;
}

export class RadaPortalError extends Error {
  code: 'InvalidReference' | 'DocumentNotFound' | 'PortalUnavailable';
  statusCode: number;
  recommendedAction: string;
  upstreamStatus?: number;

  constructor(
    code: 'InvalidReference' | 'DocumentNotFound' | 'PortalUnavailable',
    statusCode: number,
    message: string,
    recommendedAction: string,
    upstreamStatus?: number
  ) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.recommendedAction = recommendedAction;
    this.upstreamStatus = upstreamStatus;
  }
}

const ALLOWED_AUTOMATED_HOST = 'data.rada.gov.ua';
// The portal often takes 6–9 s for large acts; override with RADA_FETCH_TIMEOUT_MS if needed.
// This module is also bundled into the browser (query parsing), where `process` does not exist.
const RADA_FETCH_TIMEOUT_MS =
  Number(typeof process !== 'undefined' ? process.env?.RADA_FETCH_TIMEOUT_MS : undefined) || 15_000;
const MIN_REQUEST_INTERVAL_MS = 900;
let lastRadaRequestAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function enforceRateLimit(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastRadaRequestAt;
  if (lastRadaRequestAt > 0 && elapsed < MIN_REQUEST_INTERVAL_MS) {
    await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
  }
  lastRadaRequestAt = Date.now();
}

export interface ParsedRadaQueryResult {
  kind: 'url' | 'code' | 'search';
  radaId: string | null;
  extractedEdDate: string | null;
  cleanQuery: string;
}

const KNOWN_RADA_HOSTS = new Set(['data.rada.gov.ua']);

/**
 * Parse a user query into a URL, direct act code/number (e.g. "1700-18", "1700-VII", "254к/96-вр"),
 * or a free-text title search query. Optionally extracts /edYYYYMMDD from a portal URL.
 */
export function parseRadaQuery(query: string): ParsedRadaQueryResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return { kind: 'search', radaId: null, extractedEdDate: null, cleanQuery: '' };
  }

  const normalizedUrlCandidate = /^data\.rada\.gov\.ua\//i.test(trimmed)
    ? `https://${trimmed}`
    : trimmed;

  if (/^https?:\/\//i.test(normalizedUrlCandidate)) {
    let url: URL;
    try {
      url = new URL(normalizedUrlCandidate);
    } catch {
      throw new RadaPortalError(
        'InvalidReference',
        400,
        'Не вдалося розпізнати акт за вказаним посиланням',
        'Перевірте коректність URL-адреси'
      );
    }

    if (!KNOWN_RADA_HOSTS.has(url.hostname.toLowerCase())) {
      throw new RadaPortalError(
        'InvalidReference',
        400,
        'Підтримуються лише посилання відкритого порталу data.rada.gov.ua',
        'Введіть номер акта, назву або посилання на data.rada.gov.ua'
      );
    }

    const decodedPath = decodeURIComponent(url.pathname);
    const match = decodedPath.match(/\/laws\/(?:show|card)\/(.+)$/i);
    if (!match) {
      throw new RadaPortalError(
        'InvalidReference',
        400,
        'Не вдалося визначити ідентифікатор акта в посиланні',
        'Приклад: https://data.rada.gov.ua/laws/show/1700-18'
      );
    }

    let rawTail = match[1].replace(/\.(txt|json|html|xml)$/i, '').replace(/\/+$/, '');
    let extractedEdDate: string | null = null;
    const edSuffixMatch = rawTail.match(/\/ed(\d{8})(?:\/.*)?$/i);
    if (edSuffixMatch) {
      extractedEdDate = normalizeRadaDate(edSuffixMatch[1]);
      rawTail = rawTail.slice(0, edSuffixMatch.index);
    }
    rawTail = rawTail.replace(/\/print$/i, '');

    if (!rawTail) {
      throw new RadaPortalError(
        'InvalidReference',
        400,
        'Не вдалося визначити код акта у посиланні',
        'Приклад: https://data.rada.gov.ua/laws/show/1700-18'
      );
    }

    return {
      kind: 'url',
      radaId: rawTail,
      extractedEdDate,
      cleanQuery: trimmed,
    };
  }

  // Strip common Ukrainian number prefixes like "Закон України № 1700-VII", "№1700-18"
  const strippedCode = trimmed
    .replace(/^(?:закон\s+україни|закон|кодекс|постанова|указ|наказ|розпорядження)?\s*№\s*/i, '')
    .replace(/^№\s*/i, '')
    .trim();

  // Direct VRU registration code or official act number (contains '-' or '/' and digits, no spaces)
  if (
    !/\s/.test(strippedCode) &&
    /[0-9]/.test(strippedCode) &&
    /[-/]/.test(strippedCode) &&
    /^[a-zа-яіїєґ0-9_/-]{2,40}$/i.test(strippedCode)
  ) {
    return {
      kind: 'code',
      radaId: strippedCode,
      extractedEdDate: null,
      cleanQuery: strippedCode,
    };
  }

  return {
    kind: 'search',
    radaId: null,
    extractedEdDate: null,
    cleanQuery: trimmed,
  };
}

/**
 * Parse Open Data URL or act code/number like "1700-18", "1700-VII", "254к/96-вр",
 * or "https://data.rada.gov.ua/laws/show/1700-18".
 */
export function parseRadaIdentifier(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new RadaPortalError(
      'InvalidReference',
      400,
      'Не вдалося розпізнати акт за порожнім запитом',
      'Введіть код або номер акта (наприклад, 1700-18, 1700-VII), назву або посилання з data.rada.gov.ua'
    );
  }

  const parsed = parseRadaQuery(trimmed);
  if (parsed.radaId) {
    return parsed.radaId;
  }

  const cleanCode = trimmed.replace(/^№\s*/i, '');
  if (!/^[a-zа-яіїєґ0-9_/-]{2,40}$/i.test(cleanCode)) {
    throw new RadaPortalError(
      'InvalidReference',
      400,
      'Запит схожий на назву документа — оберіть акт зі списку результатів пошуку або введіть точний номер (напр., 1700-18 чи 1700-VII)',
      'Приклад коду: 1700-18, 1700-VII або 254к/96-вр'
    );
  }

  return cleanCode;
}

async function decodeResponseText(res: Response): Promise<string> {
  const contentType = res.headers.get('content-type') ?? '';
  const buf = await res.arrayBuffer();
  if (/windows-1251|cp1251/i.test(contentType)) {
    return new TextDecoder('windows-1251').decode(buf);
  }
  const utf8Text = new TextDecoder('utf-8').decode(buf);
  if (/charset\s*=\s*["']?windows-1251/i.test(utf8Text.slice(0, 1024))) {
    return new TextDecoder('windows-1251').decode(buf);
  }
  return utf8Text;
}

function isWafChallengeHtml(text: string): boolean {
  const head = text.slice(0, 4096);
  return (
    /<title>\s*(?:Just a moment\.\.\.|Attention Required!|Access denied)/i.test(head) ||
    /cf-browser-verification|__cf_chl_|challenge-platform/i.test(head)
  );
}

interface ParsedDateParts {
  iso: string;
  year: number;
  edCode: string;
  isSentinel: boolean;
}

function parseRadaDateParts(raw: string | undefined | null): ParsedDateParts | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s || /^0+$/.test(s)) return null;

  let y = '';
  let m = '';
  let d = '';

  const isoDate = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const isoPrefix = !isoDate ? s.match(/^(\d{4})-(\d{2})-(\d{2})T/) : null;
  const edCode = !isoDate && !isoPrefix ? s.match(/^ed(\d{4})(\d{2})(\d{2})(?:[a-z0-9_-]*)?$/i) : null;
  const yyyymmdd = !isoDate && !isoPrefix && !edCode ? s.match(/^(\d{4})(\d{2})(\d{2})$/) : null;
  const ddmmyyyy = !isoDate && !isoPrefix && !edCode && !yyyymmdd ? s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/) : null;

  if (isoDate) {
    [, y, m, d] = isoDate;
  } else if (isoPrefix) {
    [, y, m, d] = isoPrefix;
  } else if (edCode) {
    [, y, m, d] = edCode;
  } else if (yyyymmdd) {
    [, y, m, d] = yyyymmdd;
  } else if (ddmmyyyy) {
    [, d, m, y] = ddmmyyyy;
  } else {
    return null;
  }

  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  if (!Number.isInteger(year) || year < 1917 || year > 9999) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }

  const isSentinel = year >= 2100;
  return {
    iso: `${y}-${m}-${d}`,
    year,
    edCode: `ed${y}${m}${d}`,
    isSentinel,
  };
}

export function normalizeRadaDate(raw: string | undefined | null): string | null {
  const parsed = parseRadaDateParts(raw);
  if (!parsed || parsed.isSentinel) return null;
  const maxYear = new Date().getUTCFullYear() + 15;
  if (parsed.year > maxYear) return null;
  return parsed.iso;
}

function classifyConditionalStatus(note: string): string {
  const lower = note.toLowerCase();
  if (/воєнн/.test(lower)) {
    return 'Після припинення або скасування воєнного стану';
  }
  if (/порядок\s+(?:набрання|введення|внесення)|особлив\w*\s+порядок/.test(lower)) {
    return 'Особливий порядок набрання чинності / внесення змін';
  }
  if (/ратифік|угода|договор/.test(lower)) {
    return 'Після ратифікації або настання умови';
  }
  return 'Дата набрання чинності не визначена';
}

function detectNotInForceStatus(rawStatus: unknown): { docStatus: string | null; isNotInForce: boolean } {
  if (typeof rawStatus !== 'string') return { docStatus: null, isNotInForce: false };
  const trimmed = rawStatus.trim();
  if (!trimmed) return { docStatus: null, isNotInForce: false };
  const isNotInForce = /не\s+набра[вл]/i.test(trimmed);
  return { docStatus: trimmed, isNotInForce };
}

export function dateToEdCode(edDate: string): string | null {
  const norm = normalizeRadaDate(edDate);
  if (!norm) return null;
  return `ed${norm.replace(/-/g, '')}`;
}

function buildHeaders(
  profile: 'openData' | 'browser',
  accept: string,
  ifModifiedSince?: string | null,
  token?: string
): Record<string, string> {
  const base: Record<string, string> =
    profile === 'openData'
      ? {
          'User-Agent': 'OpenData',
          Accept: accept,
          'Accept-Language': 'uk-UA,uk;q=0.9,en-US;q=0.8,en;q=0.7',
          Referer: 'https://data.rada.gov.ua/open',
        }
      : {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: accept,
          'Accept-Language': 'uk-UA,uk;q=0.9,en-US;q=0.8,en;q=0.7',
          Referer: 'https://data.rada.gov.ua/open',
        };

  if (ifModifiedSince) {
    base['If-Modified-Since'] = ifModifiedSince;
  }
  if (token) {
    base.Authorization = `Bearer ${token}`;
  }
  return base;
}

function assertAllowedOpenDataUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.hostname.toLowerCase() !== ALLOWED_AUTOMATED_HOST) {
    throw new RadaPortalError(
      'InvalidReference',
      400,
      'Дозволено звернення виключно до data.rada.gov.ua',
      'Перевірте налаштування джерела відкритих даних'
    );
  }
  return parsed;
}

function withOptionalToken(rawUrl: string, token?: string): string {
  const parsed = assertAllowedOpenDataUrl(rawUrl);
  if (token) {
    parsed.searchParams.set('token', token);
  }
  return parsed.toString();
}

function extractTitleFromRawText(rawText: string, radaId: string): string {
  const htmlTitle = rawText.match(/<title>([^<]{5,240})<\/title>/i);
  if (htmlTitle?.[1]) {
    return htmlTitle[1].replace(/\s*\|.*$/, '').trim();
  }
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/<[^>]+>/g, '').trim())
    .filter(Boolean);
  for (let i = 0; i < Math.min(8, lines.length); i++) {
    const l = lines[i];
    if (
      l.length > 5 &&
      l.length < 220 &&
      !/^(?:\(|{)?\s*(?:із змінами|відомості|офіційний|ввр)/i.test(l) &&
      !/^ЗАКОН УКРАЇНИ$/i.test(l)
    ) {
      return l;
    }
  }
  return `Нормативно-правовий акт № ${radaId}`;
}

function extractSafeId(radaId: string): string {
  return radaId
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

async function fetchTextWithFallback(
  urls: Array<{ url: string; profile: 'openData' | 'browser'; accept: string }>,
  ifModifiedSince?: string | null,
  token?: string
): Promise<{
  res: Response | null;
  text: string;
  profile: 'openData' | 'browser';
  lastStatus?: number;
  sawNetworkError: boolean;
}> {
  let lastStatus: number | undefined;
  let sawNetworkError = false;

  for (const attempt of urls) {
    assertAllowedOpenDataUrl(attempt.url);
    await enforceRateLimit();
    let res: Response;
    try {
      res = await fetch(attempt.url, {
        headers: buildHeaders(attempt.profile, attempt.accept, ifModifiedSince, token),
        redirect: 'follow',
        signal: AbortSignal.timeout(RADA_FETCH_TIMEOUT_MS),
      });
    } catch {
      sawNetworkError = true;
      break;
    }

    lastStatus = res.status;

    if (res.status === 304) {
      return { res, text: '', profile: attempt.profile, lastStatus, sawNetworkError: false };
    }

    if (res.status === 404) {
      continue;
    }

    if (res.ok) {
      const body = await decodeResponseText(res);
      if (!isWafChallengeHtml(body) && body.trim().length > 0) {
        return { res, text: body, profile: attempt.profile, lastStatus: res.status, sawNetworkError: false };
      }
      lastStatus = 403;
      continue;
    }

    if (res.status !== 403 && res.status !== 406) {
      break;
    }
  }

  return { res: null, text: '', profile: 'openData', lastStatus, sawNetworkError };
}

function upsertConditionalEdition(
  conditionalMap: Map<string, RadaConditionalEdition>,
  edCode: string,
  note: string
) {
  const cleanNote = note.replace(/\s+/g, ' ').trim();
  const existing = conditionalMap.get(edCode);
  const statusLabel = classifyConditionalStatus(cleanNote);
  if (!existing) {
    conditionalMap.set(edCode, {
      edCode,
      isConditional: true,
      effectiveDate: null,
      statusLabel,
      sourceNote: cleanNote || 'Особливий порядок набрання чинності',
    });
    return;
  }
  if (
    cleanNote &&
    cleanNote !== 'Редакція ВРУ' &&
    (existing.sourceNote === 'Особливий порядок набрання чинності' ||
      existing.sourceNote === 'Редакція ВРУ' ||
      cleanNote.length > existing.sourceNote.length)
  ) {
    conditionalMap.set(edCode, {
      edCode,
      isConditional: true,
      effectiveDate: null,
      statusLabel:
        statusLabel !== 'Дата набрання чинності не визначена' ? statusLabel : existing.statusLabel,
      sourceNote: cleanNote.slice(0, 140),
    });
  }
}

function collectEditionsFromCardJson(rawCard: Record<string, unknown>): {
  editions: Map<string, string>;
  conditionalEditions: Map<string, RadaConditionalEdition>;
  hasExplicitRevisionArray: boolean;
} {
  const card =
    (rawCard.doc && typeof rawCard.doc === 'object' ? (rawCard.doc as Record<string, unknown>) : null) ??
    (rawCard.card && typeof rawCard.card === 'object' ? (rawCard.card as Record<string, unknown>) : null) ??
    rawCard;

  const found = new Map<string, string>(); // edDate -> note
  const conditionalMap = new Map<string, RadaConditionalEdition>();
  let explicitArrayCount = 0;

  const addDate = (raw: unknown, note = '') => {
    if (typeof raw !== 'string' && typeof raw !== 'number') return;
    const parsed = parseRadaDateParts(String(raw));
    if (!parsed) return;
    if (parsed.isSentinel) {
      upsertConditionalEdition(conditionalMap, parsed.edCode, note);
      return;
    }
    const maxYear = new Date().getUTCFullYear() + 15;
    if (parsed.year > maxYear) return;

    const norm = parsed.iso;
    const existing = found.get(norm);
    if (!existing || (note && (existing === 'Редакція ВРУ' || existing === 'Редакція з картки ВРУ'))) {
      found.set(norm, note || existing || 'Редакція ВРУ');
    }
  };

  // Explicit single current/adoption fields
  addDate(card.datred, 'Поточна редакція');
  addDate(card.dat_red, 'Поточна редакція');
  addDate(card.data_red, 'Поточна редакція');
  addDate(card.d_red, 'Поточна редакція');
  addDate(card.dat_ed, 'Редакція ВРУ');
  addDate(card.dat_naz, 'Редакція ВРУ');
  addDate(card.dat_pr, 'Первинна редакція (прийняття)');
  addDate(card.datpr, 'Первинна редакція (прийняття)');

  // Common array/object keys across VRU Open Data card versions
  const editionKeys = [
    'eds',
    'eds_dates',
    'redlist',
    'reds',
    'editions',
    'redak',
    'redaktsii',
    'datreds',
    'red',
    'history',
    'istoria',
    'zminy',
    'revisions',
    'versions',
    'ed',
  ];
  for (const key of editionKeys) {
    const val = card[key];
    if (typeof val === 'string' || typeof val === 'number') {
      addDate(val, 'Редакція ВРУ');
    } else if (Array.isArray(val)) {
      explicitArrayCount = Math.max(explicitArrayCount, val.length);
      for (const item of val) {
        if (typeof item === 'string' || typeof item === 'number') {
          addDate(item, 'Редакція ВРУ');
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const d =
            obj.datred ??
            obj.dat_red ??
            obj.data_red ??
            obj.dat_ed ??
            obj.dat_naz ??
            obj.date ??
            obj.ed ??
            obj.dat ??
            obj.d ??
            obj.red;
          const mainNote =
            typeof obj.comment === 'string' && obj.comment.trim()
              ? obj.comment.trim()
              : typeof obj.nazva === 'string' && obj.nazva.trim()
              ? obj.nazva.trim()
              : typeof obj.naz === 'string' && obj.naz.trim()
              ? obj.naz.trim()
              : typeof obj.poryadok === 'string' && obj.poryadok.trim()
              ? obj.poryadok.trim()
              : typeof obj.note === 'string' && obj.note.trim()
              ? obj.note.trim()
              : typeof obj.prymitka === 'string' && obj.prymitka.trim()
              ? obj.prymitka.trim()
              : typeof obj.prim === 'string' && obj.prim.trim()
              ? obj.prim.trim()
              : typeof obj.typ === 'string' && obj.typ.trim()
              ? obj.typ.trim()
              : typeof obj.osnova === 'string' && obj.osnova.trim()
              ? obj.osnova.trim()
              : '';
          const pidstavaPart =
            typeof obj.pidstava === 'string' && obj.pidstava.trim()
              ? `Підстава: ${obj.pidstava.trim()}`
              : '';
          const primaryPart = obj.podid === 4 ? 'Первинна редакція (прийняття)' : '';
          const note = [mainNote, pidstavaPart, primaryPart].filter(Boolean).join(' · ') || 'Редакція ВРУ';
          addDate(d, note);
        }
      }
    } else if (val && typeof val === 'object') {
      const entries = Object.entries(val as Record<string, unknown>);
      explicitArrayCount = Math.max(explicitArrayCount, entries.length);
      for (const [k, v] of entries) {
        addDate(k, typeof v === 'string' ? v : 'Редакція ВРУ');
        if (v && typeof v === 'object') {
          const obj = v as Record<string, unknown>;
          addDate(
            obj.datred ?? obj.dat_red ?? obj.dat_ed ?? obj.dat_naz ?? obj.date ?? obj.ed ?? obj.dat,
            'Редакція ВРУ'
          );
        }
      }
    }
  }

  // Chronology / events (podii / events) in VRU card
  for (const evKey of ['podii', 'events']) {
    const arr = card[evKey];
    if (!Array.isArray(arr)) continue;
    for (const ev of arr) {
      if (!ev || typeof ev !== 'object') continue;
      const obj = ev as Record<string, unknown>;
      const typStr = String(
        obj.typ ??
          obj.nazva ??
          obj.naz ??
          obj.podiya ??
          obj.pod ??
          obj.poryadok ??
          obj.prymitka ??
          obj.prim ??
          obj.event ??
          obj.text ??
          ''
      ).toLowerCase();
      if (
        /(?:редакц|чинн|прийнятт|змін|оновлен|початок|внесен|воєнн|умов|порядок|введен|особлив|відкладен)/.test(
          typStr
        ) ||
        obj.ed !== undefined ||
        obj.datred !== undefined ||
        obj.dat_ed !== undefined ||
        obj.dat_naz !== undefined ||
        obj.dat !== undefined ||
        obj.date !== undefined
      ) {
        const dokNote =
          typeof obj.n_dok === 'string'
            ? `Підстава: ${obj.n_dok}`
            : typeof obj.dok === 'string'
            ? `Підстава: ${obj.dok}`
            : '';
        const textPart = String(
          obj.nazva ??
            obj.naz ??
            obj.podiya ??
            obj.pod ??
            obj.poryadok ??
            obj.prymitka ??
            obj.prim ??
            obj.typ ??
            obj.text ??
            ''
        ).trim();
        const label =
          textPart && dokNote
            ? `${textPart} (${dokNote})`
            : dokNote || textPart || 'Редакція ВРУ';
        addDate(
          obj.datred ??
            obj.dat_red ??
            obj.dat_ed ??
            obj.dat_naz ??
            obj.dat_pod ??
            obj.datpod ??
            obj.date_pod ??
            obj.dat_dok ??
            obj.ed ??
            obj.date ??
            obj.data ??
            obj.dat ??
            obj.d,
          label.slice(0, 140)
        );
      }
    }
  }

  // Deep recursive walk for any hidden nested edition objects or YYYYMMDD keys
  const walk = (node: unknown, depth: number) => {
    if (depth > 4 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (
      obj.ed !== undefined ||
      obj.datred !== undefined ||
      obj.dat_red !== undefined ||
      obj.dat_ed !== undefined ||
      obj.dat_naz !== undefined ||
      obj.dat_pod !== undefined ||
      obj.datpod !== undefined
    ) {
      const note = String(
        obj.nazva ??
          obj.naz ??
          obj.poryadok ??
          obj.note ??
          obj.podiya ??
          obj.pod ??
          obj.prymitka ??
          obj.prim ??
          obj.typ ??
          obj.n_dok ??
          'Редакція ВРУ'
      ).slice(0, 140);
      addDate(
        obj.ed ?? obj.datred ?? obj.dat_red ?? obj.dat_ed ?? obj.dat_naz ?? obj.dat_pod ?? obj.datpod,
        note
      );
    }
    for (const [k, v] of Object.entries(obj)) {
      if (/^ed\d{8}$/i.test(k)) {
        addDate(k, typeof v === 'string' ? v.slice(0, 140) : 'Редакція ВРУ');
      } else if (v && typeof v === 'object') {
        walk(v, depth + 1);
      }
    }
  };
  walk(card, 0);

  // Scan serialized JSON for any /edYYYYMMDD references
  const serialized = JSON.stringify(rawCard);
  for (const m of serialized.matchAll(/(?:\/|"|=)ed(\d{8})\b/gi)) {
    addDate(m[1], 'Редакція ВРУ');
  }

  return {
    editions: found,
    conditionalEditions: conditionalMap,
    hasExplicitRevisionArray: explicitArrayCount > 2,
  };
}

function collectEditionsFromHtml(
  html: string,
  target: Map<string, string>,
  conditionalTarget?: Map<string, RadaConditionalEdition>
): boolean {
  let sawDropdownOptions = false;
  const upsert = (rawDate: string | null | undefined, note: string) => {
    const parsed = parseRadaDateParts(rawDate);
    if (!parsed) return;
    if (parsed.isSentinel) {
      if (conditionalTarget) {
        upsertConditionalEdition(conditionalTarget, parsed.edCode, note);
      }
      return;
    }
    const norm = normalizeRadaDate(parsed.iso);
    if (!norm) return;
    const prev = target.get(norm);
    if (!prev || prev === 'Редакція ВРУ' || prev === 'Портал ВРУ') {
      target.set(norm, note || prev || 'Редакція ВРУ');
    }
  };

  // 1. Direct /edYYYYMMDD URLs anywhere in links or attributes
  for (const m of html.matchAll(/\/ed(\d{8})\b(?:[^>]*>([^<]{1,120})<)?/gi)) {
    const inner = m[2]?.replace(/\s+/g, ' ').trim() ?? '';
    upsert(m[1], inner && !/^\d{2}\.\d{2}\.\d{4}$/.test(inner) ? inner : 'Редакція ВРУ');
  }

  // 2. HTML <select> <option> tags when present on Open Data card/show HTML
  for (const m of html.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
    const attrs = m[1] ?? '';
    const text = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const valMatch = attrs.match(/value\s*=\s*["']([^"']+)["']/i);
    const val = valMatch?.[1] ?? '';
    const edFromVal = val.match(/(?:ed)?(\d{8})/i);
    const dateFromText = text.match(/(\d{2}\.\d{2}\.\d{4})/);
    const basisMatch = text.match(/(?:підстава|№)\s*([^,()]{2,50})/i);

    if (edFromVal) {
      sawDropdownOptions = true;
      const parsedVal = parseRadaDateParts(edFromVal[1]);
      const cleanedOptionText = text.replace(/^\d{2}\.\d{2}\.\d{4}\s*[-–—]?\s*/, '').trim();
      const note = parsedVal?.isSentinel
        ? cleanedOptionText || (basisMatch ? `Підстава: ${basisMatch[0]}` : 'Особливий порядок набрання чинності')
        : basisMatch
        ? `Підстава: ${basisMatch[0]}`
        : text.slice(0, 120) || 'Редакція ВРУ';
      upsert(edFromVal[1], note.slice(0, 140));
    } else if (dateFromText && (/ed/i.test(val) || /редакц|чинн|первин|втрат|\d{2}\.\d{2}\.\d{4}/i.test(text))) {
      sawDropdownOptions = true;
      upsert(dateFromText[1], text.slice(0, 140) || 'Редакція ВРУ');
    }
  }

  // 3. Parse amendment header block inside document body ({Із змінами, внесеними згідно з ...})
  collectEditionsFromAmendmentHeader(html.replace(/<[^>]+>/g, ' '), target, conditionalTarget);
  return sawDropdownOptions;
}

function collectEditionsFromAmendmentHeader(
  rawText: string,
  target: Map<string, string>,
  conditionalTarget?: Map<string, RadaConditionalEdition>
) {
  const head = rawText.slice(0, 8000).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
  const blockMatch = head.match(/\{?\s*\(?\s*Із змінами,\s*внесеними[^})]{5,3500}[})]/i);
  if (blockMatch) {
    const block = blockMatch[0];
    // Matches patterns like "№ 734 від 20.11.2014", "№ 872-к від 07.10.2021", "від 04.03.2026"
    for (const m of block.matchAll(/(?:№\s*([0-9a-zа-яіїєґ/-]{1,25})\s+)?від\s+(\d{2}\.\d{2}\.\d{4})/gi)) {
      const parsed = parseRadaDateParts(m[2]);
      if (!parsed) continue;
      if (parsed.isSentinel) {
        if (conditionalTarget) {
          const numPart = m[1] ? `Підстава: № ${m[1]}` : 'Особливий порядок внесення змін';
          upsertConditionalEdition(conditionalTarget, parsed.edCode, numPart);
        }
        continue;
      }
      const norm = normalizeRadaDate(parsed.iso);
      if (!norm) continue;
      const numPart = m[1] ? `№ ${m[1]} від ${m[2]}` : `Редакція від ${m[2]}`;
      if (!target.has(norm) || target.get(norm) === 'Редакція ВРУ') {
        target.set(norm, numPart);
      }
    }
  }

  // Also check explicit "в редакції Закону/Розпорядження № ... від DD.MM.YYYY"
  for (const m of head.matchAll(/в редакції[^.;{}()]{0,70}від\s+(\d{2}\.\d{2}\.\d{4})/gi)) {
    const parsed = parseRadaDateParts(m[1]);
    if (!parsed) continue;
    if (parsed.isSentinel) {
      if (conditionalTarget) {
        upsertConditionalEdition(conditionalTarget, parsed.edCode, 'Особливий порядок внесення змін');
      }
      continue;
    }
    const norm = normalizeRadaDate(parsed.iso);
    if (norm && !target.has(norm)) {
      target.set(norm, `Редакція від ${m[1]}`);
    }
  }
}

/**
 * Discover all available editions for a legal act code strictly from data.rada.gov.ua.
 */
export async function discoverRadaEditions(radaId: string): Promise<RadaDiscoveryResult> {
  const safeId = extractSafeId(radaId);
  const token = process.env.RADA_OPEN_DATA_TOKEN?.trim() || undefined;

  const cardJsonUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/card/${safeId}.json`, token);
  const showJsonUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/show/${safeId}.json`, token);
  const cardXmlUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/card/${safeId}.xml`, token);
  const cardHtmlUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/card/${safeId}.html`, token);
  const showHtmlUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/show/${safeId}.html`, token);
  const showTxtUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/show/${safeId}.txt`, token);

  let canonicalRadaId = radaId;
  let title = `Нормативно-правовий акт № ${radaId}`;
  let kind = 'Закон України';
  let docStatus: string | null = null;
  let isNotInForce = false;
  let currentEdDate: string | null = null;
  const discoveredMap = new Map<string, string>();
  const conditionalMap = new Map<string, RadaConditionalEdition>();
  let cardAvailable = false;
  let hasRichRevisionList = false;

  const today = new Date().toISOString().slice(0, 10);

  // 1. Try JSON card & JSON show on data.rada.gov.ua
  const jsonTry = await fetchTextWithFallback(
    [
      { url: cardJsonUrl, profile: 'openData', accept: 'application/json, */*;q=0.8' },
      { url: cardJsonUrl, profile: 'browser', accept: 'application/json, */*;q=0.8' },
    ],
    undefined,
    token
  );

  if (jsonTry.lastStatus === 404) {
    throw new RadaPortalError(
      'DocumentNotFound',
      404,
      `Акт із кодом «${radaId}» не знайдено на порталі відкритих даних`,
      'Перевірте код/номер акта на data.rada.gov.ua (наприклад, 1700-18 або 1700-VII) чи знайдіть акт за назвою',
      404
    );
  }

  const mergeJsonCard = (rawJsonText: string) => {
    try {
      const rawCard = JSON.parse(rawJsonText) as Record<string, unknown>;
      const card =
        (rawCard.doc && typeof rawCard.doc === 'object' ? (rawCard.doc as Record<string, unknown>) : null) ??
        (rawCard.card && typeof rawCard.card === 'object' ? (rawCard.card as Record<string, unknown>) : null) ??
        rawCard;
      cardAvailable = true;
      if (typeof card.nreg === 'string' && card.nreg.trim()) canonicalRadaId = card.nreg.trim();
      if (typeof card.nazva === 'string' && card.nazva.trim()) title = card.nazva.trim();
      if (typeof card.typ === 'string' && card.typ.trim()) kind = card.typ.trim();

      const statusInfo = detectNotInForceStatus(card.stan_txt ?? card.status_txt ?? card.status ?? card.stan);
      if (statusInfo.docStatus && !docStatus) docStatus = statusInfo.docStatus;
      if (statusInfo.isNotInForce) isNotInForce = true;

      const maybeCur =
        normalizeRadaDate(typeof card.datred === 'string' || typeof card.datred === 'number' ? String(card.datred) : null) ??
        normalizeRadaDate(typeof card.dat_red === 'string' || typeof card.dat_red === 'number' ? String(card.dat_red) : null) ??
        normalizeRadaDate(typeof card.data_red === 'string' || typeof card.data_red === 'number' ? String(card.data_red) : null) ??
        normalizeRadaDate(typeof card.d_red === 'string' || typeof card.d_red === 'number' ? String(card.d_red) : null);
      if (maybeCur && maybeCur <= today && !currentEdDate && !isNotInForce) {
        currentEdDate = maybeCur;
      }

      const extracted = collectEditionsFromCardJson(rawCard);
      if (extracted.hasExplicitRevisionArray) hasRichRevisionList = true;
      for (const [d, note] of extracted.editions.entries()) {
        if (!discoveredMap.has(d)) discoveredMap.set(d, note);
      }
      for (const [code, ce] of extracted.conditionalEditions.entries()) {
        upsertConditionalEdition(conditionalMap, code, ce.sourceNote);
      }
      if (typeof card.text === 'string' && card.text.length > 40) {
        collectEditionsFromAmendmentHeader(card.text, discoveredMap, conditionalMap);
      }
    } catch {
      // Non-JSON response
    }
  };

  if (jsonTry.res && jsonTry.text) {
    mergeJsonCard(jsonTry.text);
  }

  // 2. Query show.json, card.html, card.xml, show.html, show.txt strictly on data.rada.gov.ua
  if ((!hasRichRevisionList || discoveredMap.size < 4) && !jsonTry.sawNetworkError) {
    const showJsonTry = await fetchTextWithFallback(
      [
        { url: showJsonUrl, profile: 'openData', accept: 'application/json, */*;q=0.8' },
      ],
      undefined,
      token
    );
    if (showJsonTry.res && showJsonTry.text) {
      mergeJsonCard(showJsonTry.text);
    }

    if (!hasRichRevisionList || discoveredMap.size < 4) {
      const htmlCardTry = await fetchTextWithFallback(
        [
          { url: cardHtmlUrl, profile: 'openData', accept: 'text/html,*/*;q=0.8' },
          { url: cardHtmlUrl, profile: 'browser', accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
        ],
        undefined,
        token
      );
      if (htmlCardTry.res && htmlCardTry.text) {
        cardAvailable = true;
        if (collectEditionsFromHtml(htmlCardTry.text, discoveredMap, conditionalMap)) {
          hasRichRevisionList = true;
        }
      }
    }

    if (!hasRichRevisionList || discoveredMap.size < 4) {
      const xmlTry = await fetchTextWithFallback(
        [{ url: cardXmlUrl, profile: 'openData', accept: 'application/xml, text/xml, */*;q=0.8' }],
        undefined,
        token
      );
      if (xmlTry.res && xmlTry.text) {
        cardAvailable = true;
        const nazvaMatch = xmlTry.text.match(/<nazva>([^<]+)<\/nazva>/i);
        const typMatch = xmlTry.text.match(/<typ>([^<]+)<\/typ>/i);
        const stanMatch = xmlTry.text.match(/<(?:stan_txt|status|stan)>([^<]+)<\/(?:stan_txt|status|stan)>/i);
        const dateMatch = xmlTry.text.match(/<(?:datred|dat_red|data_red)>([^<]+)<\/(?:datred|dat_red|data_red)>/i);
        if (nazvaMatch?.[1] && title.startsWith('Нормативно-правовий акт')) title = nazvaMatch[1].trim();
        if (typMatch?.[1]) kind = typMatch[1].trim();
        const statusInfo = detectNotInForceStatus(stanMatch?.[1]);
        if (statusInfo.docStatus && !docStatus) docStatus = statusInfo.docStatus;
        if (statusInfo.isNotInForce) isNotInForce = true;

        const normCurrent = normalizeRadaDate(dateMatch?.[1]);
        if (normCurrent && normCurrent <= today && !currentEdDate && !isNotInForce) {
          currentEdDate = normCurrent;
        }
        if (normCurrent && !discoveredMap.has(normCurrent)) {
          discoveredMap.set(normCurrent, normCurrent > today ? 'Запланована редакція' : 'Поточна редакція');
        }
        for (const m of xmlTry.text.matchAll(/<red[^>]*>([^<]+)<\/red>/gi)) {
          const parsed = parseRadaDateParts(m[1]);
          if (!parsed) continue;
          if (parsed.isSentinel) {
            upsertConditionalEdition(conditionalMap, parsed.edCode, 'Редакція з XML-картки ВРУ');
          } else {
            const d = normalizeRadaDate(parsed.iso);
            if (d && !discoveredMap.has(d)) discoveredMap.set(d, 'Редакція ВРУ');
          }
        }
        for (const m of xmlTry.text.matchAll(/\/ed(\d{8})\b/gi)) {
          const parsed = parseRadaDateParts(m[1]);
          if (!parsed) continue;
          if (parsed.isSentinel) {
            upsertConditionalEdition(conditionalMap, parsed.edCode, 'Редакція з XML-картки ВРУ');
          } else {
            const d = normalizeRadaDate(parsed.iso);
            if (d && !discoveredMap.has(d)) discoveredMap.set(d, 'Редакція ВРУ');
          }
        }
      }
    }

    // 3. Query show.txt & show.html strictly on data.rada.gov.ua for the {Із змінами...} revision header
    if (!hasRichRevisionList || discoveredMap.size < 4) {
      const showTxtTry = await fetchTextWithFallback(
        [
          { url: showTxtUrl, profile: 'openData', accept: 'text/plain,*/*;q=0.8' },
          { url: showHtmlUrl, profile: 'openData', accept: 'text/html,*/*;q=0.8' },
        ],
        undefined,
        token
      );
      if (showTxtTry.res && showTxtTry.text) {
        cardAvailable = true;
        if (title.startsWith('Нормативно-правовий акт')) {
          title = extractTitleFromRawText(showTxtTry.text, radaId);
        }
        if (collectEditionsFromHtml(showTxtTry.text, discoveredMap, conditionalMap)) {
          hasRichRevisionList = true;
        }
      }
    }
  }

  if (!cardAvailable && jsonTry.sawNetworkError) {
    throw new RadaPortalError(
      'PortalUnavailable',
      502,
      'Портал відкритих даних ВРУ (data.rada.gov.ua) не відповів вчасно',
      'Сервер не зміг підключитися до data.rada.gov.ua. Ви можете завантажити редакції вручну з файла (.html / .txt).'
    );
  }

  if (currentEdDate && !discoveredMap.has(currentEdDate)) {
    discoveredMap.set(currentEdDate, 'Поточна редакція');
  }

  const sortedDates = Array.from(discoveredMap.keys()).sort((a, b) => b.localeCompare(a));
  if (isNotInForce) {
    currentEdDate = null;
  } else if (!currentEdDate || currentEdDate > today) {
    currentEdDate = sortedDates.find((d) => d <= today) ?? null;
  }

  const editions: RadaEditionOption[] = sortedDates.map((edDate) => {
    const sourceNote = discoveredMap.get(edDate) ?? '';
    const isScheduled = edDate > today;
    const isCurrent = !isNotInForce && currentEdDate !== null && edDate === currentEdDate;
    const category: RadaEditionCategory = isCurrent
      ? 'active'
      : isScheduled
      ? 'scheduled'
      : 'historical';
    const edCode = dateToEdCode(edDate) ?? 'current';
    const displayDate = formatUaDate(edDate);
    return {
      edDate,
      edCode,
      label: isCurrent
        ? `${displayDate} — Чинна редакція`
        : isScheduled
        ? `${displayDate} — Запланована редакція`
        : displayDate,
      isCurrent,
      isScheduled,
      category,
      sourceNote:
        sourceNote ||
        (isCurrent ? 'Чинна редакція' : isScheduled ? 'Запланована редакція' : 'Архівна редакція'),
    };
  });

  return {
    radaId: canonicalRadaId,
    title,
    kind,
    docStatus,
    isNotInForce,
    currentEdDate,
    editions,
    conditionalEditions: Array.from(conditionalMap.values()),
    cardAvailable,
  };
}

/**
 * Fetch current or historical edition strictly from data.rada.gov.ua Open Data Portal.
 */
export async function fetchFromRadaOpenData(
  radaId: string,
  ifModifiedSinceOrOptions?:
    | string
    | null
    | { ifModifiedSince?: string | null; edDate?: string | null; edCode?: string | null }
): Promise<RadaFetchResult> {
  const opts =
    typeof ifModifiedSinceOrOptions === 'object' && ifModifiedSinceOrOptions !== null
      ? ifModifiedSinceOrOptions
      : { ifModifiedSince: ifModifiedSinceOrOptions ?? null, edDate: null, edCode: null };

  const explicitEdCode =
    typeof opts.edCode === 'string' && /^ed\d{8}$/i.test(opts.edCode.trim())
      ? opts.edCode.trim().toLowerCase()
      : null;
  const explicitParsed = explicitEdCode ? parseRadaDateParts(explicitEdCode) : null;
  const targetNormDate = explicitParsed?.isSentinel ? null : normalizeRadaDate(opts.edDate);
  const targetEdCode = explicitEdCode ?? (targetNormDate ? dateToEdCode(targetNormDate) : null);
  const isConditionalFetch = Boolean(explicitParsed?.isSentinel);
  const ifModifiedSince = targetEdCode ? null : opts.ifModifiedSince ?? null;

  const safeId = extractSafeId(radaId);
  const token = process.env.RADA_OPEN_DATA_TOKEN?.trim() || undefined;

  const subPath = targetEdCode ? `${safeId}/${targetEdCode}` : safeId;
  const txtUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/show/${subPath}.txt`, token);
  const htmlUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/show/${subPath}.html`, token);
  const jsonShowUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/show/${subPath}.json`, token);
  const bareUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/show/${subPath}`, token);
  const cardJsonUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/card/${safeId}.json`, token);
  const cardXmlUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/card/${safeId}.xml`, token);

  const attempts: Array<{
    url: string;
    profile: 'openData' | 'browser';
    accept: string;
  }> = [
    {
      url: htmlUrl,
      profile: 'openData',
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    {
      url: htmlUrl,
      profile: 'browser',
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    {
      url: txtUrl,
      profile: 'openData',
      accept: 'text/plain, application/json;q=0.9, */*;q=0.8',
    },
    {
      url: txtUrl,
      profile: 'browser',
      accept: 'text/plain,text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    {
      url: jsonShowUrl,
      profile: 'openData',
      accept: 'application/json, */*;q=0.8',
    },
    {
      url: bareUrl,
      profile: 'openData',
      accept: 'text/html,text/plain,*/*;q=0.8',
    },
  ];

  const { res: winningRes, text: rawWinningText, profile: winningProfile, lastStatus, sawNetworkError } =
    await fetchTextWithFallback(attempts, ifModifiedSince, token);

  if (winningRes?.status === 304) {
    return {
      radaId,
      title: `Акт № ${radaId}`,
      kind: 'Закон України',
      edDate: targetNormDate ?? new Date().toISOString().slice(0, 10),
      rawText: '',
      lastModified: winningRes.headers.get('last-modified') ?? ifModifiedSince ?? null,
      notModified: true,
    };
  }

  if (lastStatus === 404 && !targetEdCode) {
    throw new RadaPortalError(
      'DocumentNotFound',
      404,
      `Акт із кодом «${radaId}» не знайдено на порталі відкритих даних`,
      'Перевірте ідентифікатор акта на data.rada.gov.ua (наприклад, 1700-18)',
      404
    );
  }

  if (!winningRes) {
    if (sawNetworkError && lastStatus === undefined) {
      throw new RadaPortalError(
        'PortalUnavailable',
        502,
        'Портал відкритих даних ВРУ (data.rada.gov.ua) не відповів вчасно',
        'Сервер не зміг встановити з’єднання з data.rada.gov.ua. Завантажте потрібну редакцію вручну або з файла (.html / .txt).'
      );
    }

    if (lastStatus === 404 && targetNormDate) {
      throw new RadaPortalError(
        'DocumentNotFound',
        404,
        `Архівну редакцію ${formatUaDate(targetNormDate)} акта «${radaId}» не надано через Open Data API`,
        'Завантажте цю версію вручну з data.rada.gov.ua (.txt / .html) або з локального файла.',
        404
      );
    }

    if (lastStatus === 403) {
      throw new RadaPortalError(
        'PortalUnavailable',
        502,
        'Портал відкритих даних повернув код 403 (доступ обмежено правилами ВРУ / WAF)',
        'Імпортуйте потрібну редакцію через пряме завантаження з data.rada.gov.ua (.txt / .html).',
        403
      );
    }

    if (lastStatus === 429) {
      throw new RadaPortalError(
        'PortalUnavailable',
        502,
        'Портал відкритих даних повернув код 429 (перевищено частоту запитів)',
        'Зачекайте 1–2 хвилини перед повторним запитом згідно з політикою навантаження на data.rada.gov.ua.',
        429
      );
    }

    throw new RadaPortalError(
      'PortalUnavailable',
      502,
      `Портал відкритих даних повернув код ${lastStatus ?? 'невідомо'}`,
      'Імпортуйте редакцію вручну або з файла (.html / .txt).',
      lastStatus
    );
  }

  let winningText = rawWinningText;
  if (rawWinningText.trim().startsWith('{')) {
    try {
      const parsedShow = JSON.parse(rawWinningText) as Record<string, unknown>;
      if (typeof parsedShow.text === 'string' && parsedShow.text.trim()) {
        winningText = parsedShow.text;
      } else if (typeof parsedShow.html === 'string' && parsedShow.html.trim()) {
        winningText = parsedShow.html;
      }
    } catch {
      // Raw plain text / HTML
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  let title = extractTitleFromRawText(winningText, radaId);
  let kind = 'Закон України';
  let edDate = isConditionalFetch
    ? 'Умовна (дата не визначена)'
    : targetNormDate ?? today;

  try {
    await enforceRateLimit();
    const cardRes = await fetch(cardJsonUrl, {
      headers: buildHeaders(winningProfile, 'application/json, */*;q=0.8', undefined, token),
      redirect: 'follow',
      signal: AbortSignal.timeout(RADA_FETCH_TIMEOUT_MS),
    });
    if (cardRes.ok) {
      const rawCardJson = (await cardRes.json()) as Record<string, unknown>;
      const card =
        (rawCardJson.doc && typeof rawCardJson.doc === 'object'
          ? (rawCardJson.doc as Record<string, unknown>)
          : null) ?? rawCardJson;
      if (typeof card.nazva === 'string' && card.nazva.trim()) title = card.nazva.trim();
      if (typeof card.typ === 'string' && card.typ.trim()) kind = card.typ.trim();
      if (!targetNormDate && !isConditionalFetch) {
        const parsedDate =
          normalizeRadaDate(typeof card.datred === 'string' || typeof card.datred === 'number' ? String(card.datred) : null) ??
          normalizeRadaDate(typeof card.dat_red === 'string' || typeof card.dat_red === 'number' ? String(card.dat_red) : null) ??
          normalizeRadaDate(typeof card.data_red === 'string' || typeof card.data_red === 'number' ? String(card.data_red) : null);
        if (parsedDate && parsedDate <= today) {
          edDate = parsedDate;
        } else {
          const extracted = collectEditionsFromCardJson(rawCardJson);
          const validDates = Array.from(extracted.editions.keys()).sort((a, b) => b.localeCompare(a));
          const activeOrPast = validDates.find((d) => d <= today);
          if (activeOrPast) edDate = activeOrPast;
          else if (parsedDate) edDate = parsedDate;
        }
      }
    } else if (cardRes.status === 403 || cardRes.status === 404) {
      await enforceRateLimit();
      const xmlRes = await fetch(cardXmlUrl, {
        headers: buildHeaders(winningProfile, 'application/xml, text/xml, */*;q=0.8', undefined, token),
        redirect: 'follow',
        signal: AbortSignal.timeout(RADA_FETCH_TIMEOUT_MS),
      });
      if (xmlRes.ok) {
        const xmlText = await decodeResponseText(xmlRes);
        const nazvaMatch = xmlText.match(/<nazva>([^<]+)<\/nazva>/i);
        const typMatch = xmlText.match(/<typ>([^<]+)<\/typ>/i);
        const dateMatch = xmlText.match(/<(?:datred|dat_red)>([^<]+)<\/(?:datred|dat_red)>/i);
        if (nazvaMatch?.[1]) title = nazvaMatch[1].trim();
        if (typMatch?.[1]) kind = typMatch[1].trim();
        if (!targetNormDate && !isConditionalFetch) {
          const normDate = normalizeRadaDate(dateMatch?.[1]);
          if (normDate && normDate <= today) edDate = normDate;
        }
      }
    }
  } catch {
    // Fallback metadata from body text/HTML already populated above
  }

  return {
    radaId,
    title,
    kind,
    edDate,
    rawText: winningText,
    lastModified: winningRes.headers.get('last-modified'),
  };
}

/**
 * Verify whether a specific edition date actually exists for the legal act on data.rada.gov.ua.
 * IMPORTANT: data.rada.gov.ua/laws/show/<id>/edYYYYMMDD.txt returns HTTP 200 with the edition
 * effective on that date (e.g., an earlier datred), NOT 404. Therefore we MUST verify exact
 * equality against card.eds / card.eds_dates or show/<id>/edYYYYMMDD.json's `datred`.
 */
export async function checkRadaEditionExists(
  radaId: string,
  edDateInput: string
): Promise<{
  exists: boolean;
  edDate: string | null;
  edCode: string | null;
  activeOnDate?: string | null;
  portalError?: boolean;
  message: string;
}> {
  const normDate = normalizeRadaDate(edDateInput);
  if (!normDate) {
    return {
      exists: false,
      edDate: null,
      edCode: null,
      message: 'Некоректна або службова дата (використайте реальну дату редакції).',
    };
  }

  const edCode = dateToEdCode(normDate);
  if (!edCode) {
    return {
      exists: false,
      edDate: normDate,
      edCode: null,
      message: `Некоректний формат дати ${edDateInput}.`,
    };
  }

  const safeId = extractSafeId(radaId);
  const token = process.env.RADA_OPEN_DATA_TOKEN?.trim() || undefined;
  const yyyymmdd = normDate.replace(/-/g, '');

  // 1. Primary authoritative check via /laws/card/{id}.json (eds / eds_dates)
  const cardJsonUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/card/${safeId}.json`, token);
  const cardTry = await fetchTextWithFallback(
    [
      { url: cardJsonUrl, profile: 'openData', accept: 'application/json, */*;q=0.8' },
      { url: cardJsonUrl, profile: 'browser', accept: 'application/json, */*;q=0.8' },
    ],
    undefined,
    token
  );

  let cardHasAuthoritativeDates = false;
  if (cardTry.res?.ok && cardTry.text) {
    try {
      const rawCard = JSON.parse(cardTry.text) as Record<string, unknown>;
      const card =
        (rawCard.doc && typeof rawCard.doc === 'object' ? (rawCard.doc as Record<string, unknown>) : null) ??
        (rawCard.card && typeof rawCard.card === 'object' ? (rawCard.card as Record<string, unknown>) : null) ??
        rawCard;

      const edsDatesObj =
        card.eds_dates && typeof card.eds_dates === 'object' && !Array.isArray(card.eds_dates)
          ? (card.eds_dates as Record<string, unknown>)
          : null;
      const edsArr = Array.isArray(card.eds) ? (card.eds as Array<Record<string, unknown>>) : null;

      if (edsDatesObj || (edsArr && edsArr.length > 0)) {
        cardHasAuthoritativeDates = true;
        const availableDates = new Set<string>();

        if (edsDatesObj) {
          for (const key of Object.keys(edsDatesObj)) {
            const d = normalizeRadaDate(key);
            if (d) availableDates.add(d);
          }
        }
        if (edsArr) {
          for (const item of edsArr) {
            if (!item || typeof item !== 'object') continue;
            const d = normalizeRadaDate(
              item.datred !== undefined ? String(item.datred) : item.dat_red !== undefined ? String(item.dat_red) : null
            );
            if (d) availableDates.add(d);
          }
        }
        const curCardDate = normalizeRadaDate(
          card.datred !== undefined ? String(card.datred) : card.dat_red !== undefined ? String(card.dat_red) : null
        );
        if (curCardDate) availableDates.add(curCardDate);

        if (availableDates.has(normDate) || Boolean(edsDatesObj && Object.prototype.hasOwnProperty.call(edsDatesObj, yyyymmdd))) {
          return {
            exists: true,
            edDate: normDate,
            edCode,
            message: `Знайдено редакцію від ${formatUaDate(normDate)} на data.rada.gov.ua.`,
          };
        }

        const activePrev = Array.from(availableDates)
          .filter((d) => d <= normDate)
          .sort((a, b) => b.localeCompare(a))[0] ?? null;

        return {
          exists: false,
          edDate: normDate,
          edCode,
          activeOnDate: activePrev,
          message: activePrev
            ? `Редакції від ${formatUaDate(normDate)} для акта «${radaId}» не існує — додати не можна. Станом на цю дату діяла редакція від ${formatUaDate(activePrev)}.`
            : `Редакції від ${formatUaDate(normDate)} для акта «${radaId}» не існує на data.rada.gov.ua — додати не можна.`,
        };
      }
    } catch {
      // Fallback below
    }
  }

  // 2. Fallback check via /laws/show/{id}/{edCode}.json verifying returned `datred` matches normDate
  if (!cardHasAuthoritativeDates) {
    const showJsonUrl = withOptionalToken(
      `https://${ALLOWED_AUTOMATED_HOST}/laws/show/${safeId}/${edCode}.json`,
      token
    );
    const showTry = await fetchTextWithFallback(
      [{ url: showJsonUrl, profile: 'openData', accept: 'application/json, */*;q=0.8' }],
      undefined,
      token
    );

    if (showTry.res?.ok && showTry.text) {
      try {
        const rawShow = JSON.parse(showTry.text) as Record<string, unknown>;
        const showDoc =
          (rawShow.doc && typeof rawShow.doc === 'object' ? (rawShow.doc as Record<string, unknown>) : null) ?? rawShow;
        const returnedDate = normalizeRadaDate(
          showDoc.datred !== undefined
            ? String(showDoc.datred)
            : showDoc.dat_red !== undefined
            ? String(showDoc.dat_red)
            : showDoc.data_red !== undefined
            ? String(showDoc.data_red)
            : null
        );
        if (returnedDate === normDate) {
          return {
            exists: true,
            edDate: normDate,
            edCode,
            message: `Знайдено редакцію від ${formatUaDate(normDate)} на data.rada.gov.ua.`,
          };
        }
        return {
          exists: false,
          edDate: normDate,
          edCode,
          activeOnDate: returnedDate,
          message: returnedDate
            ? `Редакції від ${formatUaDate(normDate)} для акта «${radaId}» не існує — додати не можна. Станом на цю дату діяла редакція від ${formatUaDate(returnedDate)}.`
            : `Редакції від ${formatUaDate(normDate)} для акта «${radaId}» не існує — додати не можна.`,
        };
      } catch {
        // Invalid JSON response
      }
    }

    if (showTry.lastStatus === 404 || cardTry.lastStatus === 404) {
      return {
        exists: false,
        edDate: normDate,
        edCode,
        message: `Редакції від ${formatUaDate(normDate)} для акта «${radaId}» не існує на data.rada.gov.ua.`,
      };
    }

    if (
      cardTry.sawNetworkError ||
      showTry.sawNetworkError ||
      showTry.lastStatus === undefined ||
      showTry.lastStatus === 403 ||
      showTry.lastStatus === 429
    ) {
      return {
        exists: false,
        edDate: normDate,
        edCode,
        portalError: true,
        message:
          'Не вдалося підтвердити існування редакції через обмеження доступу до data.rada.gov.ua. Якщо маєте файл цієї редакції — додайте її через форму нижче.',
      };
    }
  }

  return {
    exists: false,
    edDate: normDate,
    edCode,
    message: `Редакції від ${formatUaDate(normDate)} для акта «${radaId}» не існує — додати не можна.`,
  };
}

export interface RadaSearchMatch {
  radaId: string;
  orgnum?: string;
  title: string;
  kind: string;
  source: 'library' | 'catalog' | 'opendata';
}

interface CatalogEntry {
  radaId: string;
  orgnum?: string;
  title: string;
  kind: string;
}

const CORE_UKRAINIAN_ACTS: CatalogEntry[] = [
  { radaId: '254к/96-вр', title: 'Конституція України', kind: 'Конституція України' },
  { radaId: '1700-18', orgnum: '1700-VII', title: 'Про запобігання корупції', kind: 'Закон України' },
  { radaId: '2297-17', orgnum: '2297-VI', title: 'Про захист персональних даних', kind: 'Закон України' },
  { radaId: '435-15', orgnum: '435-IV', title: 'Цивільний кодекс України', kind: 'Кодекс України' },
  { radaId: '436-15', orgnum: '436-IV', title: 'Господарський кодекс України', kind: 'Кодекс України' },
  { radaId: '2341-14', orgnum: '2341-III', title: 'Кримінальний кодекс України', kind: 'Кодекс України' },
  { radaId: '4651-17', orgnum: '4651-VI', title: 'Кримінальний процесуальний кодекс України', kind: 'Кодекс України' },
  { radaId: '322-08', orgnum: '322-VIII', title: 'Кодекс законів про працю України (КЗпП)', kind: 'Кодекс України' },
  { radaId: '2755-17', orgnum: '2755-VI', title: 'Податковий кодекс України', kind: 'Кодекс України' },
  { radaId: '2456-17', orgnum: '2456-VI', title: 'Бюджетний кодекс України', kind: 'Кодекс України' },
  { radaId: '2768-14', orgnum: '2768-III', title: 'Земельний кодекс України', kind: 'Кодекс України' },
  { radaId: '2947-14', orgnum: '2947-III', title: 'Сімейний кодекс України', kind: 'Кодекс України' },
  { radaId: '80731-10', orgnum: '80731-X', title: 'Кодекс України про адміністративні правопорушення (КУпАП)', kind: 'Кодекс України' },
  { radaId: '2747-15', orgnum: '2747-IV', title: 'Кодекс адміністративного судочинства України', kind: 'Кодекс України' },
  { radaId: '1618-15', orgnum: '1618-IV', title: 'Цивільний процесуальний кодекс України', kind: 'Кодекс України' },
  { radaId: '1798-12', orgnum: '1798-XII', title: 'Господарський процесуальний кодекс України', kind: 'Кодекс України' },
  { radaId: '4495-17', orgnum: '4495-VI', title: 'Митний кодекс України', kind: 'Кодекс України' },
  { radaId: '396-20', orgnum: '396-IX', title: 'Виборчий кодекс України', kind: 'Кодекс України' },
  { radaId: '5403-17', orgnum: '5403-VI', title: 'Кодекс цивільного захисту України', kind: 'Кодекс України' },
  { radaId: '2939-17', orgnum: '2939-VI', title: 'Про доступ до публічної інформації', kind: 'Закон України' },
  { radaId: '922-19', orgnum: '922-VIII', title: 'Про публічні закупівлі', kind: 'Закон України' },
  { radaId: '2275-19', orgnum: '2275-VIII', title: 'Про товариства з обмеженою та додатковою відповідальністю', kind: 'Закон України' },
  { radaId: '2465-20', orgnum: '2465-IX', title: 'Про акціонерні товариства', kind: 'Закон України' },
  { radaId: '755-15', orgnum: '755-IV', title: 'Про державну реєстрацію юридичних осіб, фізичних осіб - підприємців та громадських формувань', kind: 'Закон України' },
  { radaId: '2801-20', orgnum: '2801-IX', title: 'Про електронну ідентифікацію та електронні довірчі послуги', kind: 'Закон України' },
  { radaId: '1089-20', orgnum: '1089-IX', title: 'Про електронні комунікації', kind: 'Закон України' },
  { radaId: '996-14', orgnum: '996-XIV', title: 'Про бухгалтерський облік та фінансову звітність в Україні', kind: 'Закон України' },
  { radaId: '2694-12', orgnum: '2694-XII', title: 'Про охорону праці', kind: 'Закон України' },
  { radaId: '1023-12', orgnum: '1023-XII', title: 'Про захист прав споживачів', kind: 'Закон України' },
  { radaId: '222-19', orgnum: '222-VIII', title: 'Про ліцензування видів господарської діяльності', kind: 'Закон України' },
  { radaId: '2121-14', orgnum: '2121-III', title: 'Про банки і банківську діяльність', kind: 'Закон України' },
  { radaId: '389-19', orgnum: '389-VIII', title: 'Про правовий режим воєнного стану', kind: 'Закон України' },
  { radaId: '3543-12', orgnum: '3543-XII', title: 'Про мобілізаційну підготовку та мобілізацію', kind: 'Закон України' },
  { radaId: '2136-20', orgnum: '2136-IX', title: 'Про організацію трудових відносин в умовах воєнного стану', kind: 'Закон України' },
  { radaId: '2469-19', orgnum: '2469-VIII', title: 'Про національну безпеку України', kind: 'Закон України' },
  { radaId: '2163-19', orgnum: '2163-VIII', title: 'Про основні засади забезпечення кібербезпеки України', kind: 'Закон України' },
  { radaId: '2145-19', orgnum: '2145-VIII', title: 'Про освіту', kind: 'Закон України' },
  { radaId: '280/97-вр', title: 'Про місцеве самоврядування в Україні', kind: 'Закон України' },
  { radaId: '794-18', orgnum: '794-VII', title: 'Про Кабінет Міністрів України', kind: 'Закон України' },
  { radaId: '2073-20', orgnum: '2073-IX', title: 'Про адміністративну процедуру', kind: 'Закон України' },
  { radaId: '889-19', orgnum: '889-VIII', title: 'Про державну службу', kind: 'Закон України' },
  { radaId: '2473-19', orgnum: '2473-VIII', title: 'Про валюту і валютні операції', kind: 'Закон України' },
  { radaId: '1591-20', orgnum: '1591-IX', title: 'Про платіжні послуги', kind: 'Закон України' },
  { radaId: '1953-20', orgnum: '1953-IX', title: 'Про фінансові послуги та фінансові компанії', kind: 'Закон України' },
  { radaId: '2849-20', orgnum: '2849-IX', title: 'Про медіа', kind: 'Закон України' },
];

const CATALOG_CACHE_TTL_MS = 30 * 60 * 1000;
let openDataCatalogCache: { fetchedAt: number; items: CatalogEntry[] } | null = null;

async function getOpenDataCatalog(): Promise<CatalogEntry[]> {
  if (openDataCatalogCache && Date.now() - openDataCatalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return openDataCatalogCache.items;
  }

  const token = process.env.RADA_OPEN_DATA_TOKEN?.trim() || undefined;
  const feedUrls = [
    `https://${ALLOWED_AUTOMATED_HOST}/laws/main/k.json`,
    `https://${ALLOWED_AUTOMATED_HOST}/laws/main/k/page2.json`,
    `https://${ALLOWED_AUTOMATED_HOST}/laws/main/k/page3.json`,
    `https://${ALLOWED_AUTOMATED_HOST}/laws/main/n.json`,
    `https://${ALLOWED_AUTOMATED_HOST}/laws/main/r.json`,
  ];

  const byNreg = new Map<string, CatalogEntry>();
  for (const rawUrl of feedUrls) {
    try {
      const url = withOptionalToken(rawUrl, token);
      await enforceRateLimit();
      const res = await fetch(url, {
        headers: buildHeaders('openData', 'application/json, */*;q=0.8', undefined, token),
        redirect: 'follow',
        signal: AbortSignal.timeout(RADA_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const text = await decodeResponseText(res);
      if (!text.trim().startsWith('{')) continue;
      const data = JSON.parse(text) as { list?: Array<Record<string, unknown>> };
      if (!Array.isArray(data.list)) continue;
      for (const item of data.list) {
        const nreg = typeof item.nreg === 'string' ? item.nreg.trim() : '';
        const nazva = typeof item.nazva === 'string' ? item.nazva.trim() : '';
        if (!nreg || !nazva) continue;
        const orgnum =
          typeof item.orgnum === 'string' && item.orgnum.trim()
            ? item.orgnum.trim()
            : typeof item.n_vlas === 'string' && item.n_vlas.trim()
            ? item.n_vlas.trim()
            : undefined;
        if (!byNreg.has(nreg)) {
          byNreg.set(nreg, {
            radaId: nreg,
            orgnum,
            title: nazva,
            kind: item.typ === 2 ? 'Постанова ВРУ' : item.orgid === 70 ? 'Акт НБУ' : 'Закон України',
          });
        }
      }
    } catch {
      // Skip feed error gracefully
    }
  }

  const items = Array.from(byNreg.values());
  if (items.length > 0) {
    openDataCatalogCache = { fetchedAt: Date.now(), items };
  }
  return items;
}

/**
 * Search legal acts by registration code, official number (orgnum), portal URL, or title keywords.
 */
export async function searchRadaActs(
  query: string,
  localDocs: Array<{ radaId: string; title: string; kind: string }> = []
): Promise<{
  parsed: ParsedRadaQueryResult;
  matches: RadaSearchMatch[];
}> {
  const parsed = parseRadaQuery(query);
  const rawLower = parsed.cleanQuery.toLowerCase();
  const tokens = rawLower
    .split(/[\s,«»"'()]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const merged = new Map<string, RadaSearchMatch>();
  const scoreMap = new Map<string, number>();

  const addCandidate = (candidate: RadaSearchMatch, baseBoost = 0) => {
    const idLower = candidate.radaId.toLowerCase();
    const orgLower = (candidate.orgnum ?? '').toLowerCase();
    const titleLower = candidate.title.toLowerCase();

    let score = 0;
    if (parsed.radaId) {
      const targetLower = parsed.radaId.toLowerCase();
      if (idLower === targetLower || orgLower === targetLower) score = 1000;
      else if (idLower.includes(targetLower) || orgLower.includes(targetLower)) score = 400;
    } else if (rawLower) {
      if (idLower === rawLower || orgLower === rawLower) score = 950;
      else if (titleLower === rawLower) score = 900;
      else if (titleLower.includes(rawLower)) score = 600;
      else if (tokens.length > 0 && tokens.every((t) => titleLower.includes(t) || idLower.includes(t) || orgLower.includes(t))) {
        score = 450 + tokens.length * 10;
      } else if (idLower.includes(rawLower) || orgLower.includes(rawLower)) {
        score = 350;
      }
    }

    if (score <= 0) return;
    score += baseBoost;

    const prevScore = scoreMap.get(candidate.radaId) ?? -1;
    if (score > prevScore) {
      scoreMap.set(candidate.radaId, score);
      merged.set(candidate.radaId, candidate);
    }
  };

  for (const d of localDocs) {
    addCandidate({ radaId: d.radaId, title: d.title, kind: d.kind, source: 'library' }, 40);
  }
  for (const c of CORE_UKRAINIAN_ACTS) {
    addCandidate({ ...c, source: 'catalog' }, 20);
  }

  // Direct lookup by code/URL on data.rada.gov.ua card.json when user entered a code, number, or link
  if (parsed.radaId) {
    try {
      const token = process.env.RADA_OPEN_DATA_TOKEN?.trim() || undefined;
      const safeId = extractSafeId(parsed.radaId);
      const cardUrl = withOptionalToken(`https://${ALLOWED_AUTOMATED_HOST}/laws/card/${safeId}.json`, token);
      const resTry = await fetchTextWithFallback(
        [{ url: cardUrl, profile: 'openData', accept: 'application/json, */*;q=0.8' }],
        undefined,
        token
      );
      if (resTry.res?.ok && resTry.text) {
        const raw = JSON.parse(resTry.text) as Record<string, unknown>;
        const card =
          (raw.doc && typeof raw.doc === 'object' ? (raw.doc as Record<string, unknown>) : null) ?? raw;
        const nreg = typeof card.nreg === 'string' && card.nreg.trim() ? card.nreg.trim() : parsed.radaId;
        const orgnum =
          typeof card.orgnum === 'string' && card.orgnum.trim()
            ? card.orgnum.trim()
            : typeof card.n_vlas === 'string' && card.n_vlas.trim()
            ? card.n_vlas.trim()
            : undefined;
        const title =
          typeof card.nazva === 'string' && card.nazva.trim()
            ? card.nazva.trim()
            : `Нормативно-правовий акт № ${nreg}`;
        scoreMap.set(nreg, 2000);
        merged.set(nreg, {
          radaId: nreg,
          orgnum,
          title,
          kind: typeof card.typ === 'string' && card.typ.trim() ? card.typ.trim() : 'Закон України',
          source: 'opendata',
        });
      }
    } catch {
      // Keep local/catalog matches if direct lookup fails
    }
  } else if (rawLower.length >= 2) {
    // Query cached VRU Open Data feeds (k.json, n.json, r.json) for title / number search
    const openCatalog = await getOpenDataCatalog();
    for (const item of openCatalog) {
      addCandidate({ ...item, source: 'opendata' }, 5);
    }
  }

  const matches = Array.from(merged.values())
    .sort((a, b) => (scoreMap.get(b.radaId) ?? 0) - (scoreMap.get(a.radaId) ?? 0))
    .slice(0, 12);

  return { parsed, matches };
}
