import { useMemo } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, GitMerge, Sparkles } from 'lucide-react';
import type { ActNode, ActTree, ChangeRecord, MatchPair } from '../core/types.ts';
import type { QuickImpactFilter } from './ChangesRegistryView.tsx';
import { SeverityIndicator } from './SeverityBadge.tsx';
import { computeInlineRedline } from '../utils/inlineDiff.ts';

export type DiffViewMode = 'redline' | 'parallel';

interface ParallelStructureViewProps {
  oldTree: ActTree;
  newTree: ActTree;
  oldEdDate: string;
  newEdDate: string;
  pairs: MatchPair[];
  changes: ChangeRecord[];
  viewMode: DiffViewMode;
  impactFilter: QuickImpactFilter;
  showUnchanged: boolean;
  showServiceNotes: boolean;
  showHeaderNotes: boolean;
  highlightedChangeId?: number | null;
  onSelectChange: (change: ChangeRecord) => void;
}

interface AlignmentRow {
  key: string;
  oldNode: ActNode | null;
  newNode: ActNode | null;
  pair: MatchPair | null;
  change: ChangeRecord | null;
}

function renderInlineRedlineSide(
  oldText: string,
  newText: string,
  mode: 'unified' | 'old' | 'new'
) {
  const segments = computeInlineRedline(oldText, newText);
  return segments.map((seg, idx) => {
    const sep = idx > 0 && !/^[.,;:!?)]/.test(seg.text) ? ' ' : '';
    if (seg.type === 'delete') {
      if (mode === 'new') return null;
      return (
        <span key={idx}>
          {sep}
          <del className="diff-del">{seg.text}</del>
        </span>
      );
    }
    if (seg.type === 'insert') {
      if (mode === 'old') return null;
      return (
        <span key={idx}>
          {sep}
          <ins className="no-underline diff-add">{seg.text}</ins>
        </span>
      );
    }
    return (
      <span key={idx}>
        {sep}
        {seg.text}
      </span>
    );
  });
}

