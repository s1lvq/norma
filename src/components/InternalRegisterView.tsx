import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  FileUp,
  Link2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChangeRecord,
  ComparisonSummaryRecord,
  DigestAffectedChange,
  DigestProvisionItem,
  DigestResult,
  DocumentRecord,
  InternalDocumentRecord,
} from '../core/types.ts';
import {
  buildKnownActsCatalog,
  getActLabel,
  parsePolicyDocument,
  type DetectedClauseRef,
  type ParsedPolicyClause,
} from '../core/policyParser.ts';
import { computeInlineRedline } from '../utils/inlineDiff.ts';
import { formatUaDate } from '../utils/dateFormat.ts';
import { GlassSelect } from './GlassSelect.tsx';
import { PageHeader } from './PageHeader.tsx';
import { plural } from './ComparisonOverview.tsx';

export interface InternalRegisterViewProps {
  internalDocuments: InternalDocumentRecord[];
  documents?: DocumentRecord[];
  comparisons?: ComparisonSummaryRecord[];
  activeSummary?: ComparisonSummaryRecord | null;
  onRefresh: () => void;
  onSelectChange?: (change: ChangeRecord) => void;
  /** Kept for compatibility with existing callers; local check takes precedence. */
  digest?: DigestResult | null;
  comparisonLabel?: string | null;
  /** Адміністратор групи може зберігати документи у спільний реєстр команди. */
  canShareWithGroup?: boolean;
}

interface EditionOption {
  edDate: string;
  edCode: string;
  label: string;
  isCurrent: boolean;
  isScheduled: boolean;
  editionId: number | null;
}

interface ActCandidate {
  radaId: string;
  title: string;
  documentId: number | null;
}

interface ActiveClause {
  id: string;
  clauseNo: string;
  summary: string;
  sectionTitle: string | null;
  refs: DetectedClauseRef[];
}

interface ActivePolicyState {
  source: 'uploaded' | 'saved' | 'text';
  savedDocId: number | null;
  fileName: string | null;
  format: string | null;
  title: string;
  version: string;
  owner: string;
  detectedActs: Array<{ radaId: string; title: string; refCount: number }>;
  clauses: ActiveClause[];
}

interface ImpactCheckResult {
  summary: ComparisonSummaryRecord;
  digest: DigestResult;
  changes: ChangeRecord[];
}

const SAMPLE_POLICY_TEXT = `ПОЛОЖЕННЯ
про комплаєнс-контроль та захист персональних даних

Редакція 2026.1
Відповідальний підрозділ: Служба комплаєнсу

Розділ 1. Загальні положення
1.1. Це Положення розроблено відповідно до Закону України «Про запобігання корупції» та Закону України «Про захист персональних даних».
1.2. Дотримання вимог цього Положення є обов’язковим для всіх працівників компанії незалежно від посади.

Розділ 2. Запобігання конфлікту інтересів та обмеження
2.1. Особи, зазначені в Положенні, зобов’язані вживати заходів щодо недопущення конфлікту інтересів та повідомляти безпосереднього керівника не пізніше наступного робочого дня відповідно до ст. 28, ч. 1 Закону України «Про запобігання корупції».
2.2. Обмеження щодо сумісництва та суміщення з іншими видами оплачуваної діяльності застосовуються згідно з ст. 25, ч. 2 Закону України «Про запобігання корупції».
2.3. Уповноважений антикорупційної програми проводить внутрішню перевірку повідомлень про можливі порушення протягом строку, передбаченого ст. 62, ч. 2 Закону України «Про запобігання корупції».

Розділ 3. Обробка та захист персональних даних
3.1. Порядок доступу третіх осіб до персональних даних визначається згодою суб’єкта даних з урахуванням ст. 16, ч. 1 Закону України «Про захист персональних даних».
3.2. Компанія повідомляє суб’єкта персональних даних про передачу його даних третій особі у строк, встановлений ст. 16, ч. 3 Закону України «Про захист персональних даних».
3.3. Суб’єкт персональних даних має право на безоплатний доступ до відомостей про себе та оскарження рішень про відстрочення доступу відповідно до ст. 18, ч. 1 Закону України «Про захист персональних даних».`;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Не вдалося прочитати файл з диска'));
    reader.readAsDataURL(file);
  });
}

