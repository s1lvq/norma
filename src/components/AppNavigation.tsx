import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  History,
  Plus,
  Settings,
  User,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ComparisonSummaryRecord, UserRecord } from '../core/types.ts';
import { formatUaDateShort } from '../utils/dateFormat.ts';
import { NormaWordmark } from './NormaLogo.tsx';
import { UserAvatar } from './UserAvatar.tsx';
import { plural } from './ComparisonOverview.tsx';

export interface NavItem<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
}

export function shortTitle(title: string): string {
  return title.replace(/^Закон України\s*/i, '').replace(/^«|»$/g, '');
}

export function dateRange(c: ComparisonSummaryRecord): string {
  const sameYear = c.oldEdDate.slice(0, 4) === c.newEdDate.slice(0, 4);
  return `${formatUaDateShort(c.oldEdDate, !sameYear)} → ${formatUaDateShort(c.newEdDate)}`;
}

function importantLabel(c: ComparisonSummaryRecord): { text: string; strong: boolean } {
  const { highCount, mediumCount } = c.stats;
  if (highCount > 0) return { text: `${highCount} ${plural(highCount, ['важлива', 'важливі', 'важливих'])}`, strong: true };
  if (mediumCount > 0) return { text: `${mediumCount} ${plural(mediumCount, ['уточнення', 'уточнення', 'уточнень'])}`, strong: false };
  return { text: 'лише технічні', strong: false };
}

/** Three lines when closed, a cross when open. */
export function HamburgerMorphIcon({ isOpen }: { isOpen: boolean }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className="w-[18px] h-[18px]" aria-hidden="true">
      <motion.g
        initial={false}
        animate={{
          y: isOpen ? 0 : -4.25,
          rotate: isOpen ? 45 : 0,
        }}
        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        style={{ transformOrigin: '10px 10px' }}
      >
        <line
          x1="3.5"
          y1="10"
          x2="16.5"
          y2="10"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </motion.g>
      <motion.g
        initial={false}
        animate={{
          opacity: isOpen ? 0 : 1,
          scaleX: isOpen ? 0.25 : 1,
        }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        style={{ transformOrigin: '10px 10px' }}
      >
        <line
          x1="3.5"
          y1="10"
          x2="16.5"
          y2="10"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </motion.g>
      <motion.g
        initial={false}
        animate={{
          y: isOpen ? 0 : 4.25,
          rotate: isOpen ? -45 : 0,
        }}
        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        style={{ transformOrigin: '10px 10px' }}
      >
        <line
          x1="3.5"
          y1="10"
          x2="16.5"
          y2="10"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </motion.g>
    </svg>
  );
}

/* ---------- Sidebar: user on top, sections, settings menu, logo + theme at the bottom ---------- */

export interface SettingsMenuItem {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  danger?: boolean;
}

interface SidebarProps<T extends string> {
  items: NavItem<T>[];
  active: T;
  onNavigate: (id: T) => void;
  onHome: () => void;
  badges: Partial<Record<T, number>>;
  user: UserRecord | null;
  planLabel: string;
  onAccount: () => void;
  onLogin: () => void;
  settingsItems: SettingsMenuItem[];
  settingsActive: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

function Tooltip({ label, hidden }: { label: string; hidden: boolean }) {
  if (hidden) return null;
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-3 z-50 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium bg-[var(--cta-bg)] text-[var(--cta-text)] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 transition-all duration-150"
    >
      {label}
    </span>
  );
}

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

