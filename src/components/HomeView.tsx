import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Bell, GitCompareArrows, History, Info, Search } from 'lucide-react';
import type { ComparisonSummaryRecord, NotificationRecord, UserRecord } from '../core/types.ts';
import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { formatUaDateShort } from '../utils/dateFormat.ts';
import { dateRange, shortTitle } from './AppNavigation.tsx';
import { plural } from './ComparisonOverview.tsx';
import { PageHeader } from './PageHeader.tsx';
import { FanStats } from './FanStats.tsx';

interface HomeViewProps {
  user: UserRecord | null;
  comparisons: ComparisonSummaryRecord[];
  notifications: NotificationRecord[];
  onFindEdition: () => void;
  onCompare: () => void;
  onHistory: () => void;
  onMonitoring: () => void;
  onOpenComparison: (id: number) => void;
  onCompareAct: (radaId: string) => void;
  onAbout: () => void;
}

interface LegislationAct {
  radaId: string;
  number: string;
  title: string;
  date: string;
}

interface LegislationStats {
  totals: { all: number | null; rada: number | null; international: number | null; minjust: number | null };
  presidentToday: number;
  presidentWeek: number;
  lawsMonth: number;
  updatedDocuments: number;
  latestLaws: LegislationAct[];
  latestEditions: LegislationAct[];
  fetchedAt: string;
}

interface Quote {
  text: string;
  who: string;
}

const QUOTES: Quote[] = [
  { text: 'Things change. People change. And if you don’t change with them, you get left behind.', who: 'Harvey Specter, Suits' },
  { text: 'Win a no-win situation by rewriting the rules.', who: 'Harvey Specter, Suits' },
  { text: 'The greatest danger in times of turbulence is not the turbulence; it is to act with yesterday’s logic.', who: 'Peter Drucker' },
  {
    text: 'In times of change learners inherit the earth; while the learned find themselves beautifully equipped to deal with a world that no longer exists.',
    who: 'Eric Hoffer',
  },
  { text: 'Whosoever desires constant success must change his conduct with the times.', who: 'Niccolò Machiavelli' },
  { text: 'Norma, norma, norma..', who: 'creators of Norma' },
];
const QUOTE_INTERVAL_MS = 12_000;

const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('uk-UA'));

function firstName(user: UserRecord | null): string | null {
  const name = user?.name?.trim();
  return name ? name.split(/\s+/)[0] : null;
}

/* ---------- Blocks ---------- */

type FixPhase = 'plain' | 'struck' | 'fixed';

/**
 * "Norma" gets corrected like a proofread line: it is struck through and the
 * Ukrainian «Норма» is written in above it — the kind of change Norma tracks.
 * Plays once on load and again on hover; clicking opens the About page.
 */
function NormaWord({ onClick }: { onClick: () => void }) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<FixPhase>(reduce ? 'fixed' : 'plain');
  const timers = useRef<number[]>([]);

  const play = useCallback(() => {
    if (reduce) return;
    timers.current.forEach((t) => window.clearTimeout(t));
    setPhase('plain');
    timers.current = [window.setTimeout(() => setPhase('struck'), 800), window.setTimeout(() => setPhase('fixed'), 1500)];
  }, [reduce]);

  useEffect(() => {
    play();
    const pending = timers.current;
    return () => pending.forEach((t) => window.clearTimeout(t));
  }, [play]);

  const struck = phase !== 'plain';

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => phase === 'fixed' && play()}
      title="Що таке Norma?"
      aria-label="Норма — дізнатися більше про сервіс"
      className="relative inline-block cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-indigo-soft)]"
    >
      <span
        aria-hidden="true"
        className={`relative inline-block transition-colors duration-300 ${struck ? 'text-[var(--muted-2)]' : ''}`}
      >
        Norma
        {/* Hand-drawn strike: a wobbly stroke out and a looser one back, drawn like a pen. */}
        <svg
          viewBox="0 0 100 20"
          preserveAspectRatio="none"
          className="absolute left-[-4%] top-[30%] w-[108%] h-[45%] overflow-visible pointer-events-none"
        >
          <motion.path
            d="M2 13 C 18 9, 30 15, 46 11 S 78 8, 98 10"
            fill="none"
            stroke="var(--accent-indigo)"
            strokeWidth="3"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            initial={false}
            animate={{ pathLength: struck ? 1 : 0, opacity: struck ? 1 : 0 }}
            transition={{ duration: reduce ? 0 : 0.35, ease: 'easeOut' }}
          />
          <motion.path
            d="M95 14 C 74 16, 52 9, 30 15 S 10 13, 5 16"
            fill="none"
            stroke="var(--accent-indigo)"
            strokeWidth="2.5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            initial={false}
            animate={{ pathLength: struck ? 1 : 0, opacity: struck ? 1 : 0 }}
            transition={{ duration: reduce ? 0 : 0.3, delay: reduce || !struck ? 0 : 0.3, ease: 'easeOut' }}
          />
        </svg>
      </span>
      <AnimatePresence>
        {phase === 'fixed' && (
          <motion.span
            key="uk"
            aria-hidden="true"
            style={{ fontFamily: "'Caveat', cursive" }}
            className="absolute left-[0.15em] bottom-[74%] text-[0.92em] leading-none font-semibold text-[var(--accent-indigo)] whitespace-nowrap -rotate-[5deg] origin-bottom-left"
            initial={reduce ? false : { clipPath: 'inset(0 100% 0 0)' }}
            animate={{ clipPath: 'inset(0 0% 0 0)' }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.7, ease: 'easeInOut' }}
          >
            Норма
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}