async function postJson(path: string, body: unknown) {
  const res = await apiFetch(API_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

function buildActionAdvice(change: DigestAffectedChange): string {
  if (
    change.structType === 'перенумерація' ||
    change.structType === 'переміщення' ||
    change.contentTypes.includes('Зміна посилання внаслідок перенумерації')
  ) {
    return `Оновіть номер у посиланні: тепер це ${change.newPath || change.oldPath}. Зміст норми не змінився.`;
  }
  if (change.structType === 'вилучення') {
    return 'Норму вилучено з цієї редакції закону — перевірте, чи потрібно оновити або прибрати згадку в пункті.';
  }
  const types = new Set(change.contentTypes);
  if (types.has('Число або строк')) {
    return 'Змінилися строки або числові межі — звірте конкретні терміни й цифри в тексті вашого пункту.';
  }
  if (types.has('Модальність')) {
    return 'Змінився характер вимоги (обов’язок, право або заборона) — перегляньте формулювання вашого правила.';
  }
  if (types.has('Умова або виняток')) {
    return 'Змінилися умови застосування або винятки — перевірте, чи охоплює ваш пункт нові винятки.';
  }
  if (types.has('Суб’єкт')) {
    return 'Уточнено коло суб’єктів або відповідальних осіб — звірте, кого саме стосується пункт.';
  }
  if (types.has('Посилання')) {
    return 'У статті закону змінились перехресні посилання — перевірте актуальність згаданих норм.';
  }
  return 'Зміст норми оновився — перегляньте текст пункту, щоб переконатися у відповідності новій редакції.';
}

function priorityLabelText(level: DigestProvisionItem['priorityLevel'], kind: DigestProvisionItem['kind']) {
  if (kind === 'renumber_only') {
    return { text: 'Оновити посилання', color: 'text-[var(--muted)]' };
  }
  if (level === 'висока') {
    return { text: 'Суттєва зміна', color: 'text-[var(--badge-high-text)]' };
  }
  if (level === 'середня') {
    return { text: 'Помірна зміна', color: 'text-[var(--badge-medium-text)]' };
  }
  return { text: 'Редакційна правка', color: 'text-[var(--muted)]' };
}

function refsMatchAct(refActCode: string, targetRadaId: string): boolean {
  const a = refActCode.trim().toLowerCase();
  const b = targetRadaId.trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a === 'any' || a.includes(b) || b.includes(a);
}

function InlineDiffSnippet({ oldText, newText }: { oldText: string; newText: string }) {
  const cleanOld = oldText.trim();
  const cleanNew = newText.trim();
  if (!cleanOld && !cleanNew) return null;

  // For concise fragments, render crisp word-level inline redline
  if (cleanOld && cleanNew && cleanOld.length <= 420 && cleanNew.length <= 420) {
    const segs = computeInlineRedline(cleanOld, cleanNew);
    return (
      <p className="text-[13px] leading-relaxed text-[var(--text-2)]">
        {segs.map((s, idx) => {
          if (s.type === 'delete') {
            return (
              <span key={idx} className="diff-del mx-0.5">
                {s.text}
              </span>
            );
          }
          if (s.type === 'insert') {
            return (
              <span key={idx} className="diff-add mx-0.5">
                {s.text}
              </span>
            );
          }
          return <span key={idx}>{s.text} </span>;
        })}
      </p>
    );
  }

  return (
    <div className="space-y-1 text-[13px] leading-relaxed">
      {cleanOld && (
        <p className="text-[var(--diff-del-text)] line-through decoration-[var(--accent-rose)]/70">
          {cleanOld.length > 320 ? `${cleanOld.slice(0, 320)}…` : cleanOld}
        </p>
      )}
      {cleanNew && (
        <p className="text-[var(--diff-add-text)]">
          {cleanNew.length > 320 ? `${cleanNew.slice(0, 320)}…` : cleanNew}
        </p>
      )}
    </div>
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadImpactReportHtml(policy: ActivePolicyState, impact: ImpactCheckResult) {
  const reviewItems = impact.digest.reviewGroups.flatMap((g) => g.items);
  const renumberItems = impact.digest.renumberOnlyItems;
  const rows = [...reviewItems, ...renumberItems];
  const actLabel = `${impact.summary.documentTitle} (${formatUaDate(impact.summary.oldEdDate)} → ${formatUaDate(impact.summary.newEdDate)})`;

  const html = `<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8" />
<title>Перевірка документа: ${escapeHtml(policy.title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #14151A; max-width: 920px; margin: 40px auto; padding: 0 24px; line-height: 1.55; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  .meta { color: #5E6472; font-size: 13px; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
  th, td { border-bottom: 1px solid #E5E7EB; padding: 12px 10px; text-align: left; vertical-align: top; }
  th { font-size: 12px; color: #5E6472; font-weight: 600; }
</style>
</head>
<body>
  <h1>${escapeHtml(policy.title)}</h1>
  <div class="meta">${escapeHtml(policy.version)} · ${escapeHtml(policy.owner)}<br/>Звірено з: ${escapeHtml(actLabel)}</div>
  <p><strong>Підсумок:</strong> потребують перегляду ${reviewItems.length}, технічних оновлень посилань ${renumberItems.length}, актуальні без змін ${impact.digest.unaffectedCount}.</p>
  <table>
    <thead><tr><th style="width:90px">Пункт</th><th style="width:120px">Норма закону</th><th>Положення документа</th><th>Що змінилося та що зробити</th></tr></thead>
    <tbody>
      ${
        rows.length > 0
          ? rows
              .map((it) => {
                const ch = it.changes[0];
                return `<tr>
                  <td><strong>${escapeHtml(it.clauseNo)}</strong></td>
                  <td>${escapeHtml(it.refs.map((r) => r.nodePath).join(', '))}</td>
                  <td>${escapeHtml(it.summary)}</td>
                  <td><strong>${escapeHtml(ch?.headline || ch?.explanation || '')}</strong><br/><span style="color:#5E6472">${ch ? escapeHtml(buildActionAdvice(ch)) : ''}</span></td>
                </tr>`;
              })
              .join('')
          : '<tr><td colspan="4">Змін, які зачіпають прив’язані пункти цього документа, не виявлено.</td></tr>'
      }
    </tbody>
  </table>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `norma-check-${policy.title.toLowerCase().replace(/[^a-zа-яіїєґ0-9]+/gi, '-').replace(/^-|-$/g, '') || 'policy'}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ---------- Main Page ---------- */

export function InternalRegisterView({
  internalDocuments,
  documents = [],
  comparisons = [],
  activeSummary = null,
  onRefresh,
  onSelectChange,
  canShareWithGroup = false,
}: InternalRegisterViewProps) {
  const [shareWithGroup, setShareWithGroup] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const knownDocs = useMemo(
    () => documents.map((d) => ({ radaId: d.radaId, title: d.title })),
    [documents]
  );
  const actCatalog = useMemo(() => buildKnownActsCatalog(knownDocs), [knownDocs]);

  // Policy source: either an already saved doc ID or a newly uploaded/pasted policy
  const [policy, setPolicy] = useState<ActivePolicyState | null>(null);
  const [parsingFile, setParsingFile] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [editingMeta, setEditingMeta] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Target law + editions selection
  const [targetRadaId, setTargetRadaId] = useState<string>('');
  const [editionsByAct, setEditionsByAct] = useState<Record<string, EditionOption[]>>({});
  const [loadingEditions, setLoadingEditions] = useState(false);
  const [oldEdKey, setOldEdKey] = useState<string>(''); // format: edDate or edCode:xxx
  const [newEdKey, setNewEdKey] = useState<string>('');
  const [actSearchOpen, setActSearchOpen] = useState(false);
  const [actSearchQuery, setActSearchQuery] = useState('');
  const [actSearchBusy, setActSearchBusy] = useState(false);
  const [extraActs, setExtraActs] = useState<ActCandidate[]>([]);

  // Impact result
  const [checkingImpact, setCheckingImpact] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impact, setImpact] = useState<ImpactCheckResult | null>(null);

  // Secondary collapsible sections
  const [showUnaffected, setShowUnaffected] = useState(false);
  const [showUnlinked, setShowUnlinked] = useState(false);
  const [linkingClauseId, setLinkingClauseId] = useState<string | null>(null);
  const [linkNodePath, setLinkNodePath] = useState('');

  // Auto-select first saved internal document on initial visit (if no uploaded policy active)
  useEffect(() => {
    if (policy) return;
    if (internalDocuments.length > 0) {
      const first = internalDocuments[0];
      loadSavedDocIntoState(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [internalDocuments]);

  const loadSavedDocIntoState = useCallback(
    (doc: InternalDocumentRecord) => {
      const actCounts = new Map<string, number>();
      for (const p of doc.provisions) {
        for (const r of p.refs) {
          actCounts.set(r.actCode, (actCounts.get(r.actCode) ?? 0) + 1);
        }
      }
      const detectedActs = Array.from(actCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([radaId, refCount]) => ({
          radaId,
          title: getActLabel(radaId, knownDocs),
          refCount,
        }));

      setPolicy({
        source: 'saved',
        savedDocId: doc.id,
        fileName: null,
        format: null,
        title: doc.title,
        version: doc.version,
        owner: doc.owner,
        detectedActs,
        clauses: doc.provisions.map((p) => ({
          id: String(p.id),
          clauseNo: p.clauseNo,
          summary: p.summary,
          sectionTitle: null,
          refs: p.refs.map((r) => ({ actCode: r.actCode, nodePath: r.nodePath })),
        })),
      });
      setPasteMode(false);
      setEditingMeta(false);
      setActionMsg(null);
      if (detectedActs[0]) {
        setTargetRadaId(detectedActs[0].radaId);
      } else if (activeSummary?.radaId) {
        setTargetRadaId(activeSummary.radaId);
      } else if (documents[0]?.radaId) {
        setTargetRadaId(documents[0].radaId);
      }
    },
    [activeSummary?.radaId, documents, knownDocs]
  );

  // Sync saved doc edits/deletes when internalDocuments refreshes
  useEffect(() => {
    if (policy?.source === 'saved' && policy.savedDocId) {
      const updated = internalDocuments.find((d) => d.id === policy.savedDocId);
      if (updated) {
        // Keep current targetRadaId if still valid
        const prevTarget = targetRadaId;
        const actCounts = new Map<string, number>();
        for (const p of updated.provisions) {
          for (const r of p.refs) {
            actCounts.set(r.actCode, (actCounts.get(r.actCode) ?? 0) + 1);
          }
        }
        const detectedActs = Array.from(actCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([radaId, refCount]) => ({
            radaId,
            title: getActLabel(radaId, knownDocs),
            refCount,
          }));
        setPolicy({
          source: 'saved',
          savedDocId: updated.id,
          fileName: null,
          format: null,
          title: updated.title,
          version: updated.version,
          owner: updated.owner,
          detectedActs,
          clauses: updated.provisions.map((p) => ({
            id: String(p.id),
            clauseNo: p.clauseNo,
            summary: p.summary,
            sectionTitle: null,
            refs: p.refs.map((r) => ({ actCode: r.actCode, nodePath: r.nodePath })),
          })),
        });
        if (prevTarget) setTargetRadaId(prevTarget);
      } else {
        setPolicy(internalDocuments[0] ? null : null);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [internalDocuments]);

  // All acts user can compare against (detected in policy + library + searched)
  const availableActs = useMemo<ActCandidate[]>(() => {
    const map = new Map<string, ActCandidate>();
    for (const d of documents) {
      map.set(d.radaId.toLowerCase(), { radaId: d.radaId, title: d.title, documentId: d.id });
    }
    for (const a of extraActs) {
      if (!map.has(a.radaId.toLowerCase())) map.set(a.radaId.toLowerCase(), a);
    }
    if (policy) {
      for (const a of policy.detectedActs) {
        if (!map.has(a.radaId.toLowerCase())) {
          const cat = actCatalog.find((c) => c.radaId.toLowerCase() === a.radaId.toLowerCase());
          map.set(a.radaId.toLowerCase(), {
            radaId: a.radaId,
            title: cat?.title ?? a.title,
            documentId: null,
          });
        }
      }
    }
    return Array.from(map.values());
  }, [actCatalog, documents, extraActs, policy]);

  // Ensure targetRadaId defaults cleanly
  useEffect(() => {
    if (targetRadaId) return;
    if (policy?.detectedActs[0]?.radaId) {
      setTargetRadaId(policy.detectedActs[0].radaId);
    } else if (activeSummary?.radaId) {
      setTargetRadaId(activeSummary.radaId);
    } else if (availableActs[0]?.radaId) {
      setTargetRadaId(availableActs[0].radaId);
    }
  }, [activeSummary?.radaId, availableActs, policy, targetRadaId]);

  const editionKey = (ed: EditionOption) => (ed.edDate ? ed.edDate : `code:${ed.edCode}`);

  // Load editions whenever targetRadaId changes (local DB first, plus portal discovery if needed)
  useEffect(() => {
    if (!targetRadaId) return;
    let cancelled = false;

    const pickDefaultPair = (list: EditionOption[]) => {
      if (list.length < 2) {
        setOldEdKey(list[0] ? editionKey(list[0]) : '');
        setNewEdKey('');
        return;
      }
      // Prefer a saved comparison's editions if available
      const savedCmp =
        (activeSummary && refsMatchAct(activeSummary.radaId, targetRadaId) ? activeSummary : null) ??
        comparisons.find((c) => refsMatchAct(c.radaId, targetRadaId));

      if (savedCmp) {
        const hasOld = list.some((e) => e.edDate === savedCmp.oldEdDate);
        const hasNew = list.some((e) => e.edDate === savedCmp.newEdDate);
        if (hasOld && hasNew) {
          setOldEdKey(savedCmp.oldEdDate);
          setNewEdKey(savedCmp.newEdDate);
          return;
        }
      }

      // Otherwise newest (index 0) vs previous (index 1)
      const sorted = [...list].sort((a, b) => b.edDate.localeCompare(a.edDate));
      setNewEdKey(editionKey(sorted[0]));
      setOldEdKey(editionKey(sorted[1]));
    };

    const cached = editionsByAct[targetRadaId];
    if (cached && cached.length > 0) {
      pickDefaultPair(cached);
      return;
    }

    const load = async () => {
      setLoadingEditions(true);
      setImpactError(null);
      try {
        const localDoc = documents.find((d) => refsMatchAct(d.radaId, targetRadaId));
        let merged: EditionOption[] = [];

        if (localDoc) {
          const r = await apiFetch(`${API_BASE}/api/documents/${localDoc.id}/editions`);
          if (r.ok) {
            const d = (await r.json()) as {
              editions: Array<{ id: number; edDate: string }>;
            };
            merged = (d.editions ?? [])
              .map((e) => ({
                edDate: e.edDate,
                edCode: `ed${e.edDate.replace(/-/g, '')}`,
                label: formatUaDate(e.edDate),
                isCurrent: false,
                isScheduled: false,
                editionId: e.id,
              }))
              .sort((a, b) => b.edDate.localeCompare(a.edDate));
          }
        }

        if (!cancelled && merged.length >= 2) {
          setEditionsByAct((prev) => ({ ...prev, [targetRadaId]: merged }));
          pickDefaultPair(merged);
        }

        // Also enrich from data.rada.gov.ua in background (or primary if < 2 local editions)
        const { ok, data } = await postJson('/api/documents/discover-editions', { query: targetRadaId });
        if (!cancelled && ok && !data.needsSelection && Array.isArray(data.editions)) {
          const remoteList: EditionOption[] = data.editions.map(
            (e: {
              edDate: string;
              edCode: string;
              label: string;
              isCurrent: boolean;
              isScheduled: boolean;
              editionId: number | null;
            }) => ({
              edDate: e.edDate,
              edCode: e.edCode,
              label: e.isCurrent
                ? `${formatUaDate(e.edDate)} · Чинна`
                : e.isScheduled
                  ? `${formatUaDate(e.edDate)} · Запланована`
                  : formatUaDate(e.edDate),
              isCurrent: e.isCurrent,
              isScheduled: e.isScheduled,
              editionId: e.editionId,
            })
          );
          if (remoteList.length > 0) {
            setEditionsByAct((prev) => ({ ...prev, [targetRadaId]: remoteList }));
            if (merged.length < 2) {
              pickDefaultPair(remoteList);
            }
          }
        } else if (!cancelled && merged.length === 0) {
          setImpactError(data.error || 'Не вдалося завантажити список редакцій цього акта');
        }
      } catch {
        if (!cancelled) setImpactError('Помилка отримання редакцій закону');
      } finally {
        if (!cancelled) setLoadingEditions(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetRadaId]);

  const currentEditions = useMemo(
    () => editionsByAct[targetRadaId] ?? [],
    [editionsByAct, targetRadaId]
  );

  // Run impact check automatically whenever policy, targetRadaId, oldEdKey, newEdKey are ready
  useEffect(() => {
    if (!policy || !targetRadaId || !oldEdKey || !newEdKey || oldEdKey === newEdKey) {
      setImpact(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      setCheckingImpact(true);
      setImpactError(null);

      try {
        const parseRef = (key: string) => {
          if (key.startsWith('code:')) return { edCode: key.slice(5) };
          const matchEd = currentEditions.find((e) => e.edDate === key);
          return matchEd?.editionId
            ? { editionId: matchEd.editionId, edDate: key }
            : { edDate: key };
        };

        const matchingSavedComparison = comparisons.find(
          (c) =>
            refsMatchAct(c.radaId, targetRadaId) &&
            c.oldEdDate === oldEdKey &&
            c.newEdDate === newEdKey
        );

        const body: Record<string, unknown> = {
          ...(matchingSavedComparison
            ? { comparisonId: matchingSavedComparison.id }
            : {
                radaId: targetRadaId,
                oldRef: parseRef(oldEdKey),
                newRef: parseRef(newEdKey),
              }),
          documentTitle: policy.title,
          documentVersion: policy.version,
          documentOwner: policy.owner,
          provisions: policy.clauses.map((c) => ({
            clauseNo: c.clauseNo,
            summary: c.summary,
            refs: c.refs,
          })),
        };

        const { ok, data } = await postJson('/api/internal-documents/check-impact', body);
        if (cancelled) return;
        if (!ok) {
          setImpactError(data.error || 'Не вдалося перевірити зміни');
          setImpact(null);
          return;
        }
        setImpact(data as ImpactCheckResult);
      } catch {
        if (!cancelled) {
          setImpactError('Помилка перевірки змін для обраних редакцій');
          setImpact(null);
        }
      } finally {
        if (!cancelled) setCheckingImpact(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [comparisons, currentEditions, newEdKey, oldEdKey, policy, targetRadaId]);

  const handleFileUpload = async (file: File) => {
    setParsingFile(true);
    setActionMsg(null);
    setImpactError(null);
    try {
      const fileBase64 = await fileToBase64(file);
      const { ok, data } = await postJson('/api/internal-documents/parse-file', {
        fileName: file.name,
        fileBase64,
      });
      if (!ok) throw new Error(data.error || 'Не вдалося прочитати файл');

      const parsed = data.parsed as {
        title: string;
        version: string;
        owner: string;
        primaryActCode: string;
        detectedActs: Array<{ radaId: string; title: string; refCount: number }>;
        clauses: ParsedPolicyClause[];
      };

      setPolicy({
        source: 'uploaded',
        savedDocId: null,
        fileName: data.fileName,
        format: String(data.format || '').toUpperCase(),
        title: parsed.title,
        version: parsed.version,
        owner: parsed.owner,
        detectedActs: parsed.detectedActs,
        clauses: parsed.clauses.map((c) => ({
          id: c.id,
          clauseNo: c.clauseNo,
          summary: c.summary,
          sectionTitle: c.sectionTitle,
          refs: c.refs,
        })),
      });
      setPasteMode(false);
      setEditingMeta(false);
      setShowUnaffected(false);
      setShowUnlinked(false);

      if (parsed.detectedActs[0]?.radaId) {
        setTargetRadaId(parsed.detectedActs[0].radaId);
      } else if (parsed.primaryActCode) {
        setTargetRadaId(parsed.primaryActCode);
      }
    } catch (err) {
      setActionMsg({ ok: false, text: (err as Error).message || 'Помилка обробки файлу' });
    } finally {
      setParsingFile(false);
    }
  };

  const handleApplyPastedText = () => {
    if (!pasteText.trim()) return;
    const parsed = parsePolicyDocument(pasteText, { knownDocs });
    setPolicy({
      source: 'text',
      savedDocId: null,
      fileName: null,
      format: null,
      title: parsed.title,
      version: parsed.version,
      owner: parsed.owner,
      detectedActs: parsed.detectedActs,
      clauses: parsed.clauses.map((c) => ({
        id: c.id,
        clauseNo: c.clauseNo,
        summary: c.summary,
        sectionTitle: c.sectionTitle,
        refs: c.refs,
      })),
    });
    setPasteMode(false);
    setEditingMeta(false);
    if (parsed.detectedActs[0]?.radaId) {
      setTargetRadaId(parsed.detectedActs[0].radaId);
    }
  };

  const matchingSavedDoc = useMemo(() => {
    if (!policy) return null;
    if (policy.savedDocId) {
      return internalDocuments.find((d) => d.id === policy.savedDocId) ?? null;
    }
    const norm = policy.title.trim().toLowerCase();
    return internalDocuments.find((d) => d.title.trim().toLowerCase() === norm) ?? null;
  }, [internalDocuments, policy]);

  const handleSavePolicy = async () => {
    if (!policy) return;
    const trackedClauses = policy.clauses.filter((c) => c.refs.length > 0);
    if (trackedClauses.length === 0) {
      setActionMsg({ ok: false, text: 'Прив’яжіть хоча б один пункт до статті закону перед збереженням.' });
      return;
    }
    setSavingPolicy(true);
    setActionMsg(null);
    try {
      const { ok, data } = await postJson('/api/internal-documents/batch', {
        documentId: matchingSavedDoc?.id,
        scope: shareWithGroup ? 'group' : 'personal',
        title: policy.title.trim() || 'Внутрішній документ',
        version: policy.version.trim() || `ред. ${new Date().getFullYear()}`,
        owner: policy.owner.trim() || 'Юридичний відділ',
        replaceProvisions: Boolean(matchingSavedDoc),
        provisions: trackedClauses.map((c) => ({
          clauseNo: c.clauseNo,
          summary: c.summary,
          refs: c.refs,
        })),
      });
      if (!ok) throw new Error(data.error || 'Не вдалося зберегти документ');
      setActionMsg({
        ok: true,
        text: matchingSavedDoc
          ? `Оновлено «${policy.title}» (${data.savedCount} п.).`
          : `Збережено «${policy.title}» (${data.savedCount} п.).`,
      });
      if (data.document) {
        loadSavedDocIntoState(data.document as InternalDocumentRecord);
      }
      onRefresh();
    } catch (err) {
      setActionMsg({ ok: false, text: (err as Error).message });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleDeleteSavedDoc = async () => {
    if (!policy?.savedDocId) return;
    const res = await apiFetch(`${API_BASE}/api/internal-documents/${policy.savedDocId}`, { method: 'DELETE' });
    if (res.ok) {
      setPolicy(null);
      setImpact(null);
      setActionMsg({ ok: true, text: 'Документ видалено.' });
      onRefresh();
    }
  };

  const handleSearchAct = async () => {
    const q = actSearchQuery.trim();
    if (!q) return;
    setActSearchBusy(true);
    setImpactError(null);
    try {
      const { ok, data } = await postJson('/api/documents/discover-editions', { query: q });
      if (!ok) {
        setImpactError(data.error || 'Акт не знайдено');
        return;
      }
      if (data.needsSelection && Array.isArray(data.matches) && data.matches.length > 0) {
        // Pick top match and discover its editions
        const first = data.matches[0] as { radaId: string; title: string };
        setExtraActs((prev) => [...prev, { radaId: first.radaId, title: first.title, documentId: null }]);
        setTargetRadaId(first.radaId);
        setActSearchOpen(false);
        setActSearchQuery('');
        return;
      }
      if (data.radaId) {
        const list: EditionOption[] = (data.editions ?? []).map(
          (e: {
            edDate: string;
            edCode: string;
            isCurrent: boolean;
            isScheduled: boolean;
            editionId: number | null;
          }) => ({
            edDate: e.edDate,
            edCode: e.edCode,
            label: e.isCurrent
              ? `${formatUaDate(e.edDate)} · Чинна`
              : e.isScheduled
                ? `${formatUaDate(e.edDate)} · Запланована`
                : formatUaDate(e.edDate),
            isCurrent: e.isCurrent,
            isScheduled: e.isScheduled,
            editionId: e.editionId,
          })
        );
        setExtraActs((prev) => [
          ...prev,
          { radaId: data.radaId, title: data.title || data.radaId, documentId: data.documentId ?? null },
        ]);
        if (list.length > 0) {
          setEditionsByAct((prev) => ({ ...prev, [data.radaId]: list }));
        }
        setTargetRadaId(data.radaId);
        setActSearchOpen(false);
        setActSearchQuery('');
      }
    } catch {
      setImpactError('Не вдалося знайти акт на rada.gov.ua');
    } finally {
      setActSearchBusy(false);
    }
  };

  const handleLinkClause = (clauseId: string) => {
    const cleanPath = linkNodePath.trim();
    if (!cleanPath || !targetRadaId || !policy) return;
    setPolicy({
      ...policy,
      clauses: policy.clauses.map((c) => {
        if (c.id !== clauseId) return c;
        const nextRefs = [...c.refs, { actCode: targetRadaId, nodePath: cleanPath }];
        return { ...c, refs: nextRefs };
      }),
    });
    setLinkingClauseId(null);
    setLinkNodePath('');
  };

  // Derive clause buckets for current policy + selected target law + impact
  const clauseAnalysis = useMemo(() => {
    if (!policy) {
      return {
        affected: [] as Array<{ item: DigestProvisionItem; clauseIndex: number }>,
        unaffected: [] as ActiveClause[],
        unlinked: [] as ActiveClause[],
        otherActs: [] as Array<{ radaId: string; title: string; count: number }>,
        linkedToTargetCount: 0,
      };
    }

    const linkedToTarget: Array<{ clause: ActiveClause; idx: number }> = [];
    const unlinked: ActiveClause[] = [];
    const otherActsCount = new Map<string, number>();

    policy.clauses.forEach((c, idx) => {
      const matchesTarget = targetRadaId ? c.refs.some((r) => refsMatchAct(r.actCode, targetRadaId)) : false;
      if (matchesTarget) {
        linkedToTarget.push({ clause: c, idx });
      } else if (c.refs.length === 0) {
        unlinked.push(c);
      } else {
        for (const r of c.refs) {
          otherActsCount.set(r.actCode, (otherActsCount.get(r.actCode) ?? 0) + 1);
        }
      }
    });

    const affectedMap = new Map<number, DigestProvisionItem>();
    if (impact?.digest) {
      for (const grp of impact.digest.reviewGroups) {
        for (const it of grp.items) affectedMap.set(it.provisionId, it);
      }
      for (const it of impact.digest.renumberOnlyItems) {
        affectedMap.set(it.provisionId, it);
      }
    }

    const affected: Array<{ item: DigestProvisionItem; clauseIndex: number }> = [];
    const unaffected: ActiveClause[] = [];

    for (const { clause, idx } of linkedToTarget) {
      // Backend assigns provisionId = idx + 1 for synthetic provisions, or real DB id for saved ones.
      // Check both idx + 1 and Number(clause.id).
      const hit = affectedMap.get(idx + 1) ?? affectedMap.get(Number(clause.id));
      if (hit) {
        affected.push({ item: hit, clauseIndex: idx });
      } else {
        unaffected.push(clause);
      }
    }

    // Sort high-priority reviews before renumberings
    affected.sort((a, b) => {
      if (a.item.kind !== b.item.kind) return a.item.kind === 'review' ? -1 : 1;
      return b.item.priorityScore - a.item.priorityScore;
    });

    const otherActs = Array.from(otherActsCount.entries()).map(([radaId, count]) => ({
      radaId,
      title: getActLabel(radaId, knownDocs),
      count,
    }));

    return {
      affected,
      unaffected,
      unlinked,
      otherActs,
      linkedToTargetCount: linkedToTarget.length,
    };
  }, [impact, knownDocs, policy, targetRadaId]);

  const changeById = useMemo(() => {
    const m = new Map<number, ChangeRecord>();
    for (const c of impact?.changes ?? []) m.set(c.id, c);
    return m;
  }, [impact]);

  const docSelectOptions = useMemo(
    () => [
      { value: '__upload__', label: '+ Завантажити новий файл…' },
      ...internalDocuments.map((d) => ({
        value: String(d.id),
        label: d.title,
        subLabel: [
          `${d.provisions.length} п.`,
          d.scope === 'group' ? 'спільний' : 'особистий',
          d.createdByName && d.scope === 'group' ? `додав(ла) ${d.createdByName}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    ],
    [internalDocuments]
  );

  const actSelectOptions = useMemo(
    () => [
      ...availableActs.map((a) => ({
        value: a.radaId,
        label: a.title.replace(/^Закон України\s*/i, ''),
        subLabel: a.radaId,
      })),
      { value: '__search__', label: 'Знайти інший закон на rada.gov.ua…' },
    ],
    [availableActs]
  );

  const editionOptions = useMemo(
    () =>
      currentEditions.map((e) => ({
        value: editionKey(e),
        label: e.label,
      })),
    [currentEditions]
  );

  const activeDocValue = policy?.source === 'saved' && policy.savedDocId ? String(policy.savedDocId) : '__upload__';
  const reviewCount = clauseAnalysis.affected.filter((a) => a.item.kind === 'review').length;
  const renumberCount = clauseAnalysis.affected.filter((a) => a.item.kind === 'renumber_only').length;

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.pdf,.html,.htm,.rtf,.txt,.md"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleFileUpload(f);
        }}
      />

      <PageHeader title="Внутрішні документи" />

      {/* Unified Setup Bar: Left = Policy Document, Right = Law & Editions */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void handleFileUpload(f);
        }}
        className={`macpaw-card overflow-visible transition-colors ${
          dragActive ? 'ring-2 ring-[var(--accent)]' : ''
        }`}
      >
        <div className="grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)]">
          {/* Left: Document Selection / Upload */}
          <div className="p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[var(--muted)]">
                Документ компанії
              </span>
              {canShareWithGroup && (
                <div role="group" aria-label="Куди зберігати нові документи" className="inline-flex rounded-full bg-[var(--fill-1)] p-0.5 text-[12px] font-semibold">
                  {[
                    { value: false, label: 'Мій реєстр' },
                    { value: true, label: 'Спільний реєстр' },
                  ].map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      aria-pressed={shareWithGroup === option.value}
                      onClick={() => setShareWithGroup(option.value)}
                      className={`px-3 py-1 rounded-full cursor-pointer transition-colors ${
                        shareWithGroup === option.value ? 'bg-[var(--card)] text-[var(--text)] shadow-sm' : 'text-[var(--muted)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
              {policy?.source === 'saved' && policy.savedDocId && (
                <button
                  type="button"
                  onClick={() => void handleDeleteSavedDoc()}
                  aria-label="Видалити документ"
                  className="text-[var(--muted)] hover:text-[var(--badge-high-text)] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {parsingFile ? (
              <div className="py-6 flex items-center gap-3 text-[13px] text-[var(--muted)]">
                <div className="w-5 h-5 rounded-full border-2 border-[var(--line)] border-t-[var(--accent)] animate-spin shrink-0" />
                <span>Читаємо файл та знаходимо посилання на закони…</span>
              </div>
            ) : pasteMode ? (
              <div className="space-y-2.5">
                <textarea
                  rows={5}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Вставте текст політики чи положення…"
                  className="w-full text-[13px] macpaw-input p-3.5 leading-relaxed rounded-2xl"
                />
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setPasteText(SAMPLE_POLICY_TEXT)}
                    className="text-[12px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                  >
                    Вставити зразок
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPasteMode(false)}
                      className="h-8 px-3 text-[12px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                    >
                      Скасувати
                    </button>
                    <button
                      type="button"
                      disabled={!pasteText.trim()}
                      onClick={handleApplyPastedText}
                      className="macpaw-btn-primary h-8 px-3.5 text-[12px] font-semibold rounded-full cursor-pointer disabled:opacity-40"
                    >
                      Перевірити
                    </button>
                  </div>
                </div>
              </div>
            ) : !policy ? (
              <div className="space-y-3 py-1">
                {internalDocuments.length > 0 && (
                  <GlassSelect
                    ariaLabel="Обрати збережений документ"
                    value="__upload__"
                    onChange={(v) => {
                      if (v === '__upload__') {
                        fileInputRef.current?.click();
                      } else {
                        const found = internalDocuments.find((d) => String(d.id) === v);
                        if (found) loadSavedDocIntoState(found);
                      }
                    }}
                    options={docSelectOptions}
                    className="w-full text-[13px]"
                  />
                )}

                <div className="rounded-2xl border border-dashed border-[var(--border-hover)] px-4 py-5 text-center space-y-2.5">
                  <FileUp className="w-5 h-5 text-[var(--muted)] mx-auto" />
                  <p className="text-[13px] text-[var(--text)]">
                    Перетягніть файл <span className="text-[var(--muted)]">(.docx, .pdf, .html, .rtf, .txt)</span>
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3 text-[12px]">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="font-semibold text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
                    >
                      Обрати файл
                    </button>
                    <span className="text-[var(--muted-2)]">·</span>
                    <button
                      type="button"
                      onClick={() => setPasteMode(true)}
                      className="text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                    >
                      Вставити текст
                    </button>
                    <span className="text-[var(--muted-2)]">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        const f = new File([SAMPLE_POLICY_TEXT], 'Положення_про_комплаєнс_2026.txt', {
                          type: 'text/plain;charset=utf-8',
                        });
                        void handleFileUpload(f);
                      }}
                      className="text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                    >
                      Зразок
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <GlassSelect
                  ariaLabel="Документ"
                  value={policy.source === 'saved' ? activeDocValue : '__current_upload__'}
                  onChange={(v) => {
                    if (v === '__upload__') {
                      fileInputRef.current?.click();
                    } else if (v !== '__current_upload__') {
                      const found = internalDocuments.find((d) => String(d.id) === v);
                      if (found) loadSavedDocIntoState(found);
                    }
                  }}
                  options={
                    policy.source === 'saved'
                      ? docSelectOptions
                      : [
                          { value: '__current_upload__', label: policy.fileName || policy.title },
                          ...docSelectOptions,
                        ]
                  }
                  className="w-full text-[13px]"
                />

                {editingMeta ? (
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto]">
                    <input
                      value={policy.title}
                      onChange={(e) => setPolicy({ ...policy, title: e.target.value })}
                      placeholder="Назва документа"
                      className="h-9 px-3 text-[13px] macpaw-input"
                    />
                    <input
                      value={policy.version}
                      onChange={(e) => setPolicy({ ...policy, version: e.target.value })}
                      placeholder="Версія"
                      className="h-9 px-3 text-[13px] macpaw-input"
                    />
                    <input
                      value={policy.owner}
                      onChange={(e) => setPolicy({ ...policy, owner: e.target.value })}
                      placeholder="Відповідальний"
                      className="h-9 px-3 text-[13px] macpaw-input"
                    />
                    <button
                      type="button"
                      onClick={() => setEditingMeta(false)}
                      className="h-9 px-3 text-[12px] font-medium text-[var(--accent)] cursor-pointer"
                    >
                      Готово
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[var(--muted)] shrink-0" />
                        <p className="text-[14px] font-semibold text-[var(--text)] truncate">{policy.title}</p>
                      </div>
                      <p className="mt-0.5 pl-6 text-[12.5px] text-[var(--muted)] tabular-nums">
                        {policy.version} · {policy.owner} · {policy.clauses.length}{' '}
                        {plural(policy.clauses.length, ['пункт', 'пункти', 'пунктів'])}
                        {policy.format ? ` · ${policy.format}` : ''}
                      </p>
                    </div>
                    {policy.source !== 'saved' && (
                      <button
                        type="button"
                        onClick={() => setEditingMeta(true)}
                        title="Змінити назву або версію"
                        className="w-7 h-7 rounded-full grid place-items-center text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-1)] shrink-0 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {policy.source === 'uploaded' && (
                  <div className="flex flex-wrap items-center gap-3 pl-6 text-[12px]">
                    <button
                      type="button"
                      disabled={savingPolicy}
                      onClick={() => void handleSavePolicy()}
                      className="font-semibold text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer disabled:opacity-40"
                    >
                      {savingPolicy
                        ? 'Зберігаємо…'
                        : matchingSavedDoc
                          ? 'Оновити в моїх документах'
                          : shareWithGroup && canShareWithGroup
                            ? 'Зберегти у спільний реєстр'
                            : 'Зберегти в мої документи'}
                    </button>
                    <span className="text-[var(--muted-2)]">·</span>
                    <button
                      type="button"
                      onClick={() => setPasteMode(true)}
                      className="text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                    >
                      Вставити текст
                    </button>
                  </div>
                )}
              </div>
            )}

            {actionMsg && (
              <p className={`text-[12.5px] ${actionMsg.ok ? 'text-[var(--text-2)]' : 'text-[var(--badge-high-text)]'}`}>
                {actionMsg.text}
              </p>
            )}
          </div>

          {/* Right: Law & Editions Selection */}
          <div className="p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[var(--muted)]">
                З якою редакцією закону порівняти
              </span>
              {loadingEditions && (
                <span className="text-[12px] text-[var(--muted)]">Завантажуємо редакції…</span>
              )}
            </div>

            {actSearchOpen ? (
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[var(--muted-2)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={actSearchQuery}
                    onChange={(e) => setActSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchAct();
                      }
                    }}
                    placeholder="Назва або № закону, напр. 322-08 або КЗпП"
                    className="w-full h-10 pl-9 pr-3 text-[13px] macpaw-input"
                  />
                </div>
                <button
                  type="button"
                  disabled={actSearchBusy || !actSearchQuery.trim()}
                  onClick={() => void handleSearchAct()}
                  className="macpaw-btn-primary h-10 px-4 text-[12.5px] font-semibold rounded-full cursor-pointer disabled:opacity-40"
                >
                  {actSearchBusy ? 'Пошук…' : 'Знайти'}
                </button>
                <button
                  type="button"
                  onClick={() => setActSearchOpen(false)}
                  aria-label="Закрити пошук закону"
                  className="w-9 h-9 rounded-full grid place-items-center text-[var(--muted)] hover:bg-[var(--fill-1)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <GlassSelect
                ariaLabel="Закон"
                value={targetRadaId}
                onChange={(val) => {
                  if (val === '__search__') {
                    setActSearchOpen(true);
                  } else {
                    setTargetRadaId(val);
                  }
                }}
                options={actSelectOptions}
                placeholder="Оберіть закон"
                className="w-full text-[13px]"
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <span className="block mb-1 text-[11.5px] text-[var(--muted)]">Базова редакція (було)</span>
                <GlassSelect
                  ariaLabel="Стара редакція"
                  value={oldEdKey}
                  onChange={setOldEdKey}
                  options={editionOptions}
                  placeholder="Оберіть дату"
                  mono
                  disabled={editionOptions.length === 0}
                  className="w-full text-[13px]"
                />
              </div>

              <div>
                <span className="block mb-1 text-[11.5px] text-[var(--muted)]">Нова редакція (стало)</span>
                <GlassSelect
                  ariaLabel="Нова редакція"
                  value={newEdKey}
                  onChange={setNewEdKey}
                  options={editionOptions}
                  placeholder="Оберіть дату"
                  mono
                  disabled={editionOptions.length === 0}
                  className="w-full text-[13px]"
                />
              </div>
            </div>

            {oldEdKey && newEdKey && oldEdKey === newEdKey && (
              <p className="text-[12px] text-[var(--badge-medium-text)]">
                Оберіть дві різні дати редакцій, щоб побачити відмінності.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Main Results Area */}
      {policy && (
        <section className="space-y-4">
          {/* Plain-language Summary Line */}
          <div className="px-1 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              {checkingImpact ? (
                <p className="text-[14px] text-[var(--muted)] flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Перевіряємо пункти документа…</span>
                </p>
              ) : impactError ? (
                <p className="text-[14px] text-[var(--badge-high-text)]">{impactError}</p>
              ) : impact ? (
                <p className="text-[14.5px] text-[var(--text)] tabular-nums">
                  {clauseAnalysis.linkedToTargetCount === 0 ? (
                    <span className="text-[var(--muted)]">
                      У документі не знайдено пунктів із посиланням на обраний закон.
                    </span>
                  ) : reviewCount > 0 || renumberCount > 0 ? (
                    <>
                      {reviewCount > 0 && (
                        <span className="font-semibold text-[var(--badge-high-text)]">
                          Потрібно перевірити {reviewCount} {plural(reviewCount, ['пункт', 'пункти', 'пунктів'])}
                        </span>
                      )}
                      {reviewCount > 0 && renumberCount > 0 && <span className="text-[var(--muted-2)]"> · </span>}
                      {renumberCount > 0 && (
                        <span className="font-medium text-[var(--text)]">
                          оновити посилання в {renumberCount} {plural(renumberCount, ['пункті', 'пунктах', 'пунктах'])}
                        </span>
                      )}
                      {clauseAnalysis.unaffected.length > 0 && (
                        <span className="text-[var(--muted)]">
                          {' '}· ще {clauseAnalysis.unaffected.length} залишаються актуальними
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-[var(--text)]">
                        Усі {clauseAnalysis.unaffected.length}{' '}
                        {plural(clauseAnalysis.unaffected.length, ['пункт актуальний', 'пункти актуальні', 'пунктів актуальні'])}
                      </span>
                      <span className="text-[var(--muted)]"> — змін за обраними редакціями немає</span>
                    </>
                  )}
                </p>
              ) : null}

              {clauseAnalysis.otherActs.length > 0 && (
                <p className="text-[12.5px] text-[var(--muted)]">
                  Також у документі згадано:{' '}
                  {clauseAnalysis.otherActs.map((oa, i) => (
                    <span key={oa.radaId}>
                      {i > 0 && ', '}
                      <button
                        type="button"
                        onClick={() => setTargetRadaId(oa.radaId)}
                        className="text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
                      >
                        {oa.title} ({oa.count} п.)
                      </button>
                    </span>
                  ))}
                </p>
              )}
            </div>

            {impact && clauseAnalysis.linkedToTargetCount > 0 && (
              <button
                type="button"
                onClick={() => downloadImpactReportHtml(policy, impact)}
                className="macpaw-btn-secondary inline-flex items-center gap-1.5 h-8 px-3.5 text-[12px] font-medium rounded-full cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Завантажити звіт</span>
              </button>
            )}
          </div>

          {/* Skeleton during calculation */}
          {checkingImpact && (
            <div className="macpaw-card p-6 space-y-4" aria-busy="true">
              <div className="h-5 w-64 rounded-lg bg-[var(--fill-2)] animate-pulse" />
              <div className="h-16 w-full rounded-xl bg-[var(--fill-1)] animate-pulse" />
              <div className="h-16 w-full rounded-xl bg-[var(--fill-1)] animate-pulse" />
            </div>
          )}

          {/* Affected Clauses */}
          {!checkingImpact && impact && clauseAnalysis.affected.length > 0 && (
            <div className="macpaw-card overflow-hidden divide-y divide-[var(--line)]">
              {clauseAnalysis.affected.map(({ item }) => {
                const primaryChange = item.changes[0];
                const fullChange = primaryChange ? changeById.get(primaryChange.changeId) : undefined;
                const priority = priorityLabelText(item.priorityLevel, item.kind);
                const fragment = primaryChange?.fragments.find(
                  (f) => f.oldText.trim() !== f.newText.trim()
                );

                return (
                  <article key={`${item.provisionId}-${item.clauseNo}`} className="p-5 sm:p-6 space-y-3">
                    {/* Top Line */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span className="text-[14px] font-bold text-[var(--text)] tabular-nums">
                          {item.clauseNo}
                        </span>
                        <span className="text-[13px] text-[var(--muted)] tabular-nums">
                          {item.refs
                            .filter((r) => refsMatchAct(r.actCode, targetRadaId))
                            .map((r) => r.nodePath)
                            .join(', ')}
                        </span>
                        <span className="text-[var(--muted-2)]">·</span>
                        <span className={`text-[12.5px] font-semibold ${priority.color}`}>
                          {priority.text}
                        </span>
                      </div>

                      {fullChange && onSelectChange && (
                        <button
                          type="button"
                          onClick={() => onSelectChange(fullChange)}
                          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
                        >
                          <span>Детальніше про норму</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Policy clause vs Law change */}
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1">
                        <span className="text-[11.5px] font-medium text-[var(--muted)]">
                          У вашому документі
                        </span>
                        <p className="text-[13.5px] leading-relaxed text-[var(--text)]">
                          {item.summary}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-[11.5px] font-medium text-[var(--muted)]">
                          Що змінилося в законі
                        </span>
                        {primaryChange && (
                          <>
                            <p className="text-[13.5px] font-medium leading-snug text-[var(--text)]">
                              {primaryChange.headline || primaryChange.explanation}
                            </p>
                            {fragment && (
                              <InlineDiffSnippet
                                oldText={fragment.oldText}
                                newText={fragment.newText}
                              />
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Plain recommendation */}
                    {primaryChange && (
                      <p className="text-[13px] text-[var(--muted)] pt-0.5">
                        <span className="font-medium text-[var(--text-2)]">Що варто зробити: </span>
                        {buildActionAdvice(primaryChange)}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* Clean state when linked clauses exist and nothing changed */}
          {!checkingImpact &&
            impact &&
            clauseAnalysis.linkedToTargetCount > 0 &&
            clauseAnalysis.affected.length === 0 && (
              <div className="macpaw-card px-6 py-8 text-center space-y-1.5">
                <Check className="w-5 h-5 text-[var(--accent)] mx-auto" />
                <p className="text-[14px] font-semibold text-[var(--text)]">
                  Зміни між обраними редакціями не зачіпають пункти цього документа
                </p>
                <p className="text-[13px] text-[var(--muted)]">
                  Усі {clauseAnalysis.unaffected.length}{' '}
                  {plural(clauseAnalysis.unaffected.length, ['прив’язаний пункт', 'прив’язані пункти', 'прив’язаних пунктів'])}{' '}
                  залишаються чинними без коригувань.
                </p>
              </div>
            )}

          {/* Collapsible Unaffected Clauses */}
          {!checkingImpact && clauseAnalysis.unaffected.length > 0 && (
            <div className="macpaw-card overflow-hidden">
              <button
                type="button"
                onClick={() => setShowUnaffected((v) => !v)}
                className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-[var(--fill-1)] transition-colors cursor-pointer"
              >
                <span className="text-[13px] font-medium text-[var(--text)] tabular-nums">
                  Актуальні без змін ({clauseAnalysis.unaffected.length})
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--muted)] transition-transform ${
                    showUnaffected ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {showUnaffected && (
                <ul className="border-t border-[var(--line)] divide-y divide-[var(--line)]">
                  {clauseAnalysis.unaffected.map((c) => (
                    <li key={c.id} className="px-5 py-3 flex items-baseline gap-4 text-[13px]">
                      <span className="w-16 shrink-0 font-semibold text-[var(--text)] tabular-nums">
                        {c.clauseNo}
                      </span>
                      <span className="flex-1 min-w-0 text-[var(--text-2)]">{c.summary}</span>
                      <span className="text-[12px] text-[var(--muted)] shrink-0 tabular-nums">
                        {c.refs
                          .filter((r) => refsMatchAct(r.actCode, targetRadaId))
                          .map((r) => r.nodePath)
                          .join(', ')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Collapsible Unlinked Clauses (clauses in uploaded doc without explicit article refs) */}
          {!checkingImpact && clauseAnalysis.unlinked.length > 0 && (
            <div className="macpaw-card overflow-hidden">
              <button
                type="button"
                onClick={() => setShowUnlinked((v) => !v)}
                className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-[var(--fill-1)] transition-colors cursor-pointer"
              >
                <span className="text-[13px] font-medium text-[var(--muted)] tabular-nums">
                  Пункти без посилань на статті ({clauseAnalysis.unlinked.length})
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--muted)] transition-transform ${
                    showUnlinked ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {showUnlinked && (
                <ul className="border-t border-[var(--line)] divide-y divide-[var(--line)]">
                  {clauseAnalysis.unlinked.map((c) => {
                    const isLinking = linkingClauseId === c.id;
                    return (
                      <li key={c.id} className="px-5 py-3 space-y-2">
                        <div className="flex items-start justify-between gap-4 text-[13px]">
                          <div className="flex items-baseline gap-4 min-w-0 flex-1">
                            <span className="w-16 shrink-0 font-semibold text-[var(--text)] tabular-nums">
                              {c.clauseNo}
                            </span>
                            <span className="text-[var(--muted)] min-w-0 flex-1">{c.summary}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setLinkingClauseId(isLinking ? null : c.id);
                              setLinkNodePath('');
                            }}
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline underline-offset-4 shrink-0 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            <span>Прив’язати статтю</span>
                          </button>
                        </div>

                        {isLinking && (
                          <div className="pl-20 flex flex-wrap items-center gap-2">
                            <input
                              value={linkNodePath}
                              onChange={(e) => setLinkNodePath(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleLinkClause(c.id);
                                }
                              }}
                              placeholder="Напр.: ст. 28, ч. 1"
                              className="h-8 px-3 text-[12.5px] macpaw-input w-44"
                            />
                            <button
                              type="button"
                              disabled={!linkNodePath.trim()}
                              onClick={() => handleLinkClause(c.id)}
                              className="macpaw-btn-primary h-8 px-3.5 text-[12px] font-semibold rounded-full cursor-pointer disabled:opacity-40"
                            >
                              Перевірити
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