export function Sidebar<T extends string>({
  items,
  active,
  onNavigate,
  onHome,
  badges,
  user,
  planLabel,
  onAccount,
  onLogin,
  settingsItems,
  settingsActive,
  expanded,
  onToggleExpanded,
  theme,
  onToggleTheme,
}: SidebarProps<T>) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useDismiss(menuOpen, () => setMenuOpen(false));

  const rowBase =
    'group relative h-10 flex items-center rounded-xl transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-indigo-soft)]';
  const rowShape = expanded ? 'w-full px-3 gap-3' : 'w-10 justify-center';
  const idle = 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-1)]';

  return (
    <motion.aside
      aria-label="Основна навігація"
      initial={false}
      animate={{ width: expanded ? 248 : 64 }}
      transition={{ type: 'spring', stiffness: 420, damping: 40 }}
      className="hidden lg:flex sticky top-4 h-[calc(100vh-2rem)] shrink-0 flex-col py-3 macpaw-sidebar z-40"
    >
      {/* Expanded: logo goes home + X collapses; Collapsed: expand button only */}
      {expanded ? (
        <div className="px-2 pb-3 mb-3 border-b border-[var(--line)] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onHome}
            aria-label="На головну"
            aria-current={active === ('home' as T) ? 'page' : undefined}
            title="На головну"
            className={`inline-flex items-center gap-2.5 h-10 rounded-xl pl-1.5 pr-3 transition-colors cursor-pointer ${
              active === ('home' as T) ? 'bg-[var(--fill-1)]' : 'hover:bg-[var(--fill-1)]'
            }`}
          >
            <NormaWordmark size={28} />
          </button>
          <button
            type="button"
            onClick={onToggleExpanded}
            aria-label="Згорнути панель"
            aria-expanded
            title="Згорнути панель"
            className="w-9 h-9 inline-flex items-center justify-center rounded-xl text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-1)] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="flex justify-center pb-3 mb-3 border-b border-[var(--line)]">
          <button
            type="button"
            onClick={onToggleExpanded}
            aria-label="Розгорнути панель"
            aria-expanded={false}
            className={`${rowBase} w-10 justify-center ${idle}`}
          >
            <HamburgerMorphIcon isOpen={false} />
            <Tooltip label="Розгорнути панель" hidden={false} />
          </button>
        </div>
      )}

      {/* Sections */}
      <nav className={`flex flex-col gap-1 ${expanded ? 'px-2' : 'items-center'}`}>
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          const badge = badges[item.id] ?? 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-label={expanded ? undefined : item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`${rowBase} ${rowShape} ${isActive ? 'text-[var(--text)]' : idle}`}
            >
              {isActive && (
                <motion.span
                  layoutId="nav-active"
                  transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                  className="absolute inset-0 rounded-xl bg-[var(--fill-2)]"
                />
              )}
              <Icon className="relative w-[18px] h-[18px] shrink-0" strokeWidth={isActive ? 2.2 : 1.8} />
              {expanded && (
                <span className={`relative flex-1 text-left text-[13.5px] truncate ${isActive ? 'font-semibold' : 'font-medium'}`}>
                  {item.label}
                </span>
              )}
              {badge > 0 &&
                (expanded ? (
                  <span className="relative text-xs tabular-nums font-semibold text-[var(--badge-high-text)]">{badge}</span>
                ) : (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[var(--badge-high-dot)] ring-2 ring-[var(--card)]">
                    <span className="sr-only">{badge} нових</span>
                  </span>
                ))}
              <Tooltip label={badge > 0 ? `${item.label} · ${badge}` : item.label} hidden={expanded} />
            </button>
          );
        })}
      </nav>

      {/* Settings menu */}
      <div ref={menuRef} className={`relative mt-auto ${expanded ? 'px-2' : 'flex justify-center'}`}>
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={expanded ? undefined : 'Налаштування'}
          className={`${rowBase} ${rowShape} ${settingsActive || menuOpen ? 'text-[var(--text)] bg-[var(--fill-2)]' : idle}`}
        >
          <Settings className="w-[18px] h-[18px] shrink-0" strokeWidth={1.8} />
          {expanded && (
            <>
              <span className="flex-1 text-left text-[13.5px] font-medium">Налаштування</span>
              <ChevronUp
                className={`w-4 h-4 text-[var(--muted-2)] transition-transform ${menuOpen ? '' : 'rotate-180'}`}
                aria-hidden="true"
              />
            </>
          )}
          <Tooltip label="Налаштування" hidden={expanded || menuOpen} />
        </button>

        <AnimatePresence>
          {menuOpen && (
            <motion.div
              role="menu"
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              className={`absolute bottom-full mb-2 macpaw-popover p-1.5 z-50 ${
                expanded ? 'left-2 right-2' : 'left-full ml-3 bottom-0 mb-0 w-60'
              }`}
            >
              {settingsItems.map((it, i) => {
                const Icon = it.icon;
                return (
                  <div key={it.id}>
                    {it.danger && i > 0 && <div className="my-1 border-t border-[var(--line)]" />}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        it.onSelect();
                      }}
                      className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium cursor-pointer transition-colors ${
                        it.danger
                          ? 'text-[var(--badge-high-text)] hover:bg-[var(--badge-high-bg)]'
                          : 'text-[var(--text)] hover:bg-[var(--fill-1)]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="flex-1 text-left truncate">{it.label}</span>
                    </button>
                  </div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* User + theme */}
      <div
        className={`mt-3 pt-3 border-t border-[var(--line)] flex ${
          expanded ? 'px-2 items-center gap-1' : 'flex-col items-center gap-1.5'
        }`}
      >
        <button
          type="button"
          onClick={user ? onAccount : onLogin}
          aria-label={expanded ? undefined : user ? `Кабінет: ${user.name}` : 'Увійти'}
          aria-current={active === ('account' as T) ? 'page' : undefined}
          className={`${rowBase} ${expanded ? 'flex-1 min-w-0 h-12 px-1.5 gap-2.5' : 'w-10 h-10 justify-center'} hover:bg-[var(--fill-1)]`}
        >
          <UserAvatar user={user} />
          {expanded && (
            <span className="min-w-0 flex-1 text-left leading-tight">
              <span className="block text-[13.5px] font-semibold text-[var(--text)] truncate">{user ? user.name : 'Гість'}</span>
              <span className="block mt-0.5 text-[11.5px] text-[var(--muted)] truncate">
                {user ? planLabel : 'Увійти або зареєструватися'}
              </span>
            </span>
          )}
          <Tooltip label={user ? `${user.name} · ${planLabel}` : 'Увійти'} hidden={expanded} />
        </button>
      </div>
    </motion.aside>
  );
}

/* ---------- Header switcher: which comparison is open ---------- */

interface SwitcherProps {
  comparisons: ComparisonSummaryRecord[];
  active: ComparisonSummaryRecord | null;
  onOpen: (id: number) => void;
  onNew: () => void;
}

export function ComparisonSwitcher({ comparisons, active, onOpen, onNew }: SwitcherProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="group flex items-center gap-2.5 min-w-0 max-w-[min(340px,70vw)] rounded-xl pl-2.5 pr-2 py-1.5 -mr-2 hover:bg-[var(--fill-1)] transition-colors cursor-pointer"
      >
        <History className="w-4 h-4 shrink-0 text-[var(--muted-2)]" aria-hidden="true" />
        <span className="min-w-0 text-left leading-tight">
          <span className="block text-[13.5px] font-semibold text-[var(--text)] truncate">
            {active ? shortTitle(active.documentTitle) : 'Оберіть порівняння'}
          </span>
          {active && <span className="block text-[11px] text-[var(--muted-2)] truncate">{dateRange(active)}</span>}
        </span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 text-[var(--muted-2)] transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="absolute right-0 mt-2 w-[min(360px,calc(100vw-2rem))] macpaw-popover p-1.5 z-50"
            role="listbox"
            aria-label="Збережені порівняння"
          >
            <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-[var(--muted-2)]">Збережені порівняння</p>
            <div className="max-h-[50vh] overflow-y-auto">
              {comparisons.map((c) => {
                const isActive = c.id === active?.id;
                const imp = importantLabel(c);
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onClick={() => {
                      onOpen(c.id);
                      setOpen(false);
                    }}
                    className={`w-full flex items-start gap-2.5 text-left rounded-lg px-2.5 py-2 transition-colors cursor-pointer ${
                      isActive ? 'bg-[var(--fill-2)]' : 'hover:bg-[var(--fill-1)]'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-[var(--text)] truncate">{shortTitle(c.documentTitle)}</span>
                      <span className="block text-[11px] text-[var(--muted-2)]">{dateRange(c)}</span>
                    </span>
                    <span
                      className={`shrink-0 pt-0.5 text-[11px] ${imp.strong ? 'text-[var(--badge-high-text)]' : 'text-[var(--muted-2)]'}`}
                    >
                      {imp.text}
                    </span>
                    <Check className={`w-4 h-4 shrink-0 mt-0.5 ${isActive ? 'text-[var(--text)]' : 'invisible'}`} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
            <div className="border-t border-[var(--line)] mt-1 pt-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onNew();
                }}
                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-1)] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Порівняти інші редакції
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------- Mobile drawer ---------- */

interface MobileDrawerProps<T extends string> {
  open: boolean;
  onClose: () => void;
  items: NavItem<T>[];
  active: T;
  onNavigate: (id: T) => void;
  onHome: () => void;
  badges: Partial<Record<T, number>>;
  user: UserRecord | null;
  planLabel: string;
  onAccount: () => void;
  onLogin: () => void;
  settingsItems: SettingsMenuItem[];
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function MobileDrawer<T extends string>({
  open,
  onClose,
  items,
  active,
  onNavigate,
  onHome,
  badges,
  user,
  planLabel,
  onAccount,
  onLogin,
  settingsItems,
  theme,
  onToggleTheme,
}: MobileDrawerProps<T>) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-black/30 dark:bg-black/60 backdrop-blur-[2px] lg:hidden"
            onClick={onClose}
          />
          <motion.aside
            key="drawer"
            initial={{ x: '-105%' }}
            animate={{ x: 0 }}
            exit={{ x: '-105%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 40 }}
            aria-label="Меню"
            className="fixed inset-y-2.5 left-2.5 z-50 w-[min(290px,calc(100vw-2rem))] macpaw-sidebar flex flex-col lg:hidden"
          >
            <div className="h-14 px-3 flex items-center justify-between border-b border-[var(--line)]">
              <button
                type="button"
                onClick={() => {
                  onHome();
                  onClose();
                }}
                aria-label="На головну"
                className="inline-flex items-center gap-2.5 h-10 rounded-xl px-2 hover:bg-[var(--fill-1)] transition-colors cursor-pointer"
              >
                <NormaWordmark size={28} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрити меню"
                className="w-9 h-9 inline-flex items-center justify-center rounded-xl text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-2)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="p-2 space-y-0.5">
              {items.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;
                const badge = badges[item.id] ?? 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      onClose();
                    }}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] font-medium cursor-pointer ${
                      isActive ? 'bg-[var(--fill-2)] text-[var(--text)]' : 'text-[var(--muted)] hover:bg-[var(--fill-1)]'
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" />
                    <span className="flex-1 text-left">{item.label}</span>
                    {badge > 0 && <span className="text-xs tabular-nums text-[var(--badge-high-text)]">{badge}</span>}
                  </button>
                );
              })}
            </nav>

            <div className="mt-auto p-2 border-t border-[var(--line)] space-y-0.5">
              {settingsItems.map((it) => {
                const Icon = it.icon;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      it.onSelect();
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] font-medium cursor-pointer hover:bg-[var(--fill-1)] ${
                      it.danger ? 'text-[var(--badge-high-text)]' : 'text-[var(--muted)]'
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" />
                    <span className="flex-1 text-left">{it.label}</span>
                  </button>
                );
              })}
              <div className="flex items-center gap-1 pt-2 mt-1 border-t border-[var(--line)]">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    (user ? onAccount : onLogin)();
                  }}
                  className="min-w-0 flex-1 flex items-center gap-3 rounded-xl px-1.5 py-1.5 hover:bg-[var(--fill-1)] cursor-pointer text-left"
                >
                  <UserAvatar user={user} />
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold truncate">{user ? user.name : 'Гість'}</span>
                    <span className="block text-[11.5px] text-[var(--muted)] truncate">
                      {user ? planLabel : 'Увійти або зареєструватися'}
                    </span>
                  </span>
                </button>
              </div>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
