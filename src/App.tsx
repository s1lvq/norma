/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { planAtLeast } from './core/plans.ts';
import { API_BASE, apiFetch } from './utils/apiBase.ts';
import { PlanGate } from './components/PlanGate.tsx';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  GitCompareArrows,
  FolderKanban,
  Bell,
  SlidersHorizontal,
  Search,
  X,
  ChevronDown,
  RotateCcw,
  FileText,
  Columns2,
  Download,
  ScrollText,
  Settings2,
  UserRound,
  Users,
  LogOut,
  LogIn,
} from 'lucide-react';
import { formatUaDate } from './utils/dateFormat.ts';
import type {
  ActTree,
  ChangeRecord,
  ComparisonSummaryRecord,
  DictionaryConfig,
  DigestResult,
  DocumentRecord,
  InternalDocumentRecord,
  MatchPair,
  MethodParams,
  NotificationRecord,
  UserRecord,
} from './core/types.ts';
import { DEFAULT_DICTIONARIES, DEFAULT_METHOD_PARAMS } from './core/morphology.ts';
import { DigestView } from './components/DigestView.tsx';
import { ChangesRegistryView, type QuickImpactFilter } from './components/ChangesRegistryView.tsx';
import { ComparisonOverview } from './components/ComparisonOverview.tsx';
import { ComparisonSwitcher, HamburgerMorphIcon, MobileDrawer, Sidebar } from './components/AppNavigation.tsx';
import { PageHeader, PageHeaderSlots } from './components/PageHeader.tsx';
import { AccountView, planStatusLabel } from './components/AccountView.tsx';
import { ParallelStructureView, type DiffViewMode } from './components/ParallelStructureView.tsx';
import { EditionAcquisitionView } from './components/EditionAcquisitionView.tsx';
import { InternalRegisterView } from './components/InternalRegisterView.tsx';
import { MonitoringView } from './components/MonitoringView.tsx';
import { HistoryAndConfigView } from './components/HistoryAndConfigView.tsx';
import { ChangeDetailDrawer } from './components/ChangeDetailDrawer.tsx';
import { GlassSelect } from './components/GlassSelect.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { HomeView } from './components/HomeView.tsx';
import { themeCounts, themeOf } from './core/themes.ts';
import { ThemeCord } from './components/ThemeCord.tsx';
import { AboutView } from './components/AboutView.tsx';
import { TeamView } from './components/TeamView.tsx';

type NavSection = 'home' | 'about' | 'workspace' | 'acquire' | 'register' | 'team' | 'monitoring' | 'history' | 'account';
type WorkspaceTab = 'registry' | 'digest' | 'parallel';
type ThemeMode = 'light' | 'dark';

interface FullComparisonPayload {
  summary: ComparisonSummaryRecord;
  oldTree: ActTree;
  newTree: ActTree;
  pairs: MatchPair[];
  changes: ChangeRecord[];
  digest: DigestResult;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof ScrollText }> = [
  { id: 'acquire', label: 'Порівняти редакції', icon: GitCompareArrows },
  { id: 'workspace', label: 'Огляд змін', icon: ScrollText },
  { id: 'register', label: 'Внутрішні документи', icon: FolderKanban },
  { id: 'monitoring', label: 'Моніторинг актів', icon: Bell },
];

const TEAM_NAV_ITEM = { id: 'team' as const, label: 'Команда', icon: Users };

function getInitialTheme(): ThemeMode {
  if (typeof document !== 'undefined') {
    if (
      document.documentElement.classList.contains('dark') ||
      document.documentElement.getAttribute('data-theme') === 'dark'
    ) {
      return 'dark';
    }
  }
  return 'light';
}

function normalizeSearchHaystack(s: string): string {
  return s.toLowerCase().replace(/[.,;:()«»]/g, ' ').replace(/\s+/g, ' ').trim();
}


