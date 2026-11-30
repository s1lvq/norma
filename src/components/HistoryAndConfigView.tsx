import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { useState, useEffect } from 'react';
import { ChevronRight, RotateCcw, CheckCircle2, Save } from 'lucide-react';
import type { ComparisonSummaryRecord, DictionaryConfig, MethodParams } from '../core/types.ts';
import { formatUaDate } from '../utils/dateFormat.ts';
import { DEFAULT_DICTIONARIES, DEFAULT_METHOD_PARAMS } from '../core/morphology.ts';

interface HistoryAndConfigViewProps {
  comparisons: ComparisonSummaryRecord[];
  activeComparisonId: number | null;
  params: MethodParams;
  dictionaries: DictionaryConfig;
  onOpenComparison: (id: number) => void;
  onConfigSaved: (params: MethodParams, dictionaries: DictionaryConfig) => void;
}

export function HistoryAndConfigView({
  comparisons,
  activeComparisonId,
  params,
  dictionaries,
  onOpenComparison,
  onConfigSaved,
}: HistoryAndConfigViewProps) {
  const [draftParams, setDraftParams] = useState<MethodParams>(params);
  const [draftDict, setDraftDict] = useState<DictionaryConfig>(dictionaries);
  const [obligationText, setObligationText] = useState(dictionaries.modality.obligation.join(', '));
  const [rightText, setRightText] = useState(dictionaries.modality.right.join(', '));
  const [prohibitionText, setProhibitionText] = useState(dictionaries.modality.prohibition.join(', '));
  const [conditionsText, setConditionsText] = useState(dictionaries.conditions.join(', '));
  const [unitsText, setUnitsText] = useState(dictionaries.units.join(', '));
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setDraftParams(params);
    setDraftDict(dictionaries);
    setObligationText(dictionaries.modality.obligation.join(', '));
    setRightText(dictionaries.modality.right.join(', '));
    setProhibitionText(dictionaries.modality.prohibition.join(', '));
    setConditionsText(dictionaries.conditions.join(', '));
    setUnitsText(dictionaries.units.join(', '));
  }, [params, dictionaries]);

  const splitMarkers = (raw: string) =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(null);
    const updatedDict: DictionaryConfig = {
      modality: {
        obligation: splitMarkers(obligationText),
        right: splitMarkers(rightText),
        prohibition: splitMarkers(prohibitionText),
      },
      conditions: splitMarkers(conditionsText),
      units: splitMarkers(unitsText),
      weights: draftDict.weights,
    };

    try {
      const res = await apiFetch(API_BASE + '/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ params: draftParams, dictionaries: updatedDict }),
      });
      if (res.ok) {
        const data = await res.json();
        onConfigSaved(data.params, data.dictionaries);
        setSavedNotice('Налаштування збережено.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = async () => {
    setSaving(true);
    setSavedNotice(null);
    try {
      const res = await apiFetch(API_BASE + '/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          params: DEFAULT_METHOD_PARAMS,
          dictionaries: DEFAULT_DICTIONARIES,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        onConfigSaved(data.params, data.dictionaries);
        setSavedNotice('Стандартні параметри відновлено.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="macpaw-card overflow-hidden">
        <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">
              Історія порівнянь ({comparisons.length})
            </h2>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--muted)]">
                <th className="py-2.5 px-4">Акт і редакції</th>
                <th className="py-2.5 px-4 w-32">Високі / Усього</th>
                <th className="py-2.5 px-4 w-32">Відсіяно шуму</th>
                <th className="py-2.5 px-4 w-36">Без змін</th>
                <th className="py-2.5 px-4 w-24">Час</th>
                <th className="py-2.5 px-4 w-12"><span className="sr-only">Відкрити</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {comparisons.map((c) => {
                const isCurrent = c.id === activeComparisonId;
                return (
                  <tr
                    key={c.id}
                    onClick={() => onOpenComparison(c.id)}
                    className={`group cursor-pointer hover:bg-[var(--fill-1)] transition-colors duration-150 ${
                      isCurrent ? 'bg-[var(--accent-soft)]' : ''
                    }`}
                  >
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-[var(--text)] flex flex-wrap items-center gap-2">
                        <span className="macpaw-code-pill">{c.radaId}</span>
                        <span>{c.documentTitle}</span>
                      </div>
                      <div className="text-[11px] text-[var(--muted)] mt-1">
                        {formatUaDate(c.oldEdDate)} → {formatUaDate(c.newEdDate)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 tabular-nums">
                      <span className="font-semibold text-[var(--badge-high-text)]">
                        {c.stats.highCount}
                      </span>
                      <span className="text-[var(--muted-2)]"> / </span>
                      <span className="text-[var(--text)]">{c.stats.totalChanges}</span>
                    </td>
                    <td className="py-3.5 px-4 tabular-nums font-semibold text-[var(--badge-clean-text)]">
                      {Math.round(c.stats.reviewReductionE * 100)}%
                    </td>
                    <td className="py-3.5 px-4 tabular-nums text-[var(--text-2)]">
                      {Math.round(c.stats.alphaAnchorShare * 100)}%
                    </td>
                    <td className="py-3.5 px-4 tabular-nums text-[var(--muted)]">
                      {c.stats.analysisTimeMs} мс
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenComparison(c.id);
                        }}
                        aria-label={`Відкрити порівняння «${c.documentTitle}»`}
                        className="w-8 h-8 rounded-full grid place-items-center text-[var(--muted-2)] group-hover:text-[var(--text)] group-hover:bg-[var(--fill-2)] transition-colors cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

    </div>
  );
}