function QuoteRotator() {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * QUOTES.length));
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % QUOTES.length), QUOTE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused]);
  const quote = QUOTES[index];

  return (
    <figure className="flex gap-3" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <span
        aria-hidden="true"
        className="font-heading text-[56px] leading-[0.8] font-bold text-[var(--accent-indigo)] select-none"
      >
        “
      </span>
      <AnimatePresence mode="wait">
        <motion.div
          key={index}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.3 }}
          className="min-w-0 pt-1"
        >
          <blockquote lang="en" className="text-[18px] leading-snug font-semibold tracking-[-0.01em] text-[var(--text)]">
            {quote.text}
          </blockquote>
          <figcaption lang="en" className="mt-2 text-[12.5px] text-[var(--muted)]">
            {quote.who}
          </figcaption>
        </motion.div>
      </AnimatePresence>
    </figure>
  );
}

function Metric({ value, label, hint, loading }: { value: string; label: string; hint: string; loading: boolean }) {
  return (
    <div className="px-5 py-4 min-w-0">
      {loading ? (
        <>
          <span className="block h-[26px] w-24 rounded-md bg-[var(--fill-2)] animate-pulse" />
          <span className="mt-2.5 block h-3.5 w-40 max-w-full rounded bg-[var(--fill-2)] animate-pulse" />
          <span className="mt-1.5 block h-3 w-32 max-w-full rounded bg-[var(--fill-1)] animate-pulse" />
        </>
      ) : (
        <>
          <p className="font-heading text-[26px] font-bold leading-none tabular-nums tracking-[-0.02em] text-[var(--text)]">
            {value}
          </p>
          <p className="mt-2 text-[13px] font-medium leading-snug text-[var(--text)]">{label}</p>
          <p className="mt-0.5 text-[12px] leading-snug text-[var(--muted)] truncate" title={hint}>
            {hint}
          </p>
        </>
      )}
    </div>
  );
}

/** Section heading that sits above its card, on the page background. */
function CardTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-[21px] min-h-8">
      <h2 className="text-[15px] font-semibold text-[var(--text)]">{title}</h2>
      {children}
    </div>
  );
}

/* ---------- Page ---------- */