export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [user, setUser] = useState<UserRecord | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [showAuthScreen, setShowAuthScreen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  // Password-reset links look like <app>/#reset=<token>; the hash never reaches any server.
  const [resetToken, setResetToken] = useState<string | null>(() => {
    const match = window.location.hash.match(/^#reset=([A-Za-z0-9_-]{20,200})$/);
    return match ? match[1] : null;
  });
  useEffect(() => {
    if (window.location.hash.startsWith('#reset=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const [navSection, setNavSection] = useState<NavSection>('home');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('registry');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerTitleEl, setHeaderTitleEl] = useState<HTMLElement | null>(null);
  const [headerActionsEl, setHeaderActionsEl] = useState<HTMLElement | null>(null);
  const [headerInset, setHeaderInset] = useState(21);
  // Act picked on the home page; the compare screen looks it up straight away.
  const [acquireQuery, setAcquireQuery] = useState<string | null>(null);
  useEffect(() => {
    if (navSection !== 'acquire') setAcquireQuery(null);
  }, [navSection]);
  const [navExpanded, setNavExpanded] = useState<boolean>(() => {
    try {
      return localStorage.getItem('norma_nav_expanded') === '1';
    } catch {
      return false;
    }
  });
  const toggleNavExpanded = () =>
    setNavExpanded((v) => {
      try {
        localStorage.setItem('norma_nav_expanded', v ? '0' : '1');
      } catch {
        // ignore
      }
      return !v;
    });

  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [comparisons, setComparisons] = useState<ComparisonSummaryRecord[]>([]);
  const [internalDocuments, setInternalDocuments] = useState<InternalDocumentRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [params, setParams] = useState<MethodParams>(DEFAULT_METHOD_PARAMS);
  const [dictionaries, setDictionaries] = useState<DictionaryConfig>(DEFAULT_DICTIONARIES);

  const [activePayload, setActivePayload] = useState<FullComparisonPayload | null>(null);
  const [loadingComparison, setLoadingComparison] = useState(true);
  const [selectedChange, setSelectedChange] = useState<ChangeRecord | null>(null);
  const [highlightedChangeId, setHighlightedChangeId] = useState<number | null>(null);

  // Unified Workspace Toolbar State
  const [quickFilter, setQuickFilter] = useState<QuickImpactFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState('all');
  // What the change is about (obligations, deadlines, who is covered…), see core/themes.ts
  const [themeFilter, setThemeFilter] = useState('all');
  const registrySearchRef = useRef<HTMLInputElement>(null);
  const [contentFilter, setContentFilter] = useState('all');
  const [effectFilter, setEffectFilter] = useState('all');
  const [digestDocFilter, setDigestDocFilter] = useState('all');
  const [diffViewMode, setDiffViewMode] = useState<DiffViewMode>('redline');
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [showServiceNotes, setShowServiceNotes] = useState(false);
  const [showHeaderNotes, setShowHeaderNotes] = useState(false);
  const [viewPopoverOpen, setViewPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!viewPopoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setViewPopoverOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewPopoverOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [viewPopoverOpen]);

  const applyTheme = useCallback((next: ThemeMode) => {
    setTheme(next);
    const root = document.documentElement;
    root.setAttribute('data-theme', next);
    if (next === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('norma_theme', next);
    } catch {
      // Ignore storage failures
    }
  }, []);

  const loadComparison = useCallback(async (id: number) => {
    setLoadingComparison(true);
    try {
      const res = await apiFetch(`${API_BASE}/api/comparisons/${id}`);
      if (res.ok) {
        const data: FullComparisonPayload = await res.json();
        setActivePayload(data);
        setSelectedChange(null);
      }
    } finally {
      setLoadingComparison(false);
    }
  }, []);

  const navItems = user?.group ? [...NAV_ITEMS, TEAM_NAV_ITEM] : NAV_ITEMS;
  const hasPaidPlan = user !== null && planAtLeast(user.subscription.plan, 'pro');
  const isGroupAdmin = user?.group?.memberRole === 'admin' && user.subscription.plan === 'team';

  const refreshMetadata = useCallback(async () => {
    const [docsRes, cmpRes, intRes, notifRes, cfgRes] = await Promise.all([
      apiFetch(API_BASE + '/api/documents'),
      apiFetch(API_BASE + '/api/comparisons'),
      apiFetch(API_BASE + '/api/internal-documents'),
      apiFetch(API_BASE + '/api/notifications'),
      apiFetch(API_BASE + '/api/config'),
    ]);
    const [docsJson, cmpJson, intJson, notifJson, cfgJson] = await Promise.all([
      docsRes.json(),
      cmpRes.json(),
      intRes.json(),
      notifRes.json(),
      cfgRes.json(),
    ]);
    setDocuments(docsJson.documents ?? []);
    setComparisons(cmpJson.comparisons ?? []);
    setInternalDocuments(intJson.internalDocuments ?? []);
    setNotifications(notifJson.notifications ?? []);
    if (cfgJson.params) setParams(cfgJson.params);
    if (cfgJson.dictionaries) setDictionaries(cfgJson.dictionaries);
    return (cmpJson.comparisons ?? []) as ComparisonSummaryRecord[];
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      const list = await refreshMetadata();
      if (list.length > 0) await loadComparison(list[0].id);
      else setLoadingComparison(false);
    } catch {
      setLoadingComparison(false);
    }
  }, [refreshMetadata, loadComparison]);

  useEffect(() => {
    apiFetch(API_BASE + '/api/auth/me')
      .then((r) => (r.ok ? r.json() : { user: null }))
      .then((data: { user: UserRecord | null }) => {
        setUser(data.user ?? null);
        if (data.user) void loadWorkspace();
      })
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, [loadWorkspace]);

  const handleAuthenticated = (nextUser: UserRecord, token: string) => {
    try {
      localStorage.setItem('norma_auth_token', token);
    } catch {
      // Ignore storage errors
    }
    setUser(nextUser);
    setShowAuthScreen(false);
    void loadWorkspace();
  };

  const openLogin = () => {
    setAuthInitialMode('login');
    setShowAuthScreen(true);
  };

  const handleLogout = async () => {
    let token: string | null = null;
    try {
      token = localStorage.getItem('norma_auth_token');
    } catch {
      token = null;
    }
    try {
      await apiFetch(API_BASE + '/api/auth/logout', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
    } catch {
      // Ignore network errors
    }
    try {
      localStorage.removeItem('norma_auth_token');
    } catch {
      // Ignore storage errors
    }
    setUser(null);
    setAuthInitialMode('login');
    setShowAuthScreen(true);
  };

  const unreadCount = notifications.filter((n) => !n.seen).length;

  const handleComparisonReady = async (id: number) => {
    await refreshMetadata();
    await loadComparison(id);
    setNavSection('workspace');
    setWorkspaceTab('registry');
  };

  const handleQuickComparisonReady = (payload: unknown) => {
    setActivePayload(payload as FullComparisonPayload);
    setSelectedChange(null);
    setNavSection('workspace');
    setWorkspaceTab('registry');
  };

  const handleJumpToParallel = (change: ChangeRecord) => {
    setHighlightedChangeId(change.id);
    setSelectedChange(null);
    setNavSection('workspace');
    setWorkspaceTab('parallel');
  };

  const allChanges = activePayload?.changes ?? [];

  const levelCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const c of allChanges) {
      if (c.level === 'висока') high++;
      else if (c.level === 'середня') medium++;
      else low++;
    }
    return { high, medium, low };
  }, [allChanges]);

  // changeId → ["Політика обробки ПД, п. 5.2", …]
  const affectedDocs = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const group of activePayload?.digest.reviewGroups ?? []) {
      for (const item of group.items) {
        for (const ch of item.changes) {
          const label = `${item.documentTitle}, ${item.clauseNo}`;
          const list = map.get(ch.changeId) ?? [];
          if (!list.includes(label)) list.push(label);
          map.set(ch.changeId, list);
        }
      }
    }
    return map;
  }, [activePayload]);

  const quickFilterCounts = useMemo(() => {
    let substantive = 0;
    let added = 0;
    let removed = 0;
    let modified = 0;
    let moved = 0;
    for (const c of allChanges) {
      if (c.level !== 'низька') substantive++;
      if (c.structType === 'додавання') added++;
      else if (c.structType === 'вилучення') removed++;
      else if (c.structType === 'переміщення' || c.structType === 'перенумерація') moved++;
      if (c.structType === 'без структурних змін' && c.oldFullText !== c.newFullText) modified++;
    }
    return {
      all: allChanges.length,
      substantive,
      added,
      removed,
      modified,
      moved,
    };
  }, [allChanges]);

  const availableContentTypes = useMemo(() => {
    const set = new Set<string>();
    for (const c of allChanges) {
      for (const ct of c.contentTypes) set.add(ct);
    }
    return Array.from(set);
  }, [allChanges]);

  const availableEffects = useMemo(() => {
    const set = new Set<string>();
    for (const c of allChanges) {
      if (c.legalEffect) set.add(c.legalEffect);
    }
    return Array.from(set);
  }, [allChanges]);

  const normalizedKeywords = useMemo(
    () =>
      normalizeSearchHaystack(searchQuery)
        .split(' ')
        .filter(Boolean),
    [searchQuery]
  );

  const filteredRegistryChanges = useMemo(() => {
    return allChanges.filter((c) => {
      if (quickFilter === 'substantive' && c.level === 'низька') return false;
      if (quickFilter === 'added' && c.structType !== 'додавання') return false;
      if (quickFilter === 'removed' && c.structType !== 'вилучення') return false;
      if (
        quickFilter === 'modified' &&
        !(c.structType === 'без структурних змін' && c.oldFullText !== c.newFullText)
      ) {
        return false;
      }
      if (
        quickFilter === 'moved' &&
        c.structType !== 'переміщення' &&
        c.structType !== 'перенумерація'
      ) {
        return false;
      }

      if (levelFilter !== 'all' && c.level !== levelFilter) return false;
      if (themeFilter !== 'all' && themeOf(c).id !== themeFilter) return false;
      if (contentFilter !== 'all' && !c.contentTypes.includes(contentFilter)) return false;
      if (effectFilter !== 'all' && (c.legalEffect || 'Уточнення норми') !== effectFilter) return false;

      if (normalizedKeywords.length > 0) {
        const rawHay = [
          c.oldPath,
          c.newPath,
          c.contextPath ?? '',
          c.headline ?? '',
          c.legalEffect ?? '',
          (c.affectedActors ?? []).join(' '),
          c.oldLabel ?? '',
          c.newLabel ?? '',
          c.nodeType,
          c.structType,
          c.contentTypes.join(' '),
          c.explanation,
          c.triggeredRuleDetails.join(' '),
          c.oldFullText,
          c.newFullText,
          ...c.fragments.map((f) => `${f.oldText} ${f.newText}`),
        ].join(' ');
        const hayLower = rawHay.toLowerCase();
        const hayNorm = normalizeSearchHaystack(rawHay);
        for (const kw of normalizedKeywords) {
          if (!hayLower.includes(kw) && !hayNorm.includes(kw)) return false;
        }
      }
      return true;
    });
  }, [allChanges, quickFilter, levelFilter, themeFilter, contentFilter, effectFilter, normalizedKeywords]);
  const registryThemes = useMemo(() => themeCounts(allChanges), [allChanges]);

  // ⌘K / Ctrl+K jumps to the search above the list
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && registrySearchRef.current) {
        e.preventDefault();
        registrySearchRef.current.focus();
        registrySearchRef.current.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const activeAdvancedFilterCount =
    (quickFilter !== 'all' ? 1 : 0) +
    (contentFilter !== 'all' ? 1 : 0) +
    (effectFilter !== 'all' ? 1 : 0);

  const resetAllRegistryFilters = () => {
    setQuickFilter('all');
    setLevelFilter('all');
    setThemeFilter('all');
    setContentFilter('all');
    setEffectFilter('all');
    setSearchQuery('');
  };

  const handleExport = async (format: 'html' | 'csv' | 'json') => {
    if (!activePayload || activePayload.summary.id <= 0) return;
    // Вікно відкривається синхронно в обробнику кліку, інакше блокувальник спливаючих вікон його заблокує.
    const reportWindow = format === 'html' ? window.open('', '_blank') : null;
    // Запит із токеном: звіт для авторизованого користувача містить дайджест за внутрішніми документами.
    const res = await apiFetch(`${API_BASE}/api/comparisons/${activePayload.summary.id}/export?format=${format}`);
    if (!res.ok) {
      reportWindow?.close();
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    if (reportWindow) {
      reportWindow.location.href = url;
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = `norma-report-${activePayload.summary.radaId}.${format}`;
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const summary = activePayload?.summary ?? null;
  const headerNotesTotal = activePayload
    ? activePayload.oldTree.headerNotes.length + activePayload.newTree.headerNotes.length
    : 0;

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[var(--canvas)] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-[var(--card-border)] border-t-[var(--accent)] animate-spin" />
      </div>
    );
  }

  if (resetToken || showAuthScreen || !user) {
    return (
      <MotionConfig reducedMotion="user">
        <AuthScreen
          theme={theme}
          onToggleTheme={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
          onAuthenticated={handleAuthenticated}
          initialMode={authInitialMode}
          resetToken={resetToken}
          onResetHandled={() => {
            setResetToken(null);
            // All sessions were revoked on the server, so drop the local one too.
            try {
              localStorage.removeItem('norma_auth_token');
            } catch {
              // Ignore storage errors
            }
            setUser(null);
            setShowAuthScreen(true);
          }}
        />
      </MotionConfig>
    );
  }

  const settingsItems = [
    { id: 'account', label: user ? 'Кабінет і підписка' : 'Кабінет', icon: UserRound, onSelect: () => setNavSection('account') },
    { id: 'history', label: 'Історія порівнянь', icon: Settings2, onSelect: () => setNavSection('history') },
    user
      ? { id: 'logout', label: 'Вийти з акаунта', icon: LogOut, danger: true, onSelect: () => void handleLogout() }
      : { id: 'login', label: 'Увійти', icon: LogIn, onSelect: openLogin },
  ];
  const settingsActive = navSection === 'account' || navSection === 'history';

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen lg:h-screen lg:overflow-hidden bg-[var(--canvas)] text-[var(--text)] flex lg:p-4 lg:gap-4 overflow-x-clip">
        <Sidebar
          items={navItems}
          active={navSection === 'about' ? 'home' : navSection}
          onNavigate={setNavSection}
          onHome={() => setNavSection('home')}
          badges={{ monitoring: unreadCount }}
          user={user}
          planLabel={planStatusLabel(user)}
          onAccount={() => setNavSection('account')}
          onLogin={openLogin}
          settingsItems={settingsItems}
          settingsActive={settingsActive}
          expanded={navExpanded}
          onToggleExpanded={toggleNavExpanded}
          theme={theme}
          onToggleTheme={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
        />

        <MobileDrawer
          open={mobileMenuOpen}
          onClose={() => setMobileMenuOpen(false)}
          items={navItems}
          active={navSection === 'about' ? 'home' : navSection}
          onNavigate={setNavSection}
          onHome={() => setNavSection('home')}
          badges={{ monitoring: unreadCount }}
          user={user}
          planLabel={planStatusLabel(user)}
          onAccount={() => setNavSection('account')}
          onLogin={openLogin}
          settingsItems={settingsItems}
          theme={theme}
          onToggleTheme={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
        />

        {/* Main Content Shell */}
        <PageHeaderSlots.Provider value={{ title: headerTitleEl, actions: headerActionsEl, setInset: setHeaderInset }}>
        <div className="flex-1 min-w-0 flex flex-col gap-4 p-2.5 sm:p-4 lg:p-0 lg:h-full lg:overflow-y-auto lg:overflow-x-hidden lg:rounded-[20px] lg:[scrollbar-gutter:stable]">
          {/* Top bar: each section puts its title (left) and controls (right) here via <PageHeader> */}
          <header
            style={{ ['--ph-inset' as string]: `${headerInset}px` }}
            className={`relative z-30 min-h-12 lg:h-[66px] ${navSection === 'home' || navSection === 'about' || (navSection === 'workspace' && activePayload) ? 'lg:hidden' : ''} pl-[calc(var(--ph-inset)+2px)] sm:pl-[calc(var(--ph-inset)+4px)] pr-16 sm:pr-[72px] pt-3 lg:pt-0 flex flex-wrap items-start lg:items-center justify-between gap-x-4 gap-y-2 shrink-0`}
          >
            <div className="flex flex-1 items-start gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden shrink-0 h-[1.25em] w-[calc(18px+0.75rem)] -ml-1 -mr-2 inline-flex items-center justify-center rounded-lg text-lg sm:text-xl text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-1)] cursor-pointer"
                aria-label="Відкрити меню"
              >
                <HamburgerMorphIcon isOpen={false} />
              </button>
              <div ref={setHeaderTitleEl} className="min-w-0 flex-1" />
            </div>
            <div ref={setHeaderActionsEl} className="flex flex-wrap items-center justify-end gap-2 min-w-0" />
          </header>

          {/* Scrollable Workspace */}
          <main className={`flex-1 px-0.5 sm:px-1 ${navSection === 'home' ? 'pb-4 lg:pb-0 flex flex-col' : 'pb-10'}`}>
            <div className={`w-full ${navSection === 'home' ? 'flex-1 flex flex-col' : ''}`}>
              <AnimatePresence mode="wait">
                {navSection === 'home' && (
                  <motion.div
                    key="section-home"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="flex-1 flex flex-col"
                  >
                    <HomeView
                      user={user}
                      comparisons={comparisons}
                      notifications={notifications}
                      onFindEdition={() => setNavSection('acquire')}
                      onCompare={() => setNavSection('acquire')}
                      onHistory={() => setNavSection('history')}
                      onMonitoring={() => setNavSection('monitoring')}
                      onAbout={() => setNavSection('about')}
                      onCompareAct={(radaId) => {
                        setAcquireQuery(radaId);
                        setNavSection('acquire');
                      }}
                      onOpenComparison={(cmpId) => {
                        void loadComparison(cmpId);
                        setNavSection('workspace');
                        setWorkspaceTab('registry');
                      }}
                    />
                  </motion.div>
                )}

                {navSection === 'about' && (
                  <motion.div
                    key="section-about"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <AboutView onBack={() => setNavSection('home')} onStart={() => setNavSection('acquire')} />
                  </motion.div>
                )}

                {navSection === 'workspace' && (
                  <motion.div
                    key="section-workspace"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="space-y-4"
                  >
                    {!activePayload && <PageHeader title="Огляд змін" inset={33} />}
                    {loadingComparison ? (
                      <div className="space-y-4" aria-busy="true" aria-label="Завантаження аналізу">
                        <div className="h-8 w-96 max-w-full rounded-xl bg-[var(--fill-3)] animate-pulse" />
                        <div className="macpaw-card h-13 rounded-[16px] animate-pulse" />
                        <div className="macpaw-card h-24 rounded-[16px] animate-pulse" />
                        <div className="macpaw-card h-56 rounded-[16px] animate-pulse" />
                      </div>
                    ) : !activePayload ? (
                      <div className="macpaw-card p-12 text-center space-y-4">
                        <div className="w-12 h-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center mx-auto">
                          <GitCompareArrows className="w-6 h-6" />
                        </div>
                        <div className="space-y-1">
                          <h2 className="text-lg font-bold text-[var(--text)]">
                            Готові до першого порівняння
                          </h2>
                          <p className="text-sm text-[var(--muted)] max-w-md mx-auto">
                            Оберіть дві редакції, а ми розкладемо зміни по поличках.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setNavSection('acquire')}
                          className="macpaw-btn-primary px-5 py-2.5 text-xs font-semibold rounded-full whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Порівняти редакції
                        </button>
                      </div>
                    ) : (
                      <>
                        <ComparisonOverview
                          summary={activePayload.summary}
                          digest={activePayload.digest}
                          actions={
                            comparisons.length > 0 ? (
                              <ComparisonSwitcher
                                comparisons={comparisons}
                                active={summary}
                                onOpen={(id) => void loadComparison(id)}
                                onNew={() => setNavSection('acquire')}
                              />
                            ) : undefined
                          }
                          tabs={
                            <div role="tablist" aria-label="Розділи огляду" className="flex gap-6 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                              {[
                                { id: 'registry' as const, label: 'Зміни', count: activePayload.changes.length as number | null },
                                {
                                  id: 'digest' as const,
                                  label: 'Вплив на документи',
                                  count: activePayload.digest.flaggedCount as number | null,
                                },
                                { id: 'parallel' as const, label: 'Повний текст', count: null as number | null },
                              ].map((tab) => {
                                const active = workspaceTab === tab.id;
                                return (
                                  <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    onClick={() => {
                                      setWorkspaceTab(tab.id);
                                      setViewPopoverOpen(false);
                                    }}
                                    className={`relative py-3 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                                      active ? 'text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)]'
                                    }`}
                                  >
                                    {tab.label}
                                    {tab.count !== null && (
                                      <span className="ml-1.5 tabular-nums text-[var(--muted-2)]">{tab.count}</span>
                                    )}
                                    {active && (
                                      <motion.span
                                        layoutId="workspace-tab-underline"
                                        transition={{ type: 'spring', stiffness: 460, damping: 38 }}
                                        className="absolute left-0 right-0 -bottom-px h-[2px] rounded-full bg-[var(--text)]"
                                      />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          }
                        />

                        {/* Toolbar: search + filters, then groups */}
                        <div className="md:sticky md:top-4 lg:top-0 z-20 macpaw-chrome rounded-[24px] px-3 py-3 space-y-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex flex-1 flex-wrap items-center gap-2">
                              {workspaceTab === 'registry' && (
                                <div className="relative flex-1 min-w-0">
                                  <Search
                                    className="w-4 h-4 text-[var(--muted-2)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                                    aria-hidden="true"
                                  />
                                  <input
                                    ref={registrySearchRef}
                                    type="search"
                                    aria-label="Пошук у змінах"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') {
                                        setSearchQuery('');
                                        (e.target as HTMLInputElement).blur();
                                      }
                                    }}
                                    placeholder="Шукати: слово, суб’єкт або «ст. 25»"
                                    className="w-full h-11 pl-11 pr-24 text-[14px] macpaw-input rounded-full [&::-webkit-search-cancel-button]:hidden"
                                  />
                                  <span className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                    {searchQuery ? (
                                      <>
                                        <span className="text-[12px] tabular-nums text-[var(--muted)]">
                                          {filteredRegistryChanges.length}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setSearchQuery('')}
                                          aria-label="Очистити пошук"
                                          className="w-7 h-7 rounded-full grid place-items-center text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-2)] cursor-pointer"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    ) : (
                                      <kbd className="font-[inherit] text-[11px] font-medium text-[var(--muted)] bg-[var(--fill-2)] rounded-[7px] px-1.5 py-0.5">
                                        ⌘K
                                      </kbd>
                                    )}
                                  </span>
                                </div>
                              )}

                              {workspaceTab === 'digest' && (
                                <>
                                  <GlassSelect
                                    ariaLabel="Фільтр за документом"
                                    value={digestDocFilter}
                                    onChange={(val) => setDigestDocFilter(val)}
                                    options={[
                                      {
                                        value: 'all',
                                        label: `Усі документи (${activePayload.digest.reviewGroups.length})`,
                                      },
                                      ...activePayload.digest.reviewGroups.map((g) => ({
                                        value: String(g.documentId),
                                        label: g.documentTitle,
                                      })),
                                    ]}
                                    className="w-56 text-xs"
                                  />
                                  {activePayload.summary.id > 0 && (
                                    <div className="inline-flex items-center gap-1.5">
                                      {(['html', 'csv', 'json'] as const).map((fmt) => (
                                        <button
                                          key={fmt}
                                          type="button"
                                          onClick={() => handleExport(fmt)}
                                          className="macpaw-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap shrink-0 cursor-pointer uppercase"
                                        >
                                          <Download className="w-3 h-3" />
                                          <span>{fmt}</span>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </>
                              )}

                              {workspaceTab === 'parallel' && (
                                <>
                                  <div
                                    role="group"
                                    aria-label="Вигляд diff"
                                    className="inline-flex p-1 macpaw-segment rounded-[12px] gap-1"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setDiffViewMode('redline')}
                                      className={`relative inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-[9px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                        diffViewMode === 'redline'
                                          ? 'text-[var(--text)]'
                                          : 'text-[var(--muted)] hover:text-[var(--text)]'
                                      }`}
                                    >
                                      {diffViewMode === 'redline' && (
                                        <motion.span
                                          layoutId="diff-view-pill"
                                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                                          className="absolute inset-0 macpaw-segment-active"
                                        />
                                      )}
                                      <FileText className="w-3.5 h-3.5 relative z-10" />
                                      <span className="relative z-10">Зведений текст</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDiffViewMode('parallel')}
                                      className={`relative inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-[9px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                        diffViewMode === 'parallel'
                                          ? 'text-[var(--text)]'
                                          : 'text-[var(--muted)] hover:text-[var(--text)]'
                                      }`}
                                    >
                                      {diffViewMode === 'parallel' && (
                                        <motion.span
                                          layoutId="diff-view-pill"
                                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                                          className="absolute inset-0 macpaw-segment-active"
                                        />
                                      )}
                                      <Columns2 className="w-3.5 h-3.5 relative z-10" />
                                      <span className="relative z-10">Поруч (Split)</span>
                                    </button>
                                  </div>

                                  <div ref={popoverRef} className="relative">
                                    <button
                                      type="button"
                                      onClick={() => setViewPopoverOpen((v) => !v)}
                                      aria-expanded={viewPopoverOpen}
                                      className="macpaw-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      <span>Вигляд</span>
                                      <ChevronDown
                                        className={`w-3.5 h-3.5 transition-transform ${
                                          viewPopoverOpen ? 'rotate-180' : ''
                                        }`}
                                      />
                                    </button>

                                    <AnimatePresence>
                                      {viewPopoverOpen && (
                                        <motion.div
                                          initial={{ opacity: 0, y: -4, scale: 0.98 }}
                                          animate={{ opacity: 1, y: 0, scale: 1 }}
                                          exit={{ opacity: 0, y: -4, scale: 0.98 }}
                                          transition={{ duration: 0.16, ease: 'easeOut' }}
                                          className="absolute right-0 mt-2 w-72 macpaw-popover p-3.5 space-y-2.5 z-40"
                                        >
                                          <label className="flex items-center gap-2.5 text-xs text-[var(--text)] cursor-pointer select-none">
                                            <input
                                              type="checkbox"
                                              checked={!showUnchanged}
                                              onChange={(e) => setShowUnchanged(!e.target.checked)}
                                              className="rounded border-[var(--border-hover)] accent-[var(--accent)]"
                                            />
                                            <span>Тільки змінені норми</span>
                                          </label>

                                          {headerNotesTotal > 0 && (
                                            <label className="flex items-center justify-between gap-2.5 text-xs text-[var(--text)] cursor-pointer select-none">
                                              <span className="flex items-center gap-2.5">
                                                <input
                                                  type="checkbox"
                                                  checked={showHeaderNotes}
                                                  onChange={(e) => setShowHeaderNotes(e.target.checked)}
                                                  className="rounded border-[var(--border-hover)] accent-[var(--accent)]"
                                                />
                                                <span>Службова шапка документа</span>
                                              </span>
                                              <span className="tabular-nums text-[11px] text-[var(--muted)]">
                                                {headerNotesTotal}
                                              </span>
                                            </label>
                                          )}

                                          <label className="flex items-center gap-2.5 text-xs text-[var(--text)] cursor-pointer select-none">
                                            <input
                                              type="checkbox"
                                              checked={showServiceNotes}
                                              onChange={(e) => setShowServiceNotes(e.target.checked)}
                                              className="rounded border-[var(--border-hover)] accent-[var(--accent)]"
                                            />
                                            <span>Примітки редакцій до норм</span>
                                          </label>
                                        </motion.div>
                                      )}
                                    </AnimatePresence>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Row 2: groups (list) or change types (full text) */}
                          {(workspaceTab === 'registry' || workspaceTab === 'parallel') && (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                                {(workspaceTab === 'registry'
                                  ? [
                                      { id: 'all', label: 'Усі', count: allChanges.length, dot: '' },
                                      ...registryThemes.map((t) => ({ id: t.id, label: t.label, count: t.count, dot: '' })),
                                    ]
                                  : [
                                      { id: 'all', label: 'Усі', count: quickFilterCounts.all, dot: '' },
                                      { id: 'added', label: 'Нові норми', count: quickFilterCounts.added, dot: '' },
                                      { id: 'removed', label: 'Скасовані', count: quickFilterCounts.removed, dot: '' },
                                      { id: 'modified', label: 'Змінений текст', count: quickFilterCounts.modified, dot: '' },
                                      { id: 'moved', label: 'Перенумерація', count: quickFilterCounts.moved, dot: '' },
                                    ].filter((chip) => chip.id === 'all' || chip.count > 0 || quickFilter === chip.id)
                                ).map((chip) => {
                                  const active =
                                    workspaceTab === 'registry' ? themeFilter === chip.id : quickFilter === chip.id;
                                  return (
                                    <button
                                      key={chip.id}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() =>
                                        workspaceTab === 'registry'
                                          ? setThemeFilter(chip.id)
                                          : setQuickFilter(chip.id as QuickImpactFilter)
                                      }
                                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                        active
                                          ? 'macpaw-btn-primary'
                                          : 'bg-[var(--fill-1)] text-[var(--text-2)] dark:text-[var(--text)] hover:bg-[var(--fill-2)]'
                                      }`}
                                    >
                                      {chip.dot && <span className={`w-1.5 h-1.5 rounded-full ${chip.dot}`} aria-hidden="true" />}
                                      <span>{chip.label}</span>
                                      <span className="tabular-nums text-[11px] opacity-60">{chip.count}</span>
                                    </button>
                                  );
                                })}
                              </div>

                              {workspaceTab === 'registry' &&
                                filteredRegistryChanges.length !== allChanges.length && (
                                  <span className="inline-flex items-center gap-3 text-xs text-[var(--muted)] shrink-0">
                                    <span className="tabular-nums">
                                      Показано <strong className="text-[var(--text)]">{filteredRegistryChanges.length}</strong> з{' '}
                                      {allChanges.length}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={resetAllRegistryFilters}
                                      className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      Скинути
                                    </button>
                                  </span>
                                )}
                            </div>
                          )}
                        </div>

                        {/* Active Workspace Tab Content */}
                        <AnimatePresence mode="wait">
                          {workspaceTab === 'registry' && (
                            <motion.div
                              key="tab-registry"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                            >
                              <ChangesRegistryView
                                changes={filteredRegistryChanges}
                                search={searchQuery}
                                onSelectChange={(c) => setSelectedChange(c)}
                                onResetFilters={resetAllRegistryFilters}
                                affectedDocs={affectedDocs}
                              />
                            </motion.div>
                          )}

                          {workspaceTab === 'digest' && (
                            <motion.div
                              key="tab-digest"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                            >
                              <DigestView
                                actCode={activePayload.summary.radaId}
                                digest={activePayload.digest}
                                changes={activePayload.changes}
                                docFilter={digestDocFilter}
                                onSelectChange={(c) => setSelectedChange(c)}
                                onGoToRegister={() => setNavSection('register')}
                              />
                            </motion.div>
                          )}

                          {workspaceTab === 'parallel' && (
                            <motion.div
                              key="tab-parallel"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                            >
                              <ParallelStructureView
                                oldTree={activePayload.oldTree}
                                newTree={activePayload.newTree}
                                oldEdDate={formatUaDate(activePayload.summary.oldEdDate)}
                                newEdDate={formatUaDate(activePayload.summary.newEdDate)}
                                pairs={activePayload.pairs}
                                changes={activePayload.changes}
                                viewMode={diffViewMode}
                                impactFilter={quickFilter}
                                showUnchanged={showUnchanged}
                                showServiceNotes={showServiceNotes}
                                showHeaderNotes={showHeaderNotes}
                                highlightedChangeId={highlightedChangeId}
                                onSelectChange={(c) => setSelectedChange(c)}
                              />
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </>
                    )}
                  </motion.div>
                )}

                {navSection === 'acquire' && (
                  <motion.div
                    key="section-acquire"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <EditionAcquisitionView
                      documents={documents}
                      onComparisonReady={handleComparisonReady}
                      onQuickComparisonReady={handleQuickComparisonReady}
                      onDocumentsUpdated={() => void refreshMetadata()}
                      initialQuery={acquireQuery}
                    />
                  </motion.div>
                )}

                {navSection === 'register' && (
                  <motion.div
                    key="section-register"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {hasPaidPlan ? (
                      <InternalRegisterView
                      canShareWithGroup={isGroupAdmin}
                      internalDocuments={internalDocuments}
                      documents={documents}
                      comparisons={comparisons}
                      activeSummary={activePayload?.summary ?? null}
                      onSelectChange={(c) => setSelectedChange(c)}
                      digest={activePayload?.digest ?? null}
                      comparisonLabel={
                        activePayload
                          ? `«${activePayload.summary.documentTitle}» (${formatUaDate(activePayload.summary.oldEdDate)} ⇄ ${formatUaDate(activePayload.summary.newEdDate)})`
                          : null
                      }
                      onRefresh={() => {
                        void refreshMetadata().then(() => {
                          if (activePayload && activePayload.summary.id > 0) {
                            void loadComparison(activePayload.summary.id);
                          }
                        });
                      }}
                    />
                    ) : (
                      <PlanGate
                        title="Внутрішні документи"
                        benefit="Реєстр внутрішніх документів і перевірка їх відповідності змінам законів — на тарифах Pro та «Команда»."
                        signedIn={Boolean(user)}
                        onOpenAccount={() => setNavSection('account')}
                        onLogin={openLogin}
                      />
                    )}
                  </motion.div>
                )}

                {navSection === 'team' && user?.group && (
                  <motion.div
                    key="team"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <TeamView
                      user={user}
                      internalDocuments={internalDocuments}
                      documents={documents}
                      onOpenRegister={() => setNavSection('register')}
                      onOpenMonitoring={() => setNavSection('monitoring')}
                    />
                  </motion.div>
                )}

                {navSection === 'monitoring' && (
                  <motion.div
                    key="section-monitoring"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {hasPaidPlan ? (
                      <MonitoringView
                      groupRole={user?.group?.memberRole ?? null}
                      documents={documents}
                      notifications={notifications}
                      onRefreshAll={() => void refreshMetadata()}
                      onDocumentDeleted={(deletedDocId) => {
                        void refreshMetadata().then((list) => {
                          if (activePayload?.summary.documentId === deletedDocId) {
                            if (list.length > 0) {
                              void loadComparison(list[0].id);
                            } else {
                              setActivePayload(null);
                              setSelectedChange(null);
                            }
                          }
                        });
                      }}
                      onOpenComparison={(cmpId) => {
                        void loadComparison(cmpId);
                        setNavSection('workspace');
                        setWorkspaceTab('registry');
                      }}
                    />
                    ) : (
                      <PlanGate
                        title="Моніторинг актів"
                        benefit="Моніторинг нових редакцій і сповіщення про них — на тарифах Pro та «Команда»."
                        signedIn={Boolean(user)}
                        onOpenAccount={() => setNavSection('account')}
                        onLogin={openLogin}
                      />
                    )}
                  </motion.div>
                )}

                {navSection === 'history' && (
                  <motion.div
                    key="section-history"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <PageHeader title="Історія порівнянь" inset={17} />
                    <HistoryAndConfigView
                      comparisons={comparisons}
                      activeComparisonId={activePayload?.summary.id ?? null}
                      params={params}
                      dictionaries={dictionaries}
                      onOpenComparison={(cmpId) => {
                        void loadComparison(cmpId);
                        setNavSection('workspace');
                        setWorkspaceTab('registry');
                      }}
                      onConfigSaved={(p, d) => {
                        setParams(p);
                        setDictionaries(d);
                      }}
                    />
                  </motion.div>
                )}

                {navSection === 'account' && (
                  <motion.div
                    key="section-account"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {user ? (
                      <AccountView user={user} onUserUpdated={setUser} onLogout={() => void handleLogout()} />
                    ) : (
                      <div className="macpaw-card px-6 py-12 text-center max-w-xl">
                        <PageHeader title="Кабінет" />
                        <h2 className="text-[15px] font-semibold">Кабінет доступний після входу</h2>
                        <p className="mt-1 text-sm text-[var(--muted)]">Увійдіть, щоб керувати профілем і підпискою.</p>
                        <button
                          type="button"
                          onClick={openLogin}
                          className="mt-4 macpaw-btn-primary px-5 py-2.5 text-[13px] font-semibold rounded-full cursor-pointer"
                        >
                          Увійти
                        </button>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </main>
        </div>
        </PageHeaderSlots.Provider>

        {/* Theme switch: a lamp hanging in the top-right corner of the page */}
        <div className="fixed top-0 right-3 sm:right-5 z-40">
          <ThemeCord theme={theme} onToggle={() => applyTheme(theme === 'dark' ? 'light' : 'dark')} />
        </div>

        {/* Wide Right-hand Slide-Over Change Inspection Drawer */}
        <ChangeDetailDrawer
          change={selectedChange}
          changes={workspaceTab === 'registry' ? filteredRegistryChanges : allChanges}
          oldEdDate={activePayload ? formatUaDate(activePayload.summary.oldEdDate) : 'Стара'}
          newEdDate={activePayload ? formatUaDate(activePayload.summary.newEdDate) : 'Нова'}
          onClose={() => setSelectedChange(null)}
          onSelectChange={(c) => setSelectedChange(c)}
          onJumpToParallel={handleJumpToParallel}
        />
      </div>
    </MotionConfig>
  );
}