export function ParallelStructureView({
  oldTree,
  newTree,
  oldEdDate,
  newEdDate,
  pairs,
  changes,
  viewMode,
  impactFilter,
  showUnchanged,
  showServiceNotes,
  showHeaderNotes,
  highlightedChangeId,
  onSelectChange,
}: ParallelStructureViewProps) {
  const allRows = useMemo<AlignmentRow[]>(() => {
    const changeByOldId = new Map<string, ChangeRecord>();
    const changeByNewId = new Map<string, ChangeRecord>();
    for (const c of changes) {
      if (c.oldNodeId) changeByOldId.set(c.oldNodeId, c);
      if (c.newNodeId) changeByNewId.set(c.newNodeId, c);
    }

    const pairByOldId = new Map<string, MatchPair>();
    const pairByNewId = new Map<string, MatchPair>();
    for (const p of pairs) {
      pairByOldId.set(p.oldNodeId, p);
      pairByNewId.set(p.newNodeId, p);
    }

    const list: AlignmentRow[] = [];
    for (const newId of newTree.orderedIds) {
      if (newId === newTree.rootId) continue;
      const newNode = newTree.nodes[newId];
      const matchedPair = pairByNewId.get(newId) ?? null;
      const oldNode = matchedPair ? oldTree.nodes[matchedPair.oldNodeId] ?? null : null;
      const change =
        (oldNode ? changeByOldId.get(oldNode.id) : null) ?? changeByNewId.get(newId) ?? null;
      list.push({
        key: matchedPair ? matchedPair.oldNodeId : `new_${newId}`,
        oldNode,
        newNode,
        pair: matchedPair,
        change,
      });
    }

    for (const oldId of oldTree.orderedIds) {
      if (oldId === oldTree.rootId || pairByOldId.has(oldId)) continue;
      const oldNode = oldTree.nodes[oldId];
      const change = changeByOldId.get(oldId) ?? null;
      list.push({ key: oldId, oldNode, newNode: null, pair: null, change });
    }

    return list;
  }, [oldTree, newTree, pairs, changes]);

  const rows = useMemo(() => {
    return allRows.filter((row) => {
      if (!showUnchanged && !row.change) return false;
      if (!row.change) return showUnchanged && impactFilter === 'all';

      switch (impactFilter) {
        case 'substantive':
          return row.change.level !== 'низька';
        case 'added':
          return row.change.structType === 'додавання';
        case 'removed':
          return row.change.structType === 'вилучення';
        case 'modified':
          return (
            row.change.structType === 'без структурних змін' &&
            row.change.oldFullText !== row.change.newFullText
          );
        case 'moved':
          return (
            row.change.structType === 'переміщення' ||
            row.change.structType === 'перенумерація'
          );
        case 'all':
        default:
          return true;
      }
    });
  }, [allRows, showUnchanged, impactFilter]);

  const passLabel = (passNo: 1 | 2 | 3 | null) => {
    if (passNo === 1) return 'Без змін';
    if (passNo === 2) return 'Оновлено';
    if (passNo === 3) return 'Перенесено';
    return 'Нова / вилучена';
  };

  return (
    <div className="space-y-3.5">
      {/* Compact Header Notes Drawer when toggled in View Settings */}
      {showHeaderNotes && (oldTree.headerNotes.length > 0 || newTree.headerNotes.length > 0) && (
        <div className="macpaw-card px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-[var(--muted)]">
          <div className="space-y-1">
            <div className="font-semibold text-[var(--text)]">
              Службова шапка — Було ({oldEdDate})
            </div>
            {oldTree.headerNotes.map((h, i) => (
              <p key={i} className="leading-relaxed">
                {h}
              </p>
            ))}
          </div>
          <div className="space-y-1">
            <div className="font-semibold text-[var(--text)]">
              Службова шапка — Стало ({newEdDate})
            </div>
            {newTree.headerNotes.map((h, i) => (
              <p key={i} className="leading-relaxed">
                {h}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* Mode 1: Unified Redline View */}
      {viewMode === 'redline' ? (
        rows.length === 0 ? (
          <div className="macpaw-card p-12 text-center space-y-2">
            <div className="w-10 h-10 rounded-2xl bg-[var(--badge-clean-bg)] text-[var(--badge-clean-text)] flex items-center justify-center mx-auto">
              <Sparkles className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[var(--text)]">
              Усе чисто — за обраним фільтром змін не знайдено
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {rows.map((row) => {
              const c = row.change;
              const isHighlighted = Boolean(highlightedChangeId && c?.id === highlightedChangeId);

              if (!c) {
                const node = row.newNode ?? row.oldNode;
                if (!node) return null;
                return (
                  <div
                    key={row.key}
                    className="macpaw-card opacity-90 px-[22px] py-[16px] text-xs text-[var(--muted)]"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-medium text-[var(--text-2)]">{node.path}</span>
                      <span className="text-[11px] font-medium text-[var(--badge-clean-text)]">
                        Без змін
                      </span>
                    </div>
                    <p className="text-[15px] leading-[1.65] text-[var(--text-2)]">{node.text}</p>
                  </div>
                );
              }

              const isAdded = c.structType === 'додавання';
              const isRemoved = c.structType === 'вилучення';
              const priorityHoverClass =
                c.level === 'висока'
                  ? 'macpaw-card-high'
                  : c.level === 'середня'
                    ? 'macpaw-card-medium'
                    : 'macpaw-card-interactive';
              const normPath =
                c.contextPath || (c.oldPath === c.newPath ? c.oldPath : `${c.oldPath} → ${c.newPath}`);
              const typeTag = c.legalEffect || c.contentTypes[0] || c.structType;

              return (
                <motion.article
                  key={row.key}
                  onClick={() => onSelectChange(c)}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className={`group macpaw-card ${priorityHoverClass} px-[22px] py-[18px] cursor-pointer ${
                    isHighlighted ? 'ring-2 ring-[var(--accent)]' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                      <SeverityIndicator level={c.level} score={c.significance} />
                      <span className="font-medium text-[var(--text)] truncate">
                        {normPath}
                      </span>
                      {typeTag && (
                        <>
                          <span className="text-[var(--muted-2)]" aria-hidden="true">·</span>
                          <span className="text-[var(--muted)] font-medium">{typeTag}</span>
                        </>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--muted)] group-hover:text-[var(--text)] transition-colors shrink-0">
                      <span>Деталі</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                    </span>
                  </div>

                  <div className="mt-3 rounded-[10px] px-3.5 py-2 bg-[var(--fill-1)] text-[13px] leading-relaxed text-[var(--text)]">
                    <span className="font-semibold text-[var(--muted)] mr-1.5">Суть:</span>
                    <span className="font-medium">{c.headline || c.explanation}</span>
                  </div>

                  <div className="mt-3 text-[15px] leading-[1.65]">
                    {isAdded ? (
                      <div className="bg-[var(--diff-add-bg)] text-[var(--diff-add-text)] px-3.5 py-2.5 rounded-xl">
                        <ins className="no-underline">{c.newFullText}</ins>
                      </div>
                    ) : isRemoved ? (
                      <div className="bg-[var(--diff-del-bg)] text-[var(--diff-del-text)] px-3.5 py-2.5 rounded-xl">
                        <del className="decoration-[var(--accent-rose)]">{c.oldFullText}</del>
                      </div>
                    ) : c.oldFullText !== c.newFullText ? (
                      <p className="text-[var(--text-2)]">
                        {renderInlineRedlineSide(c.oldFullText, c.newFullText, 'unified')}
                      </p>
                    ) : (
                      <p className="text-[var(--text-2)]">{c.newFullText || c.oldFullText}</p>
                    )}
                  </div>

                  {showServiceNotes && (c.oldServiceNotes.length > 0 || c.newServiceNotes.length > 0) && (
                    <div className="mt-3 pt-2.5 border-t border-[var(--line)] text-xs text-[var(--muted)] space-y-1">
                      {c.newServiceNotes.map((n, i) => (
                        <div key={`ns-${i}`}>Примітка ({newEdDate}): {n}</div>
                      ))}
                      {c.oldServiceNotes.map((n, i) => (
                        <div key={`os-${i}`}>Примітка ({oldEdDate}): {n}</div>
                      ))}
                    </div>
                  )}
                </motion.article>
              );
            })}
          </div>
        )
      ) : (
        /* Mode 2: Parallel Було — Стало Split Table */
        <div className="macpaw-card overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_240px_1fr] macpaw-subsurface border-b border-[var(--line)] text-xs font-semibold text-[var(--muted)]">
            <div className="px-5 py-3">Було ({oldEdDate})</div>
            <div className="px-4 py-3 border-y lg:border-y-0 lg:border-x border-[var(--line)] text-center">
              Суть зміни
            </div>
            <div className="px-5 py-3">Стало ({newEdDate})</div>
          </div>

          {rows.length === 0 ? (
            <div className="p-10 text-center text-sm text-[var(--muted)]">
              Усе чисто — за обраним фільтром змін не знайдено.
            </div>
          ) : (
            <div className="divide-y divide-[var(--line)]">
              {rows.map((row) => {
                const isHighlighted = highlightedChangeId && row.change?.id === highlightedChangeId;
                const textsModified = Boolean(
                  row.oldNode && row.newNode && row.oldNode.text !== row.newNode.text
                );

                return (
                  <div
                    key={row.key}
                    onClick={() => row.change && onSelectChange(row.change)}
                    className={`grid grid-cols-1 lg:grid-cols-[1fr_240px_1fr] transition-colors duration-150 ${
                      row.change ? 'cursor-pointer hover:bg-[var(--fill-1)]' : ''
                    } ${isHighlighted ? 'bg-[var(--accent-soft)]' : ''}`}
                  >
                    {/* Old Node */}
                    <div className="p-5">
                      {row.oldNode ? (
                        <>
                          <div className="flex items-center justify-between gap-2 mb-2 text-xs">
                            <span className="font-medium text-[var(--text)]">{row.oldNode.path}</span>
                            <span className="text-[11px] text-[var(--muted-2)]">
                              {row.oldNode.nodeType}
                            </span>
                          </div>
                          <p
                            className={`text-[15px] leading-[1.65] ${
                              !row.newNode
                                ? 'bg-[var(--diff-del-bg)] text-[var(--diff-del-text)] p-3 rounded-xl'
                                : 'text-[var(--text-2)]'
                            }`}
                          >
                            {textsModified && row.newNode
                              ? renderInlineRedlineSide(row.oldNode.text, row.newNode.text, 'old')
                              : row.oldNode.text}
                          </p>
                          {showServiceNotes && row.oldNode.serviceNotes.length > 0 && (
                            <div className="mt-2 text-xs text-[var(--muted-2)]">
                              {row.oldNode.serviceNotes.join(' ')}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-[var(--muted-2)] italic py-4">
                          — не було в попередній редакції
                        </div>
                      )}
                    </div>

                    {/* Center Explanation Connector */}
                    <div className="px-4 py-4 border-y lg:border-y-0 lg:border-x border-[var(--line)] macpaw-subsurface flex flex-col items-center justify-center text-center gap-2">
                      {row.change ? (
                        <>
                          <SeverityIndicator level={row.change.level} score={row.change.significance} />
                          {row.change.legalEffect && (
                            <span className="text-[11px] font-medium text-[var(--muted)]">
                              {row.change.legalEffect}
                            </span>
                          )}
                          <div className="text-xs font-semibold text-[var(--text)] leading-snug line-clamp-3">
                            {row.change.headline || row.change.structType}
                          </div>
                          {row.oldNode &&
                            row.newNode &&
                            row.oldNode.path !== row.newNode.path && (
                              <div className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]">
                                <span>{row.oldNode.label ?? row.oldNode.path}</span>
                                <ArrowRight className="w-3 h-3" />
                                <span>{row.newNode.label ?? row.newNode.path}</span>
                              </div>
                            )}
                          <div className="text-[11px] text-[var(--muted-2)]">
                            {passLabel(row.pair?.passNo ?? null)}
                          </div>
                        </>
                      ) : (
                        <div className="flex flex-col items-center gap-1 text-xs text-[var(--muted)]">
                          <GitMerge className="w-4 h-4 text-[var(--badge-clean-text)]" />
                          <span className="font-medium text-[var(--badge-clean-text)]">Без змін</span>
                          <span className="text-[11px] text-[var(--muted-2)]">
                            {passLabel(row.pair?.passNo ?? null)}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* New Node */}
                    <div className="p-5">
                      {row.newNode ? (
                        <>
                          <div className="flex items-center justify-between gap-2 mb-2 text-xs">
                            <span className="font-medium text-[var(--text)]">{row.newNode.path}</span>
                            <span className="text-[11px] text-[var(--muted-2)]">
                              {row.newNode.nodeType}
                            </span>
                          </div>
                          <p
                            className={`text-[15px] leading-[1.65] ${
                              !row.oldNode
                                ? 'bg-[var(--diff-add-bg)] text-[var(--diff-add-text)] p-3 rounded-xl'
                                : 'text-[var(--text)]'
                            }`}
                          >
                            {textsModified && row.oldNode
                              ? renderInlineRedlineSide(row.oldNode.text, row.newNode.text, 'new')
                              : row.newNode.text}
                          </p>
                          {showServiceNotes && row.newNode.serviceNotes.length > 0 && (
                            <div className="mt-2 text-xs text-[var(--muted-2)]">
                              {row.newNode.serviceNotes.join(' ')}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-[var(--muted-2)] italic py-4">
                          — вилучено в новій редакції
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
