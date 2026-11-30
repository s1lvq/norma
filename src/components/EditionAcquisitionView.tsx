import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { useState, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Upload,
  Play,
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  ArrowRightLeft,
  ExternalLink,
  Search,
  Download,
  Check,
  ChevronDown,
} from 'lucide-react';
import type { DocumentRecord, EditionRecord } from '../core/types.ts';
import { normalizeRadaDate, type RadaConditionalEdition, type RadaEditionCategory } from '../core/radaFetcher.ts';
import { formatUaDate } from '../utils/dateFormat.ts';
import { GlassSelect } from './GlassSelect.tsx';
import { PageHeader } from './PageHeader.tsx';
import { DateField } from './DateRangePicker.tsx';
import { plural } from './ComparisonOverview.tsx';
import { ACT_KINDS, BUSINESS_PROFILES, actKindOf, type ActKind } from '../core/actCatalog.ts';

interface DiscoveredEdition {
  edDate: string;
  edCode: string;
  label: string;
  isCurrent: boolean;
  isScheduled?: boolean;
  category?: RadaEditionCategory;
  sourceNote: string;
  inDb: boolean;
  editionId: number | null;
}

interface DiscoveryResponse {
  radaId: string;
  title: string;
  kind: string;
  docStatus?: string | null;
  isNotInForce?: boolean;
  documentId: number | null;
  currentEdDate: string | null;
  cardAvailable: boolean;
  editions: DiscoveredEdition[];
  conditionalEditions?: RadaConditionalEdition[];
}

interface EditionAcquisitionViewProps {
  documents: DocumentRecord[];
  onComparisonReady: (comparisonId: number) => void;
  onQuickComparisonReady: (payload: unknown) => void;
  onDocumentsUpdated: () => void;
  /** Act to look up right away (e.g. picked on the home page). */
  initialQuery?: string | null;
}

/** Splits a deferred edition's portal text into its legal basis and "when it takes effect". */
function describeDeferred(ce: RadaConditionalEdition): { basis: string | null; when: string } {
  const raw = [ce.statusLabel, ce.sourceNote].filter(Boolean).join(' · ');
  const basisMatch = raw.match(/Підстава:\s*([^·]+)/i);
  const basis = basisMatch ? basisMatch[1].trim() : null;
  const parts = raw
    .replace(/Підстава:\s*[^·]+/i, '')
    .split('·')
    .map((p) => p.trim())
    .filter(
      (p, i, all) =>
        p &&
        !/^дата набрання чинності не визначена$/i.test(p) &&
        !/^особливий порядок набрання чинності$/i.test(p) &&
        all.indexOf(p) === i
    );
  const text = parts.join(', ');
  const when = text ? text.charAt(0).toLowerCase() + text.slice(1) : 'після окремого рішення — дату ще не визначено';
  return { basis, when };
}

/** Rounded tick used by every row of the editions list. */
function Tick({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`w-[18px] h-[18px] rounded-md flex items-center justify-center shrink-0 transition-colors ${
        checked ? 'bg-[var(--accent)] text-white dark:text-[var(--cta-text)]' : 'bg-[var(--card)] ring-1 ring-inset ring-[var(--line)]'
      }`}
    >
      {checked && <Check className="w-3 h-3" />}
    </span>
  );
}

function formatEditionSourceSubLabel(sourceType: EditionRecord['sourceType']): string | undefined {
  switch (sourceType) {
    case 'open_data':
      return 'data.rada.gov.ua';
    case 'html_upload':
      return 'HTML-файл';
    case 'text_paste':
      return 'Локальний текст';
    case 'seed':
    default:
      return undefined;
  }
}

interface ActSearchMatch {
  radaId: string;
  orgnum?: string;
  title: string;
  kind: string;
  source: 'library' | 'catalog' | 'opendata';
}

interface RequestedDateCheck {
  edDate: string;
  exists: boolean;
  activeOnDate?: string | null;
  message: string;
}

