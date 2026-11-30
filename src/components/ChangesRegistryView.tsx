import { useMemo, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ChevronRight, RotateCcw, Search } from 'lucide-react';
import type { ChangeRecord, SignificanceLevel } from '../core/types.ts';
import { computeInlineRedline } from '../utils/inlineDiff.ts';
import { plural } from './ComparisonOverview.tsx';
import { themeOf } from '../core/themes.ts';

export type QuickImpactFilter =
  | 'all'
  | 'substantive'
  | 'added'
  | 'removed'
  | 'modified'
  | 'moved';

interface ChangesRegistryViewProps {
  changes: ChangeRecord[];
  search: string;
  onSelectChange: (change: ChangeRecord) => void;
  onResetFilters: () => void;
  /** changeId → ["Політика обробки ПД, п. 5.2", …] from the internal-documents digest. */
  affectedDocs?: Map<number, string[]>;
}

const SECTIONS: Array<{ level: SignificanceLevel; title: string }> = [
  { level: 'висока', title: 'Що треба зробити' },
  { level: 'середня', title: 'Що уточнено' },
  { level: 'низька', title: 'Технічні правки' },
];

const SNIPPET_MAX = 110;

/* ---------- Text helpers ---------- */

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function clip(s: string, max = SNIPPET_MAX): string {
  const t = s.replace(/\s+/g, ' ').trim().replace(/^[,;:]\s*/, '');
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
}

function sentenceCase(s: string): string {
  if (s.length > 3 && s === s.toUpperCase()) {
    const lower = s.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }
  return s;
}

/** "Ст. 16 «Порядок доступу…» → ч. 3" → { ref: "ст. 16, ч. 3", title: "Порядок доступу…" } */
function parseLocation(c: ChangeRecord): { ref: string; title: string | null } {
  const raw =
    c.contextPath || (c.oldPath === c.newPath ? c.oldPath : c.newPath.startsWith('—') ? c.oldPath : c.newPath);
  const parts = raw.split(/\s*→\s*/);
  const head = parts[0] ?? raw;
  const titleMatch = head.match(/«([^»]+)»?/);
  const headRef = head.replace(/«[^»]*»?/, '').trim();
  const ref = [headRef, ...parts.slice(1)].filter(Boolean).join(', ');
  return { ref: (ref || raw).toLowerCase(), title: titleMatch ? sentenceCase(titleMatch[1]) : null };
}

/** A human title for the row; machine-ish headlines get rewritten. */
function rowTitle(c: ChangeRecord): string {
  const h = c.headline?.trim() ?? '';
  if (/^число\/строк/i.test(h)) return 'Змінено строк або кількісний показник';
  if (/^доповнено текстом/i.test(h)) return 'Норму доповнено';
  if (/^вилучено текст/i.test(h)) return 'Частину тексту вилучено';
  if (/^характер норми/i.test(h)) return capitalize(h.replace(/^характер норми:\s*/i, 'Норма змінила характер: '));
  if (/^(вилучено|додано) [^:]+:/i.test(h)) {
    return c.structType === 'вилучення'
      ? `Скасовано ${h.match(/^вилучено ([^:]+):/i)?.[1] ?? 'норму'}`
      : `Нова норма: ${h.match(/^додано ([^:]+):/i)?.[1] ?? ''}`.trim();
  }
  return capitalize(h || c.explanation || c.legalEffect || c.structType);
}

