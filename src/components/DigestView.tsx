import { useMemo } from 'react';
import { motion } from 'motion/react';
import {
  FileText,
  RefreshCw,
  ArrowRight,
  CheckCircle2,
  FolderKanban,
  ChevronRight,
} from 'lucide-react';
import type { ChangeRecord, DigestResult } from '../core/types.ts';
import { SeverityIndicator } from './SeverityBadge.tsx';

interface DigestViewProps {
  actCode: string;
  digest: DigestResult;
  changes: ChangeRecord[];
  docFilter: string;
  onSelectChange: (change: ChangeRecord) => void;
  onGoToRegister: () => void;
}

export function DigestView({
  actCode,
  digest,
  changes,
  docFilter,
  onSelectChange,
  onGoToRegister,
}: DigestViewProps) {
  const changeById = useMemo(() => {
    const map = new Map<number, ChangeRecord>();
    for (const c of changes) map.set(c.id, c);
    return map;
  }, [changes]);

  const visibleGroups =
    docFilter === 'all'
      ? digest.reviewGroups
      : digest.reviewGroups.filter((g) => String(g.documentId) === docFilter);

  if (digest.totalProvisions === 0) {
    return (
      <div className="macpaw-card p-12 text-center space-y-3">
        <div className="w-11 h-11 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center mx-auto">
          <FolderKanban className="w-5 h-5" />
        </div>
        <h3 className="text-base font-bold text-[var(--text)]">
          Для акта <span className="macpaw-code-pill mx-0.5">{actCode}</span> ще немає прив’язаних положень
        </h3>
        <p className="text-xs text-[var(--muted)] max-w-md mx-auto">
          Додайте пункти внутрішніх політик, і ми автоматично підкажемо, коли закон на них вплине.
        </p>
        <button
          type="button"
          onClick={onGoToRegister}
          className="mt-2 px-5 py-2.5 text-xs font-semibold macpaw-btn-primary rounded-full whitespace-nowrap shrink-0 cursor-pointer"
        >
          Відкрити внутрішні документи
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Section A: Provisions needing review */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-sm font-bold text-[var(--text)]">
            Пункти, які варто перевірити
          </h2>
          <span className="text-xs text-[var(--muted)] tabular-nums">
            Актуальні без змін: {digest.unaffectedCount}/{digest.totalProvisions} ({Math.round(digest.usefulnessEp * 100)}%)
          </span>
        </div>

        {visibleGroups.length === 0 ? (
          <div className="macpaw-card p-10 text-center space-y-2">
            <div className="w-10 h-10 rounded-2xl bg-[var(--badge-clean-bg)] text-[var(--badge-clean-text)] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[var(--text)]">
              Усе чисто — внутрішні документи не потребують оновлень
            </p>
            <p className="text-xs text-[var(--muted)]">
              Жодна зі змін не зачіпає прив’язані пункти цього документа.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleGroups.map((group, idx) => (
              <motion.div
                key={group.documentId}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, delay: idx * 0.04, ease: [0.22, 1, 0.36, 1] }}
                className="macpaw-card overflow-hidden"
              >
                <div className="px-5 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-[var(--accent)] shrink-0" />
                    <h3 className="text-sm font-semibold text-[var(--text)] truncate">
                      {group.documentTitle}
                    </h3>
                    <span className="text-xs text-[var(--muted)] whitespace-nowrap">
                      · {group.documentVersion} · {group.owner}
                    </span>
                  </div>
                  <span className="macpaw-code-pill whitespace-nowrap">
                    {group.items.length}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--muted)]">
                        <th className="py-2.5 px-4 w-32">Пункт</th>
                        <th className="py-2.5 px-4 w-36">Посилання</th>
                        <th className="py-2.5 px-4 w-36">Важливість</th>
                        <th className="py-2.5 px-4">Що змінилось у законі</th>
                        <th className="py-2.5 px-4 w-28 text-right">Деталі</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--line)] text-sm">
                      {group.items.map((item) => {
                        const primaryChange = item.changes[0];
                        const fullChange = primaryChange ? changeById.get(primaryChange.changeId) : undefined;
                        return (
                          <tr
                            key={item.provisionId}
                            onClick={() => fullChange && onSelectChange(fullChange)}
                            className="hover:bg-[var(--fill-1)] transition-colors duration-150 cursor-pointer"
                          >
                            <td className="py-3.5 px-4 align-top">
                              <div className="text-xs font-semibold text-[var(--text)]">
                                {item.clauseNo}
                              </div>
                              <div className="text-xs text-[var(--muted)] mt-1 line-clamp-2">
                                {item.summary}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 align-top">
                              <div className="text-xs text-[var(--text-2)]">
                                {item.refs.map((r) => r.nodePath).join(', ')}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 align-top">
                              <SeverityIndicator
                                level={item.priorityLevel}
                                score={item.priorityScore}
                              />
                            </td>
                            <td className="py-3.5 px-4 align-top">
                              {item.changes.map((c) => (
                                <div key={c.changeId} className="mb-2 last:mb-0">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                                    {c.legalEffect && (
                                      <>
                                        <span className="text-[var(--text-2)] font-medium">
                                          {c.legalEffect}
                                        </span>
                                        <span className="text-[var(--muted-2)]" aria-hidden="true">·</span>
                                      </>
                                    )}
                                    <span>
                                      {c.contentTypes.join(' + ')}
                                      {c.structType !== 'без структурних змін'
                                        ? ` · ${c.structType}`
                                        : ''}
                                    </span>
                                  </div>
                                  <div className="text-[13px] text-[var(--text-2)] mt-1 leading-relaxed">
                                    {c.headline || c.explanation}
                                  </div>
                                </div>
                              ))}
                            </td>
                            <td className="py-3.5 px-4 align-top text-right">
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] whitespace-nowrap">
                                <span>Деталі</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </section>

      {/* Section B: Renumber only */}
      <section className="macpaw-card overflow-hidden">
        <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-[var(--muted)]" />
            <h3 className="text-sm font-semibold text-[var(--text)]">
              Оновлення номерів посилань
            </h3>
          </div>
          <span className="macpaw-code-pill">
            {digest.renumberOnlyItems.length}
          </span>
        </div>

        {digest.renumberOnlyItems.length === 0 ? (
          <div className="px-5 py-4 text-xs text-[var(--muted)]">
            Усе чисто — перенумерацій посилань не виявлено.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--muted)]">
                  <th className="py-2.5 px-4">Документ і пункт</th>
                  <th className="py-2.5 px-4">Було</th>
                  <th className="py-2.5 px-4">Стало</th>
                  <th className="py-2.5 px-4 text-right">Що змінилось</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)] text-xs">
                {digest.renumberOnlyItems.map((item) => {
                  const ch = item.changes[0];
                  const fullChange = ch ? changeById.get(ch.changeId) : undefined;
                  return (
                    <tr
                      key={item.provisionId}
                      onClick={() => fullChange && onSelectChange(fullChange)}
                      className="hover:bg-[var(--fill-1)] cursor-pointer transition-colors duration-150"
                    >
                      <td className="py-3 px-4">
                        <span className="font-semibold text-[var(--text)]">
                          {item.documentTitle}
                        </span>
                        <span className="text-[var(--muted-2)] mx-1.5">·</span>
                        <span className="font-semibold text-[var(--text-2)]">
                          {item.clauseNo}
                        </span>
                        <div className="text-[var(--muted)] mt-0.5">{item.summary}</div>
                      </td>
                      <td className="py-3 px-4 text-[var(--text-2)]">
                        {ch?.oldPath ?? item.refs.map((r) => r.nodePath).join(', ')}
                      </td>
                      <td className="py-3 px-4 text-[var(--text)] font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          <ArrowRight className="w-3 h-3 text-[var(--accent)]" />
                          <span>{ch?.newPath ?? '—'}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right text-[var(--muted)]">
                        {ch?.structType}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
