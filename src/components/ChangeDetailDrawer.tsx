import { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X, ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react';
import type { ChangeRecord, SignificanceLevel } from '../core/types.ts';
import { computeInlineRedline } from '../utils/inlineDiff.ts';

interface ChangeDetailDrawerProps {
  change: ChangeRecord | null;
  changes?: ChangeRecord[];
  oldEdDate: string;
  newEdDate: string;
  onClose: () => void;
  onSelectChange?: (change: ChangeRecord) => void;
  onJumpToParallel?: (change: ChangeRecord) => void;
}

type TextView = 'diff' | 'old' | 'new';

const LEVEL_LABEL: Record<SignificanceLevel, string> = {
  висока: 'Важлива зміна',
  середня: 'Уточнення',
  низька: 'Технічна правка',
};

/** "Ст. 8 «Назва» → ч. 2, абз. 2" → { place: "ст. 8, ч. 2, абз. 2", title: "Назва" } */
function describePlace(c: ChangeRecord): { place: string; title: string | null } {
  const raw = c.contextPath || (c.oldPath === c.newPath ? c.oldPath : c.newPath.startsWith('—') ? c.oldPath : c.newPath);
  const title = raw.match(/«([^»]+)»/)?.[1] ?? null;
  const place = raw
    .replace(/\s*«[^»]*»?\s*/g, ' ')
    .split(/\s*→\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
    .join(', ');
  return { place: place.charAt(0).toLowerCase() + place.slice(1), title };
}

/** The whole provision with the edits marked in place (or one side of it). */
function renderText(oldText: string, newText: string, view: TextView) {
  if (view === 'old') return oldText || <span className="text-[var(--muted)]">Цієї норми раніше не було.</span>;
  if (view === 'new') return newText || <span className="text-[var(--muted)]">Норму вилучено.</span>;
  if (!oldText) return <ins className="no-underline diff-add">{newText}</ins>;
  if (!newText) return <del className="diff-del">{oldText}</del>;
  if (oldText === newText) return newText;
  return computeInlineRedline(oldText, newText).map((seg, idx) => {
    const sep = idx > 0 && !/^[.,;:!?)]/.test(seg.text) ? ' ' : '';
    if (seg.type === 'delete')
      return (
        <span key={idx}>
          {sep}
          <del className="diff-del">{seg.text}</del>
        </span>
      );
    if (seg.type === 'insert')
      return (
        <span key={idx}>
          {sep}
          <ins className="no-underline diff-add">{seg.text}</ins>
        </span>
      );
    return (
      <span key={idx}>
        {sep}
        {seg.text}
      </span>
    );
  });
}

export function ChangeDetailDrawer({
  change,
  changes = [],
  oldEdDate,
  newEdDate,
  onClose,
  onSelectChange,
  onJumpToParallel,
}: ChangeDetailDrawerProps) {
  const [view, setView] = useState<TextView>('diff');

  const currentIndex = change ? changes.findIndex((c) => c.id === change.id) : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < changes.length - 1;
  const go = (delta: number) => {
    const next = changes[currentIndex + delta];
    if (next && onSelectChange) onSelectChange(next);
  };

  useEffect(() => {
    setView('diff');
  }, [change?.id]);

  useEffect(() => {
    if (!change) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) {
        e.preventDefault();
        go(-1);
      } else if (e.key === 'ArrowRight' && hasNext) {
        e.preventDefault();
        go(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [change, changes, currentIndex, hasPrev, hasNext, onClose, onSelectChange]);

  const place = change ? describePlace(change) : null;
  const edits = change
    ? change.fragments.filter((f) => (f.oldText || f.newText) && f.oldText.trim() !== f.newText.trim()).slice(0, 6)
    : [];
  // Only what is new in the editorial notes: usually the law that made this change.
  const notes = change ? change.newServiceNotes.filter((n) => !change.oldServiceNotes.includes(n)) : [];

  return (
    <AnimatePresence>
      {change && place && (
        <>
          <motion.div
            key="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="fixed inset-0 z-40 bg-black/28 dark:bg-black/65 backdrop-blur-[4px]"
            onClick={onClose}
            aria-hidden="true"
          />
          <motion.aside
            key="drawer-sheet"
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 40 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            aria-label="Зміна"
            className="fixed inset-y-0 right-0 z-50 w-full md:w-[760px] macpaw-drawer flex flex-col overflow-hidden rounded-none md:rounded-l-[24px]"
          >
            {/* Top bar: where we are in the list, and close */}
            <div className="flex items-center justify-between gap-3 px-6 sm:px-8 pt-5 shrink-0">
              <span
                className={`px-2.5 py-1 rounded-full text-[12px] font-semibold ${
                  change.level === 'висока'
                    ? 'bg-[var(--badge-high-bg)] text-[var(--badge-high-text)]'
                    : 'bg-[var(--fill-1)] text-[var(--text-2)] dark:text-[var(--text)]'
                }`}
              >
                {LEVEL_LABEL[change.level]}
              </span>
              <div className="flex items-center gap-1.5">
                {changes.length > 1 && onSelectChange && (
                  <>
                    <button
                      type="button"
                      onClick={() => go(-1)}
                      disabled={!hasPrev}
                      aria-label="Попередня зміна"
                      title="Попередня (←)"
                      className="w-8 h-8 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] grid place-items-center cursor-pointer disabled:opacity-35 disabled:cursor-default"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-1.5 text-[12px] tabular-nums text-[var(--muted)]">
                      {currentIndex + 1} з {changes.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => go(1)}
                      disabled={!hasNext}
                      aria-label="Наступна зміна"
                      title="Наступна (→)"
                      className="w-8 h-8 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] grid place-items-center cursor-pointer disabled:opacity-35 disabled:cursor-default"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Закрити"
                  className="ml-1 w-8 h-8 rounded-full hover:bg-[var(--fill-1)] grid place-items-center text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 sm:px-8 pt-4 pb-8 space-y-7">
              {/* 1. Where and what, in one sentence */}
              <header className="space-y-2">
                <p className="text-[13px] text-[var(--muted)]">
                  {place.place}
                  {place.title && <span> · {place.title}</span>}
                </p>
                <h2 className="font-heading text-[22px] font-bold leading-snug tracking-[-0.015em] text-[var(--text)]">
                  {change.headline || change.explanation}
                </h2>
                {change.affectedActors && change.affectedActors.length > 0 && (
                  <p className="text-[13px] text-[var(--muted)]">
                    Стосується: <span className="text-[var(--text)]">{change.affectedActors.join(', ')}</span>
                  </p>
                )}
              </header>

              {/* 2. Each edit on its own line: was → now */}
              {edits.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-[15px] font-semibold text-[var(--text)]">Що змінилося</h3>
                  <ul className="rounded-2xl bg-[var(--fill-1)] divide-y divide-[var(--line)]">
                    {edits.map((f, i) => (
                      <li key={i} className="px-4 py-3 text-[14px] leading-relaxed">
                        {!f.oldText.trim() ? (
                          <>
                            <span className="text-[var(--muted)]">Додано </span>
                            <ins className="no-underline diff-add">{f.newText}</ins>
                          </>
                        ) : !f.newText.trim() ? (
                          <>
                            <span className="text-[var(--muted)]">Вилучено </span>
                            <del className="diff-del">{f.oldText}</del>
                          </>
                        ) : (
                          <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <del className="diff-del">{f.oldText}</del>
                            <ArrowRight className="w-3.5 h-3.5 self-center text-[var(--muted-2)]" aria-label="стало" />
                            <ins className="no-underline diff-add">{f.newText}</ins>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 3. The provision itself: edits in place, or either version */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[15px] font-semibold text-[var(--text)]">Текст норми</h3>
                  <div role="tablist" aria-label="Вигляд тексту" className="flex p-0.5 rounded-full bg-[var(--fill-1)]">
                    {(
                      [
                        ['diff', 'Зі змінами'],
                        ['old', `Було · ${oldEdDate}`],
                        ['new', `Стало · ${newEdDate}`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={view === id}
                        onClick={() => setView(id)}
                        className={`h-8 px-3 rounded-full text-[12px] font-medium tabular-nums transition-colors cursor-pointer ${
                          view === id
                            ? 'bg-[var(--card)] text-[var(--text)] shadow-[0_1px_4px_rgba(17,24,39,0.08)]'
                            : 'text-[var(--muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="macpaw-card px-5 py-4 text-[15px] leading-[1.75] text-[var(--text)]">
                  {renderText(change.oldFullText, change.newFullText, view)}
                </p>
              </section>

              {/* The act behind the change, from the edition's notes — only when there is one */}
              {notes.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-[15px] font-semibold text-[var(--text)]">Підстава зміни</h3>
                  <ul className="space-y-1.5 text-[13px] leading-relaxed text-[var(--muted)]">
                    {notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </section>
              )}
            </div>

            {onJumpToParallel && (
              <div className="px-6 sm:px-8 py-4 flex justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => onJumpToParallel(change)}
                  className="macpaw-btn-secondary h-10 px-5 text-[13px] font-semibold rounded-full whitespace-nowrap cursor-pointer"
                >
                  Показати в повному тексті
                </button>
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