function Highlight({ text, keywords }: { text: string; keywords: string[] }): ReactNode {
  if (!text || keywords.length === 0) return text;
  const escaped = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-[var(--badge-medium-bg)] text-[var(--text)] px-0.5 rounded-sm">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

/* ---------- Row ---------- */

const ADDED: Record<string, string> = {
  розділ: 'новий розділ',
  глава: 'нову главу',
  стаття: 'нову статтю',
  частина: 'нову частину',
  пункт: 'новий пункт',
  підпункт: 'новий підпункт',
  абзац: 'новий абзац',
};
const REMOVED: Record<string, string> = {
  розділ: 'розділ',
  глава: 'главу',
  стаття: 'статтю',
  частина: 'частину',
  пункт: 'пункт',
  підпункт: 'підпункт',
  абзац: 'абзац',
};

/** One short sentence: what happened to this provision. */
function plainTitle(c: ChangeRecord): string {
  if (c.structType === 'додавання') return `Додано ${ADDED[c.nodeType] ?? 'нову норму'}`;
  if (c.structType === 'вилучення') return `Вилучено ${REMOVED[c.nodeType] ?? 'норму'}`;
  return rowTitle(c);
}

const CONTEXT = 70;

/**
 * The changed passage with a little context on each side, as two lines:
 * "was" with the removed words struck, "now" with the new words marked.
 */
function BeforeAfter({ c, keywords }: { c: ChangeRecord; keywords: string[] }) {
  const del = 'line-through decoration-[var(--accent-rose)] text-[var(--diff-del-text)]';
  const ins = 'bg-[var(--diff-add-bg)] text-[var(--diff-add-text)] rounded-[4px] px-0.5';
  const label = 'text-[12px] font-medium text-[var(--muted)] pt-[2px]';
  const line = 'text-[14px] leading-relaxed text-[var(--text-2)] dark:text-[var(--text)] line-clamp-3';

  if (c.structType === 'додавання' || !c.oldFullText) {
    return (
      <span className="grid grid-cols-[52px_minmax(0,1fr)] gap-x-3">
        <span className={label}>Текст</span>
        <span className={line}>
          <span className={ins}>
            <Highlight text={c.newFullText} keywords={keywords} />
          </span>
        </span>
      </span>
    );
  }
  if (c.structType === 'вилучення' || !c.newFullText) {
    return (
      <span className="grid grid-cols-[52px_minmax(0,1fr)] gap-x-3">
        <span className={label}>Було</span>
        <span className={line}>
          <span className={del}>
            <Highlight text={c.oldFullText} keywords={keywords} />
          </span>
        </span>
      </span>
    );
  }

  const segs = computeInlineRedline(c.oldFullText, c.newFullText);
  const first = segs.findIndex((x) => x.type !== 'equal');
  if (first < 0) return null;
  let last = first;
  segs.forEach((x, i) => {
    if (x.type !== 'equal') last = i;
  });
  const before = segs.slice(0, first).map((x) => x.text).join(' ');
  const after = segs.slice(last + 1).map((x) => x.text).join(' ');
  const head = before.length > CONTEXT ? `…${before.slice(-CONTEXT).replace(/^\S*\s/, '')}` : before;
  const tail = after.length > CONTEXT ? `${after.slice(0, CONTEXT).replace(/\s\S*$/, '')}…` : after;
  const middle = segs.slice(first, last + 1);

  const side = (kind: 'delete' | 'insert') => (
    <>
      {head && <Highlight text={`${head} `} keywords={keywords} />}
      {middle.map((x, i) =>
        x.type === 'equal' ? (
          <span key={i}>
            <Highlight text={`${x.text} `} keywords={keywords} />
          </span>
        ) : x.type === kind ? (
          <span key={i}>
            <span className={kind === 'delete' ? del : ins}>
              <Highlight text={x.text} keywords={keywords} />
            </span>{' '}
          </span>
        ) : null
      )}
      {tail && <Highlight text={tail} keywords={keywords} />}
    </>
  );

  return (
    <span className="grid grid-cols-[52px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
      <span className={label}>Було</span>
      <span className={line}>{side('delete')}</span>
      <span className={label}>Стало</span>
      <span className={line}>{side('insert')}</span>
    </span>
  );
}

function ChangeRow({
  c,
  keywords,
  docs,
  onSelect,
}: {
  c: ChangeRecord;
  keywords: string[];
  docs: string[];
  onSelect: () => void;
}) {
  const { ref, title } = parseLocation(c);
  const theme = themeOf(c);
  const actors = c.affectedActors ?? [];

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className="group w-full text-left px-5 sm:px-[21px] py-5 hover:bg-[var(--fill-1)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-[var(--fill-1)] space-y-2.5"
      >
        {/* where · topic */}
        <span className="flex items-start justify-between gap-4">
          <span className="text-[13px] text-[var(--muted)] min-w-0">
            <Highlight text={ref} keywords={keywords} />
            {title && (
              <>
                {' · '}
                <Highlight text={title} keywords={keywords} />
              </>
            )}
          </span>
          <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-[var(--accent-indigo-soft)] text-[12px] font-medium text-[var(--accent)]">
            {theme.label}
          </span>
        </span>
        {/* what happened, in words */}
        <span className="flex items-center justify-between gap-4">
          <span className="text-[16px] leading-snug font-semibold text-[var(--text)]">
            <Highlight text={plainTitle(c)} keywords={keywords} />
          </span>
          <ChevronRight className="w-4 h-4 shrink-0 text-[var(--muted-2)] group-hover:text-[var(--text)] transition-colors" />
        </span>
        {/* was / now */}
        <BeforeAfter c={c} keywords={keywords} />
        {/* who and which of your documents */}
        {(actors.length > 0 || docs.length > 0) && (
          <span className="block text-[12.5px] text-[var(--muted)]">
            {actors.length > 0 && (
              <>
                Стосується: <span className="text-[var(--text)]">{actors.slice(0, 4).join(', ')}</span>
              </>
            )}
            {actors.length > 0 && docs.length > 0 && <span className="mx-2">·</span>}
            {docs.length > 0 && (
              <>
                Ваші документи: <span className="text-[var(--accent)]">{docs.join('; ')}</span>
              </>
            )}
          </span>
        )}
      </button>
    </li>
  );
}