export function HomeView({
  user,
  comparisons,
  notifications,
  onFindEdition,
  onCompare,
  onHistory,
  onMonitoring,
  onOpenComparison,
  onCompareAct,
  onAbout,
}: HomeViewProps) {
  const name = firstName(user);
  const [stats, setStats] = useState<LegislationStats | null>(null);
  const [statsState, setStatsState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [feedTab, setFeedTab] = useState<'editions' | 'laws'>('editions');

  useEffect(() => {
    let cancelled = false;
    apiFetch(API_BASE + '/api/legislation-stats')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: LegislationStats) => {
        if (cancelled) return;
        setStats(data);
        setStatsState('ok');
      })
      .catch(() => {
        if (!cancelled) setStatsState('error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const recent = useMemo(
    () => [...comparisons].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
    [comparisons]
  );
  const unread = notifications.filter((n) => !n.seen).length;
  const loading = statsState === 'loading';
  const feed = feedTab === 'editions' ? stats?.latestEditions ?? [] : stats?.latestLaws ?? [];
  const updatedAt = stats
    ? new Date(stats.fetchedAt).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })
    : null;
  const lastLaw = stats?.latestLaws[0];

  const actions = [
    { label: 'Знайти редакцію', icon: Search, onClick: onFindEdition, primary: true },
    { label: 'Порівняти редакції', icon: GitCompareArrows, onClick: onCompare, primary: false },
    { label: unread > 0 ? `Сповіщення · ${unread}` : 'Сповіщення', icon: Bell, onClick: onMonitoring, primary: false },
    { label: 'Історія', icon: History, onClick: onHistory, primary: false },
  ];

  return (
    <div className="flex-1 flex flex-col gap-4">
      <PageHeader title="" inset={21} />

      {/* Welcome */}
      <section className="grid gap-x-10 gap-y-6 xl:grid-cols-[auto_minmax(0,1fr)] pb-3 px-[21px] lg:pt-[22px]">
        <div className="min-w-0">
          <h1 className="-ml-[0.06em] font-heading text-[30px] sm:text-[34px] font-bold leading-tight tracking-[-0.025em] text-[var(--text)]">
            Вітаємо у світі <NormaWord onClick={onAbout} />!
          </h1>
          <div className="mt-5 -ml-[17px] flex flex-wrap xl:flex-nowrap gap-2">
            {actions.map((a) => {
              const Icon = a.icon;
              return (
                <button
                  key={a.label}
                  type="button"
                  onClick={a.onClick}
                  className={`inline-flex items-center gap-2 h-10 px-4 rounded-full text-[13px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    a.primary ? 'macpaw-btn-primary' : 'macpaw-btn-secondary'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  {a.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="xl:pt-[4px] xl:justify-self-end min-w-0 max-w-[460px] xl:mr-12">
          <QuoteRotator />
        </div>
      </section>

      {/* Legislation today: heading on its own, the figures as a fan of cards */}
      <section aria-labelledby="legislation-today" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-[21px]">
          <h2 id="legislation-today" className="flex items-center gap-1.5 text-[15px] font-semibold text-[var(--text)]">
            Законодавство України сьогодні
            <span className="group relative inline-flex">
              <button
                type="button"
                aria-label="Звідки ці дані"
                aria-describedby="legislation-source"
                className="w-5 h-5 rounded-full grid place-items-center text-[var(--muted-2)] hover:text-[var(--text)] focus-visible:text-[var(--text)] focus-visible:outline-none cursor-help"
              >
                <Info className="w-4 h-4" />
              </button>
              <span
                id="legislation-source"
                role="tooltip"
                className="pointer-events-none absolute left-1/2 top-full mt-2 -translate-x-1/2 z-50 w-64 rounded-2xl bg-[var(--cta-bg)] px-3.5 py-2.5 text-[12.5px] font-medium leading-snug text-[var(--cta-text)] opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150"
              >
                Дані взято з відкритого порталу Верховної Ради data.rada.gov.ua. Оновлюються щогодини.
              </span>
            </span>
          </h2>
          <p className="text-[12px] text-[var(--muted-2)]">
            {statsState === 'error'
              ? 'Портал зараз не відповідає'
              : updatedAt
                ? `оновлено о ${updatedAt}`
                : ''}
          </p>
        </div>
        <FanStats count={4}>
          {[
            <Metric key="m0"
              loading={loading}
              value={num(stats?.totals.all)}
              label="документів у базі законодавства"
              hint={`з них ${num(stats?.totals.rada)} — акти Верховної Ради`}
            />,
            <Metric key="m1"
              loading={loading}
              value={num(stats?.presidentToday)}
              label={`${plural(stats?.presidentToday ?? 0, ['акт', 'акти', 'актів'])} Президента підписано сьогодні`}
              hint={`Укази й розпорядження · ${num(stats?.presidentWeek)} за 7 днів`}
            />,
            <Metric key="m2"
              loading={loading}
              value={num(stats?.lawsMonth)}
              label={`${plural(stats?.lawsMonth ?? 0, ['закон ухвалено', 'закони ухвалено', 'законів ухвалено'])} за 30 днів`}
              hint={lastLaw ? `Останній — № ${lastLaw.number} від ${formatUaDateShort(lastLaw.date)}` : 'Верховна Рада України'}
            />,
            <Metric key="m3"
              loading={loading}
              value={num(stats?.updatedDocuments)}
              label={`${plural(stats?.updatedDocuments ?? 0, ['документ оновлено', 'документи оновлено', 'документів оновлено'])}`}
              hint="Нові редакції серед останніх надходжень"
            />,
          ]}
        </FanStats>
      </section>

      {/* Feeds: fills the rest so the last block ends level with the sidebar */}
      <section className="flex-1 grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3 min-w-0">
          <CardTitle title="Що нового в законах">
            <div role="tablist" aria-label="Стрічка" className="flex gap-0.5 p-0.5 rounded-lg bg-[var(--fill-1)]">
              {(
                [
                  ['editions', 'Нові редакції'],
                  ['laws', 'Нові закони'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={feedTab === id}
                  onClick={() => setFeedTab(id)}
                  className={`px-2.5 py-1 rounded-md text-[12px] font-medium cursor-pointer transition-colors ${
                    feedTab === id ? 'bg-[var(--hl-bg)] text-[var(--hl-text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </CardTitle>
          <div className="hl-card flex-1 flex flex-col">
          {loading ? (
            <div className="p-5 space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-9 rounded-lg bg-[var(--fill-1)] animate-pulse" />
              ))}
            </div>
          ) : feed.length === 0 ? (
            <p className="px-5 py-6 text-[13px] text-[var(--muted)]">
              Не вдалося завантажити стрічку з порталу. Спробуйте пізніше.
            </p>
          ) : (
            <ul className="flex-1 flex flex-col divide-y divide-[var(--line)]">
              {feed.map((act) => (
                <li key={act.radaId} className="flex-1 flex items-center gap-4 px-5 py-3 hover:bg-[var(--fill-1)] transition-colors first:rounded-t-[inherit] last:rounded-b-[inherit]">
                  <span className="w-[52px] shrink-0 text-[12px] tabular-nums text-[var(--muted-2)]">
                    {formatUaDateShort(act.date, false)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-medium text-[var(--text)] truncate" title={act.title}>
                      {act.title}
                    </span>
                    <span className="block mt-0.5 text-[12px] text-[var(--muted-2)]">№ {act.number}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCompareAct(act.radaId)}
                      className="h-8 px-3 rounded-full text-[12px] font-semibold text-[var(--text)] hover:bg-[var(--fill-2)] cursor-pointer"
                    >
                      Порівняти
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          </div>
        </div>

        <div className="flex flex-col gap-3 min-w-0">
          <CardTitle title="Ваша робота">
            <button
              type="button"
              onClick={onHistory}
              className="text-[12.5px] font-medium text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              Уся історія
            </button>
          </CardTitle>
          <div className="hl-card flex-1 flex flex-col">
            <button
              type="button"
              onClick={onMonitoring}
              className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--line)] text-left hover:bg-[var(--fill-1)] transition-colors cursor-pointer rounded-t-[inherit]"
            >
              <span className="text-[13px] text-[var(--muted)]">
                Моніторинг:{' '}
                <span className="font-medium text-[var(--text)]">
                  {unread > 0
                    ? `${unread} ${plural(unread, ['нова редакція', 'нові редакції', 'нових редакцій'])}`
                    : 'усе переглянуто'}
                </span>
              </span>
              <ArrowRight className="w-4 h-4 text-[var(--muted-2)]" />
            </button>
            <p className="px-5 pt-3 pb-1 text-[12px] font-medium text-[var(--muted)]">Історія</p>
            {recent.length === 0 ? (
              <p className="px-5 py-6 text-[13px] text-[var(--muted)]">Тут з’являться ваші порівняння. Почніть із пошуку акта.</p>
            ) : (
              <ul className="flex-1 flex flex-col divide-y divide-[var(--line)]">
                {recent.map((c) => {
                  const h = c.stats.highCount;
                  return (
                    <li key={c.id} className="flex-1 flex last:rounded-b-[inherit]">
                      <button
                        type="button"
                        onClick={() => onOpenComparison(c.id)}
                        className="group w-full flex items-center gap-3 px-5 py-3 text-left hover:bg-[var(--fill-1)] transition-colors cursor-pointer rounded-[inherit]"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13.5px] font-medium text-[var(--text)] truncate">
                            {shortTitle(c.documentTitle)}
                          </span>
                          <span className="block mt-0.5 text-[12px] text-[var(--muted-2)]">
                            {dateRange(c)} ·{' '}
                            {h > 0
                              ? `${h} ${plural(h, ['важлива зміна', 'важливі зміни', 'важливих змін'])}`
                              : `${c.stats.totalChanges} ${plural(c.stats.totalChanges, ['зміна', 'зміни', 'змін'])}`}
                          </span>
                        </span>
                        <ArrowRight className="w-4 h-4 shrink-0 text-[var(--muted-2)] opacity-0 group-hover:opacity-100 transition-opacity" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

    </div>
  );
}