export function EditionAcquisitionView({
  documents,
  onComparisonReady,
  onQuickComparisonReady,
  onDocumentsUpdated,
  initialQuery,
}: EditionAcquisitionViewProps) {
  const [selectedDocId, setSelectedDocId] = useState<number>(documents[0]?.id ?? 0);
  const [editions, setEditions] = useState<EditionRecord[]>([]);
  const [oldEditionId, setOldEditionId] = useState<number>(0);
  const [newEditionId, setNewEditionId] = useState<number>(0);

  const [radaQuery, setRadaQuery] = useState('1700-18');
  const primaryDateInput = '';
  // A date picked next to the search: selects the edition that was in force on it.
  const [pickDate, setPickDate] = useState('');
  const [actKind, setActKind] = useState<ActKind>('all');
  const [profileId, setProfileId] = useState<string>(() => {
    try {
      return localStorage.getItem('norma_profile') ?? '';
    } catch {
      return '';
    }
  });
  // Year chips above the list, so a long history needs no scrolling.
  const [yearFilter, setYearFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'current' | 'scheduled' | 'deferred'>('all');
  // Deferred editions have no date; they are picked by their portal code.
  const [selectedDeferred, setSelectedDeferred] = useState<string[]>([]);
  const [searchMatches, setSearchMatches] = useState<ActSearchMatch[]>([]);
  const [searchingMatches, setSearchingMatches] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discovery, setDiscovery] = useState<DiscoveryResponse | null>(null);
  const [selectedRemoteDates, setSelectedRemoteDates] = useState<string[]>([]);
  const [customDateInput, setCustomDateInput] = useState('');
  const [checkingDate, setCheckingDate] = useState(false);
  const [dateSearchFeedback, setDateSearchFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    activeOnDate?: string | null;
  } | null>(null);
  const [fetchingPortal, setFetchingPortal] = useState(false);
  const [fetchingConditionalCode, setFetchingConditionalCode] = useState<string | null>(null);
  const [showManualUpload, setShowManualUpload] = useState(false);

  const [portalFallbackCode, setPortalFallbackCode] = useState<string | null>(null);
  const [portalStatus, setPortalStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
    hint?: string;
    printCode?: string;
  } | null>(null);

  const [uploadCode, setUploadCode] = useState('1700-18');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDate, setUploadDate] = useState(new Date().toISOString().slice(0, 10));
  const [uploadText, setUploadText] = useState('');
  const [uploadSource, setUploadSource] = useState<'html_upload' | 'text_paste'>('text_paste');
  const [savingEdition, setSavingEdition] = useState(false);

  const [quickMode, setQuickMode] = useState(false);
  const [quickOldText, setQuickOldText] = useState('');
  const [quickNewText, setQuickNewText] = useState('');
  const [runningCompare, setRunningCompare] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  useEffect(() => {
    if (documents.length > 0 && !documents.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(documents[0].id);
    } else if (documents.length === 0) {
      setSelectedDocId(0);
      setEditions([]);
      setOldEditionId(0);
      setNewEditionId(0);
    }
  }, [documents, selectedDocId]);

  useEffect(() => {
    if (!selectedDocId) return;
    apiFetch(`${API_BASE}/api/documents/${selectedDocId}/editions`)
      .then((r) => r.json())
      .then((data: { editions: EditionRecord[] }) => {
        setEditions(data.editions);
        if (data.editions.length >= 2) {
          setOldEditionId(data.editions[0].id);
          setNewEditionId(data.editions[data.editions.length - 1].id);
        } else if (data.editions.length === 1) {
          setOldEditionId(data.editions[0].id);
          setNewEditionId(data.editions[0].id);
        } else {
          setOldEditionId(0);
          setNewEditionId(0);
        }
      })
      .catch(() => {});
  }, [selectedDocId, documents]);

  const extractCleanCode = (raw: string) => {
    const trimmed = raw.trim();
    const match = trimmed.match(/\/laws\/(?:show|card)\/(.+)$/i);
    if (match) {
      return (
        match[1]
          .replace(/\.(txt|json|html|xml)$/i, '')
          .replace(/\/+$/, '')
          .replace(/\/(?:ed\d{8}|print)(?:\/.*)?$/i, '') || '1700-18'
      );
    }
    return (
      trimmed
        .replace(/^(?:закон\s+україни|закон|кодекс|постанова|указ|наказ)?\s*№\s*/i, '')
        .replace(/^№\s*/i, '') || '1700-18'
    );
  };

  useEffect(() => {
    const trimmed = radaQuery.trim();
    // Skip live search for URLs, short strings, or direct codes with digits+hyphen (unless user cleared)
    if (
      trimmed.length < 3 ||
      /^https?:\/\//i.test(trimmed) ||
      /rada\.gov\.ua/i.test(trimmed) ||
      (!/\s/.test(trimmed) && /\d/.test(trimmed) && /[-/]/.test(trimmed)) ||
      (discovery && trimmed.toLowerCase() === discovery.radaId.toLowerCase())
    ) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchingMatches(true);
      try {
        const res = await apiFetch(API_BASE + '/api/documents/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: trimmed }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { matches?: ActSearchMatch[] };
          setSearchMatches(Array.isArray(data.matches) ? data.matches : []);
        }
      } catch {
        // Ignore abort/network errors during typing
      } finally {
        setSearchingMatches(false);
      }
    }, 350);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [radaQuery, discovery]);

  const docOptions = useMemo(
    () =>
      documents.map((d) => ({
        value: String(d.id),
        label: `[${d.radaId}] ${d.title}`,
        subLabel: `${d.editionCount ?? 0} ред.`,
      })),
    [documents]
  );

  const editionOptions = useMemo(
    () =>
      [...editions]
        .sort((a, b) => b.edDate.localeCompare(a.edDate))
        .map((ed) => ({
          value: String(ed.id),
          label: formatUaDate(ed.edDate),
          subLabel: formatEditionSourceSubLabel(ed.sourceType),
        })),
    [editions]
  );

  const selectedOldEdition = useMemo(
    () => editions.find((e) => e.id === oldEditionId) ?? null,
    [editions, oldEditionId]
  );
  const selectedNewEdition = useMemo(
    () => editions.find((e) => e.id === newEditionId) ?? null,
    [editions, newEditionId]
  );

  const tryBrowserDirectOpenData = async (cleanCode: string) => {
    const safePath = cleanCode
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
    const txtRes = await fetch(`https://data.rada.gov.ua/laws/show/${safePath}.txt`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!txtRes.ok) {
      throw new Error(`HTTP ${txtRes.status}`);
    }
    const rawText = await txtRes.text();
    let title = `Нормативно-правовий акт № ${cleanCode}`;
    let kind = 'Закон України';
    let edDate = new Date().toISOString().slice(0, 10);

    try {
      const cardRes = await fetch(`https://data.rada.gov.ua/laws/card/${safePath}.json`, {
        signal: AbortSignal.timeout(4000),
      });
      if (cardRes.ok) {
        const card = (await cardRes.json()) as Record<string, unknown>;
        if (typeof card.nazva === 'string' && card.nazva.trim()) title = card.nazva.trim();
        if (typeof card.typ === 'string' && card.typ.trim()) kind = card.typ.trim();
        const parsedEdDate =
          normalizeRadaDate(typeof card.datred === 'string' || typeof card.datred === 'number' ? String(card.datred) : null) ??
          normalizeRadaDate(typeof card.dat_red === 'string' || typeof card.dat_red === 'number' ? String(card.dat_red) : null);
        if (parsedEdDate) edDate = parsedEdDate;
      }
    } catch {
      // Optional metadata fallback
    }

    const saveRes = await apiFetch(API_BASE + '/api/documents/editions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        radaId: cleanCode,
        title,
        kind,
        edDate,
        rawText,
        sourceType: 'open_data',
      }),
    });
    const saved = await saveRes.json();
    if (!saveRes.ok) {
      throw new Error(saved.error || 'Помилка збереження редакції');
    }
    return saved;
  };

  const handleDiscoverEditions = async (overrideQuery?: string, overrideDate?: string) => {
    const queryToUse = (overrideQuery ?? radaQuery).trim();
    const dateToUse = (overrideDate ?? primaryDateInput).trim();
    if (!queryToUse) return;

    setDiscovering(true);
    setPortalStatus(null);
    setPortalFallbackCode(null);
    setDateSearchFeedback(null);
    if (overrideQuery) {
      setRadaQuery(overrideQuery);
      setSearchMatches([]);
    }
    const cleanCode = extractCleanCode(queryToUse);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/discover-editions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: queryToUse,
          edDate: dateToUse || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDiscovery(null);
        setUploadCode(cleanCode);
        setPortalFallbackCode(cleanCode);
        setPortalStatus({
          type: 'err',
          text: data.error || 'Не вдалося знайти акт або отримати перелік редакцій',
          hint: data.recommendedAction,
          printCode: /\d/.test(cleanCode) && /[-/]/.test(cleanCode) ? cleanCode : undefined,
        });
        return;
      }

      if (data.needsSelection && Array.isArray(data.matches)) {
        setSearchMatches(data.matches as ActSearchMatch[]);
        setPortalStatus({
          type: 'ok',
          text: `Знайдено ${data.matches.length} відповідних актів — оберіть потрібний нижче.`,
        });
        return;
      }

      setSearchMatches([]);
      const disc = data as DiscoveryResponse & { requestedDateCheck?: RequestedDateCheck | null };
      setDiscovery(disc);
      setUploadCode(disc.radaId);
      setUploadTitle(disc.title);

      const dateCheck = disc.requestedDateCheck;
      if (dateCheck) {
        setDateSearchFeedback({
          type: dateCheck.exists ? 'ok' : 'err',
          text: dateCheck.message,
          activeOnDate: dateCheck.activeOnDate ?? null,
        });
      }

      const defaultSelected: string[] = [];
      if (dateCheck?.exists && disc.editions.some((e) => e.edDate === dateCheck.edDate)) {
        defaultSelected.push(dateCheck.edDate);
        const currentOrLatest = disc.editions.find((e) => e.edDate !== dateCheck.edDate);
        if (currentOrLatest) defaultSelected.push(currentOrLatest.edDate);
      } else {
        for (const ed of disc.editions) {
          if (defaultSelected.length < 2) {
            defaultSelected.push(ed.edDate);
          }
        }
      }
      setSelectedRemoteDates(defaultSelected);

      if (disc.documentId) {
        setSelectedDocId(disc.documentId);
      }

      if (disc.editions.length === 0) {
        setPortalFallbackCode(disc.radaId);
        setPortalStatus({
          type: 'err',
          text: `У картці [${disc.radaId}] поки немає переліку дат редакцій через Open Data API`,
          hint: 'Натисніть «Чинна редакція» або додайте потрібну дату вручну.',
          printCode: disc.radaId,
        });
      } else {
        // the card itself shows the act and how many editions it has
        setPortalStatus(null);
      }
    } catch {
      setUploadCode(cleanCode);
      setPortalFallbackCode(cleanCode);
      setPortalStatus({
        type: 'err',
        text: 'Помилка з’єднання під час пошуку акта та редакцій',
        hint: 'Ви можете завантажити редакцію вручну або з файла (.html / .txt).',
        printCode: /\d/.test(cleanCode) && /[-/]/.test(cleanCode) ? cleanCode : undefined,
      });
    } finally {
      setDiscovering(false);
    }
  };

  const visibleMatches = useMemo(
    () => (actKind === 'all' ? searchMatches : searchMatches.filter((m) => actKindOf(m.radaId, m.title, m.kind) === actKind)),
    [searchMatches, actKind]
  );
  const profileActs = useMemo(() => {
    const p = BUSINESS_PROFILES.find((x) => x.id === profileId);
    if (!p) return [];
    return actKind === 'all' ? p.acts : p.acts.filter((a) => actKindOf(a.radaId, a.title) === actKind);
  }, [profileId, actKind]);

  const years = useMemo(() => {
    const counts = new Map<string, number>();
    (discovery?.editions ?? []).forEach((e) => counts.set(e.edDate.slice(0, 4), (counts.get(e.edDate.slice(0, 4)) ?? 0) + 1));
    return Array.from(counts.entries()).sort((x, y) => y[0].localeCompare(x[0]));
  }, [discovery]);
  const deferred = discovery?.conditionalEditions ?? [];
  // Editions shown in the list (one year, or all of them).
  const periodEditions = useMemo(() => {
    const list = discovery?.editions ?? [];
    return yearFilter ? list.filter((e) => e.edDate.startsWith(yearFilter)) : list;
  }, [discovery, yearFilter]);
  // ...and by kind: in force now, scheduled, or none of the dated ones (deferred tab).
  const listEditions = useMemo(() => {
    if (statusFilter === 'current') return periodEditions.filter((e) => e.isCurrent);
    if (statusFilter === 'scheduled') return periodEditions.filter((e) => e.isScheduled);
    if (statusFilter === 'deferred') return [];
    return periodEditions;
  }, [periodEditions, statusFilter]);
  // Deferred editions have no year, so they show with "all years" or on their own tab.
  const showDeferred = deferred.length > 0 && (statusFilter === 'deferred' || (statusFilter === 'all' && !yearFilter));
  const selectedCount = selectedRemoteDates.length + selectedDeferred.length;

  // Compare without saving: exactly two ticked editions, older one first
  // (a deferred edition counts as the later one, since it takes effect later).
  const [previewing, setPreviewing] = useState(false);
  const handlePreviewCompare = async () => {
    if (!discovery || selectedCount !== 2) return;
    const refs = [
      ...[...selectedRemoteDates].sort().map((d) => ({ edDate: d })),
      ...selectedDeferred.map((c) => ({ edCode: c })),
    ];
    setPreviewing(true);
    setPortalStatus(null);
    try {
      const res = await apiFetch(API_BASE + '/api/comparisons/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: discovery.radaId, old: refs[0], new: refs[refs.length - 1] }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPortalStatus({ type: 'err', text: data.error || 'Не вдалося порівняти редакції' });
        return;
      }
      onQuickComparisonReady(data);
    } catch {
      setPortalStatus({ type: 'err', text: 'Мережева помилка під час порівняння' });
    } finally {
      setPreviewing(false);
    }
  };

  const handleDownloadSelected = async () => {
    if (selectedRemoteDates.length > 0) await handleFetchSelectedRemoteEditions(false);
    for (const code of selectedDeferred) await handleFetchConditionalEdition(code);
    setSelectedDeferred([]);
  };
  // The edition in force on the picked date: the latest one that started on or before it.
  const inForceOnDate = useMemo(() => {
    if (!pickDate || !discovery) return null;
    const before = discovery.editions.map((e) => e.edDate).filter((d) => d <= pickDate).sort();
    return before.length ? before[before.length - 1] : null;
  }, [pickDate, discovery]);
  const discoveredDates = useMemo(() => new Set((discovery?.editions ?? []).map((e) => e.edDate)), [discovery]);

  useEffect(() => {
    setYearFilter(null);
    setStatusFilter('all');
    setSelectedDeferred([]);
  }, [discovery]);
  // Picking a date selects the edition in force then and jumps to its year
  // (declared after the reset above, so it wins when both run together).
  useEffect(() => {
    if (!inForceOnDate) return;
    setYearFilter(inForceOnDate.slice(0, 4));
    setSelectedRemoteDates((prev) => (prev.includes(inForceOnDate) ? prev : [...prev, inForceOnDate].slice(-2)));
  }, [inForceOnDate]);

  const toggleRemoteDate = (edDate: string) => {
    setSelectedRemoteDates((prev) =>
      prev.includes(edDate) ? prev.filter((d) => d !== edDate) : [...prev, edDate]
    );
  };

  const handleAddManualDiscoveryDate = async () => {
    if (!discovery || !customDateInput || checkingDate) return;
    setDateSearchFeedback(null);

    const norm = normalizeRadaDate(customDateInput);
    if (!norm) {
      setDateSearchFeedback({
        type: 'err',
        text: 'Некоректна або умовна дата (наприклад, 3000-...) — таку редакцію додати не можна.',
      });
      return;
    }

    if (discovery.editions.some((e) => e.edDate === norm)) {
      if (!selectedRemoteDates.includes(norm)) {
        setSelectedRemoteDates((prev) => [...prev, norm]);
      }
      setDateSearchFeedback({
        type: 'ok',
        text: `Редакція від ${formatUaDate(norm)} є в переліку та обрана.`,
      });
      setCustomDateInput('');
      return;
    }

    setCheckingDate(true);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/check-edition', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: discovery.radaId, edDate: norm }),
      });
      const data = (await res.json()) as {
        exists?: boolean;
        inDb?: boolean;
        editionId?: number | null;
        edDate?: string | null;
        edCode?: string | null;
        activeOnDate?: string | null;
        message?: string;
        error?: string;
      };

      if (!res.ok || !data.exists) {
        setDateSearchFeedback({
          type: 'err',
          text:
            data.message ||
            data.error ||
            `Редакції від ${formatUaDate(norm)} для акта ${discovery.radaId} не існує — додати не можна.`,
          activeOnDate: data.activeOnDate ?? null,
        });
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const isScheduled = norm > today;
      const edCode = data.edCode || `ed${norm.replace(/-/g, '')}`;
      const newEdition: DiscoveredEdition = {
        edDate: norm,
        edCode,
        label: isScheduled ? `${formatUaDate(norm)} — Запланована редакція` : formatUaDate(norm),
        isCurrent: false,
        isScheduled,
        category: isScheduled ? 'scheduled' : 'historical',
        sourceNote: data.inDb ? 'Збережено в базі' : 'Підтверджено на data.rada.gov.ua',
        inDb: Boolean(data.inDb),
        editionId: data.editionId ?? null,
      };
      setDiscovery((prev) => {
        if (!prev) return prev;
        if (prev.editions.some((e) => e.edDate === norm)) return prev;
        const next = [...prev.editions, newEdition].sort((a, b) => b.edDate.localeCompare(a.edDate));
        return { ...prev, editions: next };
      });
      setSelectedRemoteDates((prev) => (prev.includes(norm) ? prev : [...prev, norm]));
      setDateSearchFeedback({
        type: 'ok',
        text: data.message || `Знайдено та додано редакцію від ${formatUaDate(norm)}.`,
      });
      setCustomDateInput('');
    } catch {
      setDateSearchFeedback({
        type: 'err',
        text: 'Не вдалося перевірити існування редакції за цією датою.',
      });
    } finally {
      setCheckingDate(false);
    }
  };

  const handleFetchSelectedRemoteEditions = async (autoCompare = false) => {
    if (!discovery || selectedRemoteDates.length === 0) return;
    setFetchingPortal(true);
    setPortalStatus(null);
    setPortalFallbackCode(null);
    setCompareError(null);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/fetch-open-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: discovery.radaId,
          edDates: selectedRemoteDates,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUploadCode(discovery.radaId);
        setPortalFallbackCode(discovery.radaId);
        setPortalStatus({
          type: 'err',
          text: data.error || 'Не вдалося завантажити обрані редакції з порталу відкритих даних',
          hint: data.recommendedAction,
          printCode: discovery.radaId,
        });
        return;
      }

      const importedCount = Array.isArray(data.importedEditions) ? data.importedEditions.length : 0;
      const failedList = (data.failedEditions ?? []) as Array<{ edDate: string; error: string }>;
      onDocumentsUpdated();
      if (data.document?.id) {
        setSelectedDocId(data.document.id);
      }

      let targetOldId = 0;
      let targetNewId = 0;
      if (Array.isArray(data.editions)) {
        const requestedSet = new Set(selectedRemoteDates);
        const list = (data.editions as EditionRecord[]).sort((a, b) => a.edDate.localeCompare(b.edDate));
        setEditions(list);
        const matchedSelected = list.filter((e) => requestedSet.has(e.edDate));
        if (matchedSelected.length >= 2) {
          targetOldId = matchedSelected[0].id;
          targetNewId = matchedSelected[matchedSelected.length - 1].id;
          setOldEditionId(targetOldId);
          setNewEditionId(targetNewId);
        } else if (list.length >= 2) {
          targetOldId = list[0].id;
          targetNewId = list[list.length - 1].id;
          setOldEditionId(targetOldId);
          setNewEditionId(targetNewId);
        }
      }

      setDiscovery((prev) => {
        if (!prev) return prev;
        const dbDates = new Set(((data.editions ?? []) as EditionRecord[]).map((e) => e.edDate));
        return {
          ...prev,
          documentId: data.document?.id ?? prev.documentId,
          editions: prev.editions.map((ed) => ({ ...ed, inDb: ed.inDb || dbDates.has(ed.edDate) })),
        };
      });
      setSelectedRemoteDates([]);

      if (failedList.length > 0) {
        setUploadCode(discovery.radaId);
        setUploadDate(failedList[0].edDate);
        setPortalFallbackCode(discovery.radaId);
        setPortalStatus({
          type: 'err',
          text: `Завантажено ${importedCount} редакцій, але ${failedList.map((f) => formatUaDate(f.edDate)).join(', ')} недоступні напряму через API.`,
          hint: 'Можете завантажити старішу версію з файла (.html / .txt) праворуч.',
          printCode: discovery.radaId,
        });
        return;
      }

      if (autoCompare && targetOldId && targetNewId && targetOldId !== targetNewId) {
        const cmpRes = await apiFetch(API_BASE + '/api/comparisons', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ oldEditionId: targetOldId, newEditionId: targetNewId }),
        });
        const cmpData = await cmpRes.json();
        if (cmpRes.ok) {
          onComparisonReady(cmpData.summary.id);
          return;
        }
      }

      setPortalStatus({
        type: 'ok',
        text: `Готово — завантажено ${importedCount} редакцій [${discovery.radaId}]. Оберіть пару «Було» і «Стало» нижче.`,
      });
    } catch {
      setPortalStatus({
        type: 'err',
        text: 'Мережева помилка під час завантаження редакцій',
        printCode: discovery.radaId,
      });
    } finally {
      setFetchingPortal(false);
    }
  };

  const handleFetchConditionalEdition = async (edCode: string) => {
    if (!discovery) return;
    setFetchingConditionalCode(edCode);
    setPortalStatus(null);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/fetch-open-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: discovery.radaId, edCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPortalStatus({
          type: 'err',
          text: data.error || `Не вдалося завантажити проєкт змін (${edCode})`,
          hint: data.recommendedAction,
          printCode: discovery.radaId,
        });
        return;
      }
      onDocumentsUpdated();
      if (data.document?.id) {
        setSelectedDocId(data.document.id);
      }
      if (Array.isArray(data.editions)) {
        setEditions(data.editions as EditionRecord[]);
      }
      setPortalStatus({
        type: 'ok',
        text: `Завантажено умовну редакцію (${edCode}) для ознайомлення — дату набрання чинності ще не визначено.`,
      });
    } catch {
      setPortalStatus({
        type: 'err',
        text: 'Мережева помилка при завантаженні тексту майбутніх змін',
      });
    } finally {
      setFetchingConditionalCode(null);
    }
  };

  const handleFetchOpenData = async () => {
    setFetchingPortal(true);
    setPortalStatus(null);
    setPortalFallbackCode(null);
    const cleanCode = extractCleanCode(radaQuery);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/fetch-open-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: radaQuery }),
      });
      const data = await res.json();
      if (res.ok) {
        setPortalStatus({
          type: 'ok',
          text: data.notModified
            ? data.message
            : `Отримано чинну редакцію акта «${data.document.title}» (${formatUaDate(data.edition.edDate)})`,
        });
        onDocumentsUpdated();
        if (data.document?.id) setSelectedDocId(data.document.id);
        return;
      }

      if (res.status === 502 && data.upstreamStatus === undefined) {
        try {
          const directSaved = await tryBrowserDirectOpenData(cleanCode);
          setPortalStatus({
            type: 'ok',
            text: `Отримано з data.rada.gov.ua: «${directSaved.document.title}» (${formatUaDate(directSaved.edition.edDate)})`,
          });
          onDocumentsUpdated();
          if (directSaved.document?.id) setSelectedDocId(directSaved.document.id);
          return;
        } catch {
          setUploadCode(cleanCode);
          setPortalFallbackCode(cleanCode);
          setPortalStatus({
            type: 'err',
            text: data.error || 'Не вдалося напряму отримати відповідь від data.rada.gov.ua',
            hint:
              data.recommendedAction ||
              'Відкрийте пряме посилання нижче та збережіть файл .txt або .html.',
            printCode: cleanCode,
          });
          return;
        }
      }

      if (res.status === 502) {
        setUploadCode(cleanCode);
        setPortalFallbackCode(cleanCode);
      }

      setPortalStatus({
        type: 'err',
        text: data.error || 'Не вдалося отримати дані з порталу відкритих даних',
        hint: data.recommendedAction,
        printCode: cleanCode,
      });
    } catch {
      setUploadCode(cleanCode);
      setPortalFallbackCode(cleanCode);
      setPortalStatus({
        type: 'err',
        text: 'Мережева помилка при зверненні до сервера',
        hint: 'Скористайтеся прямим посиланням Open Data або додайте файл праворуч',
        printCode: cleanCode,
      });
    } finally {
      setFetchingPortal(false);
    }
  };

  const handleDirectOpenDataFileImport = async (file: File | null) => {
    if (!file) return;
    const cleanCode = extractCleanCode(radaQuery);
    const content = await file.text();
    setSavingEdition(true);
    setPortalStatus(null);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/editions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          radaId: cleanCode,
          edDate: new Date().toISOString().slice(0, 10),
          rawText: content,
          sourceType: /\.html?$/i.test(file.name) ? 'html_upload' : 'open_data',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPortalStatus({
          type: 'err',
          text: data.error || 'Не вдалося розпізнати завантажений файл',
          hint: data.recommendedAction,
        });
      } else {
        setPortalFallbackCode(null);
        setPortalStatus({
          type: 'ok',
          text: `Редакцію [${cleanCode}] додано з файла (${data.parsedNodeCount} структурних вузлів)`,
        });
        onDocumentsUpdated();
        if (data.document?.id) setSelectedDocId(data.document.id);
      }
    } finally {
      setSavingEdition(false);
    }
  };

  const handleFileUpload = (file: File | null, target: 'edition' | 'quickOld' | 'quickNew') => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      if (target === 'edition') {
        setUploadText(content);
        setUploadSource(/\.html?$/i.test(file.name) ? 'html_upload' : 'text_paste');
      } else if (target === 'quickOld') {
        setQuickOldText(content);
      } else {
        setQuickNewText(content);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleSaveEdition = async () => {
    setSavingEdition(true);
    setPortalStatus(null);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/editions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          radaId: uploadCode,
          title: uploadTitle,
          edDate: uploadDate,
          rawText: uploadText,
          sourceType: uploadSource,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPortalStatus({
          type: 'err',
          text: data.error || 'Не вдалося зберегти редакцію',
          hint: data.recommendedAction,
        });
      } else {
        setPortalStatus({
          type: 'ok',
          text: `Редакцію ${formatUaDate(data.edition.edDate)} збережено (розпізнано ${data.parsedNodeCount} вузлів)`,
        });
        setUploadText('');
        onDocumentsUpdated();
        setSelectedDocId(data.document.id);
      }
    } finally {
      setSavingEdition(false);
    }
  };

  const handleRunComparison = async () => {
    setCompareError(null);
    if (!oldEditionId || !newEditionId) {
      setCompareError('Оберіть стару та нову редакції для порівняння.');
      return;
    }
    if (oldEditionId === newEditionId) {
      setCompareError('Обрано однакову дату з обох боків. Виберіть дві різні редакції.');
      return;
    }
    setRunningCompare(true);
    try {
      const res = await apiFetch(API_BASE + '/api/comparisons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldEditionId, newEditionId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCompareError(data.error || 'Помилка виконання порівняння');
      } else {
        onComparisonReady(data.summary.id);
      }
    } finally {
      setRunningCompare(false);
    }
  };

  const handleSwapEditions = () => {
    setOldEditionId(newEditionId);
    setNewEditionId(oldEditionId);
  };

  const handleQuickCompare = async () => {
    setCompareError(null);
    if (!quickOldText.trim() || !quickNewText.trim()) {
      setCompareError('Вставте або завантажте обидва тексти редакцій');
      return;
    }
    setRunningCompare(true);
    try {
      const res = await apiFetch(API_BASE + '/api/comparisons/quick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldText: quickOldText, newText: quickNewText }),
      });
      const data = await res.json();
      if (!res.ok) setCompareError(data.error || 'Помилка швидкого порівняння');
      else onQuickComparisonReady(data);
    } finally {
      setRunningCompare(false);
    }
  };


  const initialQueryUsed = useRef(false);
  useEffect(() => {
    if (!initialQuery || initialQueryUsed.current) return;
    initialQueryUsed.current = true;
    void handleDiscoverEditions(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Порівняти редакції"
        description="Оберіть дві редакції, а ми розкладемо зміни по поличках."
        actions={
        <div className="inline-flex p-1 macpaw-segment rounded-full gap-1">
          <button
            type="button"
            onClick={() => setQuickMode(false)}
            className={`relative px-4 py-1.5 text-xs font-semibold rounded-full transition-colors duration-200 whitespace-nowrap cursor-pointer ${
              !quickMode
                ? 'text-[var(--text)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            {!quickMode && (
              <motion.span
                layoutId="acquire-mode-pill"
                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                className="absolute inset-0 macpaw-segment-active rounded-full"
              />
            )}
            <span className="relative z-10">У базі та Open Data</span>
          </button>
          <button
            type="button"
            onClick={() => setQuickMode(true)}
            className={`relative px-4 py-1.5 text-xs font-semibold rounded-full transition-colors duration-200 whitespace-nowrap cursor-pointer ${
              quickMode
                ? 'text-[var(--text)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            {quickMode && (
              <motion.span
                layoutId="acquire-mode-pill"
                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                className="absolute inset-0 macpaw-segment-active rounded-full"
              />
            )}
            <span className="relative z-10">Швидкий аналіз тексту</span>
          </button>
        </div>
        }
      />

      {portalStatus && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          className="macpaw-card px-5 py-3.5 text-[13px] flex items-start justify-between gap-3 text-[var(--text)]"
        >
          <div className="flex items-start gap-2.5">
            {portalStatus.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-[var(--accent-indigo)] mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[var(--muted)] mt-0.5 shrink-0" />
            )}
            <div>
              <div className="font-semibold">{portalStatus.text}</div>
              {portalStatus.hint && (
                <div className="mt-0.5 text-[var(--text-2)]">{portalStatus.hint}</div>
              )}
            </div>
          </div>
          {portalStatus.printCode && (
            <a
              href={`https://data.rada.gov.ua/laws/show/${portalStatus.printCode
                .split('/')
                .map((p) => encodeURIComponent(p))
                .join('/')}.txt`}
              target="_blank"
              rel="noopener noreferrer"
              className="macpaw-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <span>Відкрити на data.rada.gov.ua</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </motion.div>
      )}

      {!quickMode ? (
        <div className="space-y-5">
          {/* Primary Step 1: Search Open Data editions */}
          <div className="macpaw-card p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">
                <span>Знайти акт на data.rada.gov.ua</span>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_200px]">
              <input
                type="text"
                value={radaQuery}
                onChange={(e) => {
                  setRadaQuery(e.target.value);
                  if (!e.target.value.trim()) setSearchMatches([]);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleDiscoverEditions();
                }}
                placeholder="Номер (1700-18, 1700-VII), назва акта або посилання data.rada.gov.ua"
                className="w-full min-w-0 text-sm macpaw-input px-3.5 py-2"
              />
              <DateField
                value={pickDate}
                onChange={setPickDate}
                placeholder="Дата редакції"
                ariaLabel="Редакція, чинна на дату"
                marked={discoveredDates}
                className="w-full"
              />
            </div>

            {/* Narrow the search: kind of act and business sphere */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[var(--muted)] mb-1.5">
                  Вид акта
                </label>
                <GlassSelect
                  ariaLabel="Вид акта"
                  value={actKind}
                  onChange={(v) => setActKind(v as ActKind)}
                  options={ACT_KINDS.map((k) => ({ value: k.id, label: k.label }))}
                  className="w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--muted)] mb-1.5">
                  Сфера діяльності
                </label>
                <GlassSelect
                  ariaLabel="Сфера діяльності"
                  value={profileId}
                  onChange={(v) => {
                    setProfileId(v);
                    try {
                      localStorage.setItem('norma_profile', v);
                    } catch {
                      // storage is optional
                    }
                  }}
                  options={[
                    { value: '', label: 'Усі сфери' },
                    ...BUSINESS_PROFILES.map((p) => ({ value: p.id, label: p.label })),
                  ]}
                  className="w-full text-xs"
                />
              </div>
            </div>

            {profileId && !discovery && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <p className="text-[12.5px] text-[var(--muted)]">
                    Рекомендовані акти для сфери «{BUSINESS_PROFILES.find((p) => p.id === profileId)?.label}»
                  </p>
                  {profileActs.length === 0 && actKind !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setActKind('all')}
                      className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Скинути вид акта
                    </button>
                  )}
                </div>
                {profileActs.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {profileActs.map((a) => (
                      <button
                        key={a.radaId}
                        type="button"
                        onClick={() => void handleDiscoverEditions(a.radaId)}
                        className="inline-flex items-baseline gap-1.5 h-9 px-3.5 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] text-[12.5px] font-medium text-[var(--text)] transition-colors cursor-pointer"
                      >
                        {a.title}
                        <span className="text-[11px] text-[var(--muted-2)] tabular-nums">{a.radaId}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="px-1 text-xs text-[var(--muted)]">
                    Для обраного виду акта в цій сфері немає підказок.
                  </p>
                )}
              </div>
            )}

            {(searchingMatches || searchMatches.length > 0) && (
              <div className="rounded-2xl bg-[var(--fill-1)] divide-y divide-[var(--line)] overflow-hidden">
                {searchingMatches && searchMatches.length === 0 ? (
                  <div className="px-3.5 py-2 text-xs text-[var(--muted)]">
                    Шукаємо відповідні акти за назвою або номером...
                  </div>
                ) : visibleMatches.length === 0 ? (
                  <div className="px-3.5 py-2.5 text-xs text-[var(--muted)] flex items-center justify-between gap-3">
                    <span>За обраним видом акта збігів немає.</span>
                    <button
                      type="button"
                      onClick={() => setActKind('all')}
                      className="font-medium text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Показати всі види
                    </button>
                  </div>
                ) : (
                  visibleMatches.map((m) => (
                    <button
                      key={m.radaId}
                      type="button"
                      onClick={() => void handleDiscoverEditions(m.radaId)}
                      className="w-full text-left px-3.5 py-2 text-xs hover:bg-[var(--fill-2)] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="macpaw-code-pill shrink-0">{m.radaId}</span>
                        {m.orgnum && m.orgnum !== m.radaId && (
                          <span className="text-[11px] text-[var(--muted)] shrink-0">
                            № {m.orgnum}
                          </span>
                        )}
                        <span className="text-[var(--text)] font-medium truncate">{m.title}</span>
                      </div>
                      <span className="text-[11px] text-[var(--muted)] whitespace-nowrap shrink-0">
                        {m.source === 'library' ? 'У базі' : m.kind}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            {/* Primary actions positioned cleanly below filters */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={fetchingPortal || discovering}
                onClick={handleFetchOpenData}
                className="macpaw-btn-secondary px-4 py-2 text-xs font-semibold rounded-full whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {fetchingPortal ? 'Запит...' : 'Чинна редакція'}
              </button>
              <button
                type="button"
                disabled={discovering || fetchingPortal}
                onClick={() => void handleDiscoverEditions()}
                className="macpaw-btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-full whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{discovering ? 'Шукаємо...' : 'Знайти акт'}</span>
              </button>
            </div>

            {/* Discovered Editions Selector */}
            {discovery && (
              <div className="pt-3.5 border-t border-[var(--line)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-[var(--text)]">
                      <span className="text-[var(--muted)] font-medium">НПА {discovery.radaId}</span> «{discovery.title}»
                    </h3>
                    {discovery.isNotInForce && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--badge-high-bg)] text-[var(--badge-high-text)] text-[11px] font-semibold">
                        Не набрав чинності
                      </span>
                    )}
                  </div>
                  <span className="text-[13px] text-[var(--muted)] tabular-nums">
                    {discovery.editions.length} {plural(discovery.editions.length, ['редакція', 'редакції', 'редакцій'])}
                    {deferred.length > 0 && ` · ${deferred.length} відкладені`}
                  </span>
                </div>

                {/* Filters: a year from the dropdown, then what kind of editions */}
                <div className="flex flex-wrap items-center gap-2">
                  <GlassSelect
                    ariaLabel="Рік редакції"
                    value={yearFilter ?? ''}
                    onChange={(v) => setYearFilter(v || null)}
                    options={[
                      { value: '', label: `Усі роки · ${discovery.editions.length}` },
                      ...years.map(([y, n]) => ({ value: y, label: `${y} · ${n}` })),
                    ]}
                    className="w-40 text-xs"
                  />
                  <div role="group" aria-label="Вид редакцій" className="flex items-center gap-1">
                    {(
                      [
                        ['all', 'Усі'],
                        ['current', 'Чинна'],
                        ['scheduled', 'Заплановані'],
                        ...(deferred.length > 0 ? ([['deferred', 'Відкладені']] as const) : []),
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={statusFilter === id}
                        onClick={() => setStatusFilter(id)}
                        title={
                          id === 'deferred'
                            ? 'Ухвалені зміни без визначеної дати набрання чинності — наприклад, «після припинення воєнного стану»'
                            : undefined
                        }
                        className={`h-9 px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                          statusFilter === id
                            ? 'bg-[var(--cta-bg)] text-[var(--cta-text)]'
                            : 'bg-[var(--fill-1)] hover:bg-[var(--fill-2)] text-[var(--text-2)] dark:text-[var(--text)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {listEditions.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRemoteDates(listEditions.slice(0, 2).map((e) => e.edDate));
                        setSelectedDeferred([]);
                      }}
                      className="ml-auto h-9 px-3.5 rounded-full text-xs font-medium text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-1)] transition-colors cursor-pointer"
                    >
                      Обрати 2 останні
                    </button>
                  )}
                </div>

                {pickDate && (
                  <p className="px-1 text-[13px] text-[var(--muted)]">
                    {inForceOnDate ? (
                      <>
                        На {formatUaDate(pickDate)} діяла редакція від{' '}
                        <span className="font-medium text-[var(--text)]">{formatUaDate(inForceOnDate)}</span> — її обрано.
                      </>
                    ) : (
                      <>На {formatUaDate(pickDate)} акт ще не мав редакцій.</>
                    )}
                  </p>
                )}

                {/* One list: dated editions, then deferred ones — all picked with a tick */}
                {listEditions.length === 0 && !showDeferred ? (
                  <p className="rounded-2xl bg-[var(--fill-1)] px-4 py-6 text-center text-[13px] text-[var(--muted)]">
                    Таких редакцій немає. Спробуйте інший рік або «Усі».
                  </p>
                ) : (
                  <div className="max-h-[420px] overflow-y-auto bg-[var(--fill-1)] rounded-2xl divide-y divide-[var(--line)]">
                    {listEditions.map((ed) => {
                      const checked = selectedRemoteDates.includes(ed.edDate);
                      return (
                        <label
                          key={ed.edDate}
                          className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs cursor-pointer transition-colors duration-150 ${
                            checked ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--fill-1)]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Tick checked={checked} />
                            <input type="checkbox" checked={checked} onChange={() => toggleRemoteDate(ed.edDate)} className="sr-only" />
                            <span className="font-semibold text-[var(--text)] tabular-nums">{formatUaDate(ed.edDate)}</span>
                            <span className="text-[11.5px] text-[var(--muted)] truncate">{ed.sourceNote}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-[11px] font-medium">
                            {ed.isCurrent && (
                              <span className="px-2 py-0.5 rounded-full bg-[var(--accent-indigo-soft)] text-[var(--accent)] font-semibold">
                                Чинна
                              </span>
                            )}
                            {ed.isScheduled && (
                              <span className="px-2 py-0.5 rounded-full bg-[var(--fill-2)] text-[var(--text-2)] dark:text-[var(--text)] font-semibold">
                                Запланована
                              </span>
                            )}
                            <span className="text-[var(--muted-2)]">{ed.inDb ? 'У базі' : 'Ще не додано'}</span>
                          </div>
                        </label>
                      );
                    })}
                    {showDeferred &&
                      deferred.map((ce) => {
                        const { basis, when } = describeDeferred(ce);
                        const checked = selectedDeferred.includes(ce.edCode);
                        return (
                          <label
                            key={ce.edCode}
                            className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs cursor-pointer transition-colors duration-150 ${
                              checked ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--fill-1)]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Tick checked={checked} />
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedDeferred((prev) =>
                                    prev.includes(ce.edCode) ? prev.filter((c) => c !== ce.edCode) : [...prev, ce.edCode]
                                  )
                                }
                                className="sr-only"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-[var(--text)]">
                                  {basis ? `Підстава ${basis}` : 'Підставу не вказано'}
                                </div>
                                <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--muted)] line-clamp-1" title={when}>
                                  Набере чинності {when}
                                </div>
                              </div>
                            </div>
                            <span className="shrink-0 px-2 py-0.5 rounded-full bg-[var(--fill-2)] text-[11px] font-semibold text-[var(--text-2)] dark:text-[var(--text)]">
                              Відкладена
                            </span>
                          </label>
                        );
                      })}
                  </div>
                )}

                {/* Actions under the list */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[13px] text-[var(--muted)]">
                    {selectedCount === 0
                      ? 'Позначте дві редакції'
                      : selectedCount > 2
                        ? `Обрано ${selectedCount} — для порівняння залиште дві`
                        : `Обрано ${selectedCount}`}
                    {selectedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRemoteDates([]);
                          setSelectedDeferred([]);
                        }}
                        className="ml-2 font-medium text-[var(--text)] hover:underline cursor-pointer"
                      >
                        зняти вибір
                      </button>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={selectedCount === 0 || fetchingPortal || fetchingConditionalCode !== null}
                      onClick={() => void handleDownloadSelected()}
                      className="macpaw-btn-secondary inline-flex items-center gap-1.5 h-10 px-4 text-[13px] font-semibold rounded-full whitespace-nowrap cursor-pointer disabled:opacity-45"
                    >
                      <Download className="w-4 h-4" />
                      <span>
                        {fetchingPortal || fetchingConditionalCode
                          ? 'Завантаження...'
                          : `Завантажити${selectedCount ? ` (${selectedCount})` : ''}`}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={selectedCount !== 2 || previewing}
                      onClick={() => void handlePreviewCompare()}
                      className="macpaw-btn-primary inline-flex items-center gap-1.5 h-10 px-5 text-[13px] font-semibold rounded-full whitespace-nowrap cursor-pointer disabled:opacity-40"
                    >
                      <Play className="w-4 h-4" />
                      <span>{previewing ? 'Порівнюємо...' : 'Показати, що змінилось'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {portalFallbackCode && (
              <div className="pt-3 border-t border-[var(--line)] space-y-2 text-xs">
                <div className="text-[var(--muted)]">
                  Прямий імпорт із data.rada.gov.ua (.txt / .html):
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`https://data.rada.gov.ua/laws/show/${portalFallbackCode
                      .split('/')
                      .map((p) => encodeURIComponent(p))
                      .join('/')}.txt`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="macpaw-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold whitespace-nowrap shrink-0"
                  >
                    <span>1. .txt Open Data</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <a
                    href={`https://data.rada.gov.ua/laws/show/${portalFallbackCode
                      .split('/')
                      .map((p) => encodeURIComponent(p))
                      .join('/')}.html`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="macpaw-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold whitespace-nowrap shrink-0"
                  >
                    <span>.html Open Data</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <label className="macpaw-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>2. Імпортувати файл</span>
                    <input
                      type="file"
                      accept=".txt,.html,.htm"
                      className="hidden"
                      onChange={(e) => void handleDirectOpenDataFileImport(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Step 2: compare editions already in the library */}
          <div className="macpaw-card relative z-20 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">Збережені редакції</div>
              <GlassSelect
                ariaLabel="Акт у бібліотеці"
                value={selectedDocId ? String(selectedDocId) : ''}
                onChange={(val) => setSelectedDocId(Number(val))}
                options={docOptions}
                placeholder="Немає доданих актів"
                className="w-full sm:w-[420px] text-sm"
              />
            </div>

            {editions.length === 0 ? (
              <p className="rounded-2xl bg-[var(--fill-1)] px-4 py-6 text-center text-[13px] text-[var(--muted)]">
                У цього акта ще немає збережених редакцій.
              </p>
            ) : editions.length === 1 ? (
              <p className="rounded-2xl bg-[var(--fill-1)] px-4 py-5 text-center text-[13px] text-[var(--muted)]">
                Збережена лише одна редакція ({formatUaDate(editions[0].edDate)}). Для порівняння додайте або завантажте ще одну.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[var(--muted)] mb-1.5">
                    Було (стара редакція)
                  </label>
                  <GlassSelect
                    ariaLabel="Було (стара редакція)"
                    value={oldEditionId ? String(oldEditionId) : ''}
                    onChange={(val) => {
                      setOldEditionId(Number(val));
                      setCompareError(null);
                    }}
                    options={editionOptions}
                    className="w-full text-sm"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSwapEditions}
                  title="Поміняти місцями «Було» і «Стало»"
                  aria-label="Поміняти місцями «Було» і «Стало»"
                  className="h-[38px] w-[38px] inline-flex items-center justify-center rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] text-[var(--text-2)] hover:text-[var(--text)] transition-colors cursor-pointer justify-self-center sm:justify-self-auto"
                >
                  <ArrowRightLeft className="w-4 h-4" />
                </button>
                <div>
                  <label className="block text-xs font-medium text-[var(--muted)] mb-1.5">
                    Стало (нова редакція)
                  </label>
                  <GlassSelect
                    ariaLabel="Стало (нова редакція)"
                    value={newEditionId ? String(newEditionId) : ''}
                    onChange={(val) => {
                      setNewEditionId(Number(val));
                      setCompareError(null);
                    }}
                    options={editionOptions}
                    className="w-full text-sm"
                  />
                </div>
              </div>
            )}

            {compareError && (
              <p className="rounded-2xl bg-[var(--fill-1)] px-4 py-3 text-[13px] text-[var(--badge-high-text)]">{compareError}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] text-[var(--muted)] tabular-nums">
                {editions.length < 2
                  ? ''
                  : oldEditionId && newEditionId && oldEditionId === newEditionId
                    ? 'Оберіть дві різні редакції'
                    : selectedOldEdition && selectedNewEdition
                      ? `${formatUaDate(selectedOldEdition.edDate)} → ${formatUaDate(selectedNewEdition.edDate)}`
                      : ''}
              </span>
              <button
                type="button"
                disabled={runningCompare || editions.length < 2 || !oldEditionId || !newEditionId || oldEditionId === newEditionId}
                onClick={handleRunComparison}
                className="macpaw-btn-primary inline-flex items-center gap-1.5 h-10 px-5 text-[13px] font-semibold rounded-full whitespace-nowrap cursor-pointer disabled:opacity-40"
              >
                <Play className="w-4 h-4" />
                <span>{runningCompare ? 'Порівнюємо...' : 'Показати, що змінилось'}</span>
              </button>
            </div>
          </div>

          {/* Secondary collapsible section: Upload edition from file or text */}
          <div className="macpaw-card overflow-hidden">
            <button
              type="button"
              onClick={() => setShowManualUpload((v) => !v)}
              aria-expanded={showManualUpload}
              className="w-full px-5 sm:px-6 py-5 flex items-center justify-between gap-3 text-left hover:bg-[var(--fill-1)] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">
                  Додати редакцію з файла
                </span>
              </div>
              <span className="inline-flex items-center text-[var(--muted)] shrink-0">
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    showManualUpload ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            <AnimatePresence initial={false}>
              {showManualUpload && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="overflow-hidden"
                >
                  <div className="px-5 sm:px-6 pb-6 pt-1 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[var(--muted)] mb-1">
                          Код акта
                        </label>
                        <input
                          type="text"
                          value={uploadCode}
                          onChange={(e) => setUploadCode(e.target.value)}
                          placeholder="1700-18"
                          className="w-full text-xs macpaw-input px-3 py-2"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[var(--muted)] mb-1">
                          Дата редакції
                        </label>
                        <DateField
                          value={uploadDate}
                          onChange={setUploadDate}
                          ariaLabel="Дата редакції"
                          className="w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[var(--muted)] mb-1">
                          Назва документа (необов’язково)
                        </label>
                        <input
                          type="text"
                          value={uploadTitle}
                          onChange={(e) => setUploadTitle(e.target.value)}
                          placeholder="Закон України «Про ...»"
                          className="w-full text-xs macpaw-input px-3 py-2"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-medium text-[var(--muted)]">
                          Текст або HTML
                        </label>
                        <label className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:opacity-80 transition-opacity cursor-pointer">
                          <FileCode2 className="w-3.5 h-3.5" />
                          <span>Обрати файл (.html / .txt)</span>
                          <input
                            type="file"
                            accept=".html,.htm,.txt"
                            className="hidden"
                            onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null, 'edition')}
                          />
                        </label>
                      </div>
                      <textarea
                        rows={7}
                        value={uploadText}
                        onChange={(e) => {
                          setUploadText(e.target.value);
                          setUploadSource('text_paste');
                        }}
                        placeholder="Стаття 1. ..."
                        className="w-full text-sm macpaw-input p-3 leading-relaxed"
                      />
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingEdition || !uploadText.trim()}
                        onClick={handleSaveEdition}
                        className="h-10 px-5 text-[13px] font-semibold macpaw-btn-primary disabled:opacity-40 rounded-full cursor-pointer"
                      >
                        {savingEdition ? 'Зберігаємо...' : 'Зберегти редакцію'}
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      ) : (
        /* Quick comparison without DB: paste or pick two files, same footer as the lists */
        <div className="macpaw-card p-5 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(
              [
                ['Було', quickOldText, setQuickOldText, 'quickOld'],
                ['Стало', quickNewText, setQuickNewText, 'quickNew'],
              ] as const
            ).map(([label, value, setValue, target]) => (
              <div key={label} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">{label}</span>
                  <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] text-xs font-medium text-[var(--text)] transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Файл
                    <input
                      type="file"
                      accept=".html,.htm,.txt"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null, target)}
                    />
                  </label>
                </div>
                <textarea
                  rows={12}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="Вставте текст редакції"
                  className="w-full text-sm macpaw-input p-4 leading-relaxed rounded-2xl"
                />
              </div>
            ))}
          </div>
          {compareError && (
            <p className="rounded-2xl bg-[var(--fill-1)] px-4 py-3 text-[13px] text-[var(--badge-high-text)]">{compareError}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] text-[var(--muted)]">Нічого не зберігається</span>
            <button
              type="button"
              disabled={runningCompare || !quickOldText.trim() || !quickNewText.trim()}
              onClick={handleQuickCompare}
              className="macpaw-btn-primary inline-flex items-center gap-1.5 h-10 px-5 text-[13px] font-semibold rounded-full whitespace-nowrap cursor-pointer disabled:opacity-40"
            >
              <Play className="w-4 h-4" />
              <span>{runningCompare ? 'Порівнюємо...' : 'Показати, що змінилось'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