/* ---------- List ---------- */

export function ChangesRegistryView({
  changes,
  search,
  onSelectChange,
  onResetFilters,
  affectedDocs,
}: ChangesRegistryViewProps) {
  const keywords = useMemo(
    () =>
      search
        .trim()
        .toLowerCase()
        .split(/[\s,;]+/)
        .filter(Boolean),
    [search]
  );
  const [technicalOpen, setTechnicalOpen] = useState(false);

  const sections = useMemo(
    () =>
      SECTIONS.map((s) => ({ ...s, items: changes.filter((c) => c.level === s.level) })).filter(
        (s) => s.items.length > 0
      ),
    [changes]
  );

  if (changes.length === 0) {
    return (
      <div className="macpaw-card px-6 py-12 text-center">
        <Search className="w-5 h-5 mx-auto text-[var(--muted-2)]" aria-hidden="true" />
        <h3 className="mt-3 text-[15px] font-semibold text-[var(--text)]">Нічого не знайдено</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">Спробуйте інший запит або покажіть усі зміни.</p>
        <button
          type="button"
          onClick={onResetFilters}
          className="mt-4 macpaw-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Показати всі зміни
        </button>
      </div>
    );
  }

  const onlyTechnical = sections.length === 1 && sections[0].level === 'низька';
  const searching = keywords.length > 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-6"
    >
      {sections.map((s) => {
        const collapsible = s.level === 'низька' && !onlyTechnical && !searching;
        const open = !collapsible || technicalOpen;
        return (
          <section key={s.level} aria-labelledby={`sec-${s.level}`} className="space-y-3">
            <div className="px-[21px] flex items-baseline justify-between gap-3">
              <h2 id={`sec-${s.level}`} className="text-[15px] font-semibold text-[var(--text)]">
                {s.title} <span className="ml-1 font-medium tabular-nums text-[var(--muted-2)]">{s.items.length}</span>
              </h2>
              {collapsible && (
                <button
                  type="button"
                  onClick={() => setTechnicalOpen((v) => !v)}
                  aria-expanded={open}
                  className="text-[12.5px] font-medium text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                >
                  {open ? 'Згорнути' : 'Показати'}
                </button>
              )}
            </div>
            {open && (
              <ol className="macpaw-card overflow-hidden divide-y divide-[var(--line)]">
                {s.items.map((c) => (
                  <ChangeRow
                    key={c.id}
                    c={c}
                    keywords={keywords}
                    docs={affectedDocs?.get(c.id) ?? []}
                    onSelect={() => onSelectChange(c)}
                  />
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </motion.div>
  );
}
