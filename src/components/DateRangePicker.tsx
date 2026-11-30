import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarRange, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { clamp, register, spring, step, type Spring } from '../utils/springs.ts';
import { plural } from './ComparisonOverview.tsx';

/**
 * Period picker after designbookmark's "Date range" (snap + fade): tap the first
 * day, then tap or drag to the last. While choosing, a light band follows the
 * pointer at once; on the pick the full band fades in where it is (with a tiny
 * lift in height) and the end dot opens as a circle that carries its own number.
 * Tapping the first day again clears. Months slide sideways and the grid's height
 * follows; the title and footer text roll. Springs: month push 420/41, height
 * soft 260/24, text roll fade 420/32; marks fade over 0.19 s like the original.
 */

export interface DateRange {
  from: string; // YYYY-MM-DD
  to: string;
}

const CH = 40; // row height
const CAP = 18; // band end radius
const PREVIEW = 0.5; // band opacity while choosing
const WEEK = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];
const MONTHS_GEN = ['січ', 'лют', 'бер', 'квіт', 'трав', 'черв', 'лип', 'серп', 'вер', 'жовт', 'лист', 'груд'];

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m: m - 1, d };
};
const dayNum = (s: string) => Math.round(Date.UTC(parse(s).y, parse(s).m, parse(s).d) / 864e5);
export const shortLabel = (s: string, withYear = false) => {
  const { y, m, d } = parse(s);
  return `${d} ${MONTHS_GEN[m]}${withYear ? ` ${y}` : ''}`;
};
const MONTHS_FULL_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
export const fullLabel = (s: string) => {
  const { y, m, d } = parse(s);
  return `${d} ${MONTHS_FULL_GEN[m]} ${y}`;
};

export function rangeLabel(r: DateRange): string {
  const a = parse(r.from);
  const b = parse(r.to);
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS_GEN[b.m]} ${b.y}`;
  if (a.y === b.y) return `${shortLabel(r.from)} – ${shortLabel(r.to)} ${b.y}`;
  return `${shortLabel(r.from, true)} – ${shortLabel(r.to, true)}`;
}

interface MonthModel {
  y: number;
  m: number;
  offset: number; // Monday-first column of day 1
  len: number;
  rows: number;
}
function monthModel(y: number, m: number): MonthModel {
  const offset = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
  const len = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return { y, m, offset, len, rows: Math.ceil((offset + len) / 7) };
}

/* ---------- Rolling text (title, footer): the new text rolls in, the old one out ---------- */

function Roll({ text, dir = 1, className = '' }: { text: string; dir?: number; className?: string }) {
  const curRef = useRef<HTMLSpanElement>(null);
  const oldRef = useRef<HTMLSpanElement>(null);
  const state = useRef({ cur: text, old: '', dir, P: spring(0, 420, 32) });

  useLayoutEffect(() => {
    const s = state.current;
    if (s.cur === text) return;
    // a new text during a roll replaces the incoming one instead of restarting
    if (s.P.x > 0.02) {
      s.cur = text;
    } else {
      s.old = s.cur;
      s.cur = text;
      s.dir = dir;
      s.P.x = 1;
      s.P.v = 0;
      s.P.t = 0;
    }
    if (curRef.current) curRef.current.textContent = s.cur;
    if (oldRef.current) oldRef.current.textContent = s.old;
  }, [text, dir]);

  useEffect(
    () =>
      register({
        frame: (dt) => step(state.current.P, dt),
        render() {
          const { P, dir: d } = state.current;
          const p = clamp(P.x, 0, 1);
          const cur = curRef.current;
          const old = oldRef.current;
          if (!cur || !old) return;
          cur.style.transform = `translateY(${(p * 100 * d).toFixed(2)}%)`;
          cur.style.opacity = (1 - p).toFixed(3);
          cur.style.filter = `blur(${(p * 2).toFixed(2)}px)`;
          old.style.transform = `translateY(${((p - 1) * 100 * d).toFixed(2)}%)`;
          old.style.opacity = p.toFixed(3);
          old.style.filter = `blur(${((1 - p) * 2).toFixed(2)}px)`;
          old.style.visibility = p < 0.002 ? 'hidden' : 'visible';
        },
      }),
    []
  );

  return (
    <span className={`inline-grid overflow-hidden ${className}`}>
      <span ref={curRef} className="[grid-area:1/1] whitespace-nowrap will-change-transform">
        {text}
      </span>
      <span ref={oldRef} className="[grid-area:1/1] whitespace-nowrap will-change-transform" style={{ visibility: 'hidden' }} />
    </span>
  );
}

/* ---------- Calendar ---------- */

interface CalendarProps {
  value: DateRange | null;
  onChange: (r: DateRange | null) => void;
  /** Dates to mark with a small dot (e.g. known editions). */
  marked?: Set<string>;
  /** One day instead of a range: no band, the dot opens on the picked day. */
  single?: boolean;
}

export function RangeCalendar({ value, onChange, marked, single = false }: CalendarProps) {
  const today = useMemo(() => {
    const d = new Date();
    return iso(d.getFullYear(), d.getMonth(), d.getDate());
  }, []);
  const start = parse(value?.to ?? today);
  const [view, setView] = useState({ y: start.y, m: start.m });
  const [slide, setSlide] = useState<{ prev: { y: number; m: number } | null; dir: number; key: number }>({ prev: null, dir: 1, key: 0 });
  const [a, setA] = useState<string | null>(value?.from ?? null);
  const [b, setB] = useState<string | null>(single ? null : value?.to ?? null);
  const [hover, setHover] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const layerRefs = useRef<{ cur: HTMLDivElement | null; old: HTMLDivElement | null }>({ cur: null, old: null });
  const springs = useRef({
    H: spring(monthModel(start.y, start.m).rows * CH, 260, 24),
    X: spring(0, 420, 41),
    A: spring(1, 420, 41),
    OX: spring(0, 420, 41),
    OA: spring(0, 420, 41),
  });

  const model = monthModel(view.y, view.m);
  const prevModel = slide.prev ? monthModel(slide.prev.y, slide.prev.m) : null;

  const go = (dir: number) => {
    const W = gridRef.current?.clientWidth ?? 280;
    const m = view.m + dir;
    const next = { y: view.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
    const s = springs.current;
    s.OX.x = s.X.x;
    s.OX.v = s.X.v;
    s.OX.t = -dir * W;
    s.OA.x = 1;
    s.OA.t = 0;
    s.X.x = s.X.x + dir * W;
    s.X.t = 0;
    s.A.x = 0.4;
    s.A.t = 1;
    s.A.v = 0;
    s.H.t = monthModel(next.y, next.m).rows * CH;
    setSlide({ prev: view, dir, key: slide.key + 1 });
    setView(next);
  };

  useEffect(
    () =>
      register({
        frame(dt) {
          const s = springs.current;
          [s.H, s.X, s.A, s.OX, s.OA].forEach((sp: Spring) => step(sp, dt));
        },
        render() {
          const s = springs.current;
          if (gridRef.current) gridRef.current.style.height = `${s.H.x.toFixed(2)}px`;
          const { cur, old } = layerRefs.current;
          if (cur) {
            cur.style.transform = `translateX(${s.X.x.toFixed(2)}px)`;
            cur.style.opacity = clamp(s.A.x, 0, 1).toFixed(3);
          }
          if (old) {
            old.style.transform = `translateX(${s.OX.x.toFixed(2)}px)`;
            old.style.opacity = clamp(s.OA.x, 0, 1).toFixed(3);
          }
        },
      }),
    []
  );

  const committed = !single && a && b ? { from: a, to: b } : null;
  const previewEnd = a && !b && hover && hover > a ? hover : null;

  const clear = () => {
    setA(null);
    setB(null);
    setHover(null);
    onChange(null);
  };
  const commit = (end: string) => {
    if (!a) return;
    setB(end);
    setHover(null);
    setDrag(false);
    onChange({ from: a, to: end });
  };
  const down = (d: string) => {
    if (single) {
      if (a === d) {
        clear();
        return;
      }
      setA(d);
      setB(null);
      onChange({ from: d, to: d });
      return;
    }
    if (a && d === a) {
      clear();
      return;
    }
    if (a && !b && d > a) {
      commit(d);
      return;
    }
    setA(d);
    setB(null);
    setHover(null);
    setDrag(true);
  };
  const dayAt = (e: React.PointerEvent): string | null => {
    const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-day]') as HTMLElement | null;
    return el?.dataset.day ?? null;
  };

  const sum = single ? (a ? fullLabel(a) : 'Оберіть дату') : !a ? 'Оберіть початок періоду' : !b ? `${shortLabel(a)} · кінець?` : rangeLabel({ from: a, to: b });
  const days = committed ? dayNum(committed.to) - dayNum(committed.from) + 1 : 0;

  const renderMonth = (mm: MonthModel, which: 'cur' | 'old') => {
    const bandFor = (from: string, to: string, alpha: number, lift: boolean) => {
      const first = iso(mm.y, mm.m, 1);
      const last = iso(mm.y, mm.m, mm.len);
      if (to < first || from > last) return null;
      const lo = from < first ? null : parse(from).d;
      const hi = to > last ? null : parse(to).d;
      const startIdx = mm.offset + (lo ?? 1) - 1;
      const endIdx = mm.offset + (hi ?? mm.len) - 1;
      const segs = [];
      for (let r = Math.floor(startIdx / 7); r <= Math.floor(endIdx / 7); r++) {
        const c0 = r === Math.floor(startIdx / 7) ? startIdx % 7 : 0;
        const c1 = r === Math.floor(endIdx / 7) ? endIdx % 7 : 6;
        const capL = r === Math.floor(startIdx / 7) && lo !== null;
        const capR = r === Math.floor(endIdx / 7) && hi !== null;
        segs.push(
          <span
            key={r}
            className="absolute h-9 bg-[var(--accent-indigo-soft)] transition-[opacity,transform] duration-[190ms] ease-out"
            style={{
              top: r * CH + 2,
              left: capL ? `calc(${((c0 + 0.5) / 7) * 100}% - ${CAP}px)` : `calc(${(c0 / 7) * 100}% + 2px)`,
              right: capR ? `calc(${((6 - c1 + 0.5) / 7) * 100}% - ${CAP}px)` : `calc(${((6 - c1) / 7) * 100}% + 2px)`,
              borderRadius: `${capL ? CAP : 8}px ${capR ? CAP : 8}px ${capR ? CAP : 8}px ${capL ? CAP : 8}px`,
              opacity: alpha,
              transform: `scaleY(${lift ? 1 : 0.9})`,
            }}
          />
        );
      }
      return segs;
    };

    const cells = Array.from({ length: mm.len }, (_, k) => {
      const d = iso(mm.y, mm.m, k + 1);
      const idx = mm.offset + k;
      const inBand = committed ? d >= committed.from && d <= committed.to : false;
      const isEnd = d === a || d === b;
      return (
        <div
          key={d}
          data-day={d}
          role="gridcell"
          aria-selected={inBand || isEnd}
          aria-label={shortLabel(d, true)}
          className={`absolute h-10 grid place-items-center cursor-pointer text-[13px] font-medium tabular-nums transition-colors duration-[190ms] ${
            inBand ? 'text-[var(--text)]' : 'text-[var(--text-2)] dark:text-[var(--muted)]'
          }`}
          style={{ left: `${((idx % 7) / 7) * 100}%`, width: `${100 / 7}%`, top: Math.floor(idx / 7) * CH }}
        >
          {k + 1}
          {(d === today || marked?.has(d)) && (
            <span
              className={`absolute bottom-1 left-1/2 -ml-[2px] w-1 h-1 rounded-full ${
                marked?.has(d) ? 'bg-[var(--accent-indigo)]' : 'bg-[var(--muted)]'
              }`}
            />
          )}
        </div>
      );
    });

    const dots = [a, b].map((d, i) => {
      const inMonth = d && parse(d).y === mm.y && parse(d).m === mm.m;
      const idx = inMonth ? mm.offset + parse(d!).d - 1 : 0;
      return (
        <span
          key={i}
          aria-hidden="true"
          className="absolute w-9 h-9 -ml-[18px] -mt-[18px] rounded-full bg-[var(--cta-bg)] text-[var(--cta-text)] grid place-items-center text-[13px] font-medium tabular-nums pointer-events-none transition-[clip-path] duration-[190ms] ease-out"
          style={{
            left: `${(((idx % 7) + 0.5) / 7) * 100}%`,
            top: Math.floor(idx / 7) * CH + CH / 2,
            clipPath: `circle(${inMonth ? 18 : 0}px at 50% 50%)`,
            visibility: inMonth ? 'visible' : 'hidden',
          }}
        >
          {inMonth ? parse(d!).d : ''}
        </span>
      );
    });

    return (
      <div
        key={`${which}-${mm.y}-${mm.m}`}
        ref={(el) => {
          layerRefs.current[which] = el;
        }}
        className="absolute inset-x-0 top-0 will-change-transform"
      >
        <div className="absolute inset-0 pointer-events-none">
          {committed && bandFor(committed.from, committed.to, 1, true)}
          {previewEnd && a && bandFor(a, previewEnd, PREVIEW, false)}
        </div>
        {cells}
        <div className="absolute inset-0 pointer-events-none">{dots}</div>
      </div>
    );
  };

  return (
    <div className="w-[300px] select-none">
      <div className="flex items-center justify-between h-8 pl-1.5 pr-0.5">
        <Roll text={`${MONTHS[view.m]} ${view.y}`} dir={slide.dir} className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text)]" />
        <div className="flex gap-1.5">
          {[
            { dir: -1, label: 'Попередній місяць', Icon: ChevronLeft },
            { dir: 1, label: 'Наступний місяць', Icon: ChevronRight },
          ].map(({ dir, label, Icon }) => (
            <button
              key={dir}
              type="button"
              onClick={() => go(dir)}
              aria-label={label}
              className="w-8 h-8 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] text-[var(--text)] grid place-items-center cursor-pointer transition-colors"
            >
              <Icon className="w-[18px] h-[18px]" />
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-7 mt-3 h-5 text-[12px] font-medium text-[var(--muted-2)] text-center">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div
        ref={gridRef}
        role="grid"
        aria-label={single ? 'Оберіть дату' : 'Оберіть початок і кінець періоду'}
        className="relative mt-1 overflow-hidden touch-none"
        style={{ height: model.rows * CH }}
        onPointerDown={(e) => {
          const d = dayAt(e);
          if (!d) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          down(d);
        }}
        onPointerMove={(e) => {
          if (single || !a || b) return;
          if (!drag && e.pointerType !== 'mouse') return;
          const d = dayAt(e);
          if (d !== hover) setHover(d);
        }}
        onPointerLeave={() => {
          if (!drag) setHover(null);
        }}
        onPointerUp={() => {
          if (!drag) return;
          setDrag(false);
          if (a && !b && hover && hover > a) commit(hover);
        }}
      >
        {prevModel && slide.prev && renderMonth(prevModel, 'old')}
        {renderMonth(model, 'cur')}
      </div>
      <div className="flex items-center justify-between mt-2.5 h-8 pl-1.5 pr-0.5 gap-2">
        <Roll text={sum} className="text-[13px] font-medium text-[var(--text-2)] dark:text-[var(--muted)]" />
        <span
          className="h-7 px-3 rounded-full bg-[var(--accent-indigo-soft)] text-[var(--accent)] grid place-items-center text-[12px] font-semibold transition-[opacity,transform] duration-[190ms]"
          aria-hidden={!committed || single}
          style={{ opacity: committed && !single ? 1 : 0, transform: `scale(${committed && !single ? 1 : 0.9})` }}
        >
          {days} {plural(days, ['день', 'дні', 'днів'])}
        </span>
      </div>
    </div>
  );
}

/* ---------- Field: a button that opens the calendar in a popover ---------- */

interface FieldProps {
  value: DateRange | null;
  onChange: (r: DateRange | null) => void;
  marked?: Set<string>;
  className?: string;
}

export function PeriodField({ value, onChange, marked, className = '' }: FieldProps) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    // keep the calendar under its field while the page scrolls or resizes
    const place = () => {
      if (!btnRef.current) return;
      const r = btnRef.current.getBoundingClientRect();
      const width = 332;
      setPos({ top: r.bottom + 8, left: Math.max(12, Math.min(r.right - width, innerWidth - width - 12)) });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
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
    <>
      <div className={`relative inline-flex ${className}`}>
        <button
          ref={btnRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`w-full inline-flex items-center gap-2 macpaw-input px-3 py-2 text-xs text-left cursor-pointer ${
            value ? 'text-[var(--text)] pr-8' : 'text-[var(--muted)]'
          }`}
        >
          <CalendarRange className="w-4 h-4 shrink-0 text-[var(--muted-2)]" aria-hidden="true" />
          <span className="truncate">{value ? rangeLabel(value) : 'Період редакцій'}</span>
        </button>
        {value && (
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label="Скинути період"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full grid place-items-center text-[var(--muted-2)] hover:text-[var(--text)] hover:bg-[var(--fill-2)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label="Період редакцій"
            className="fixed z-[60] macpaw-popover p-4 rounded-[24px]"
            style={{ top: pos.top, left: pos.left }}
          >
            <RangeCalendar
              value={value}
              marked={marked}
              onChange={(r) => {
                onChange(r);
                if (r) window.setTimeout(() => setOpen(false), 450);
              }}
            />
          </div>,
          document.body
        )}
    </>
  );
}

/* ---------- Single date field (same calendar, one day) ---------- */

interface DateFieldProps {
  value: string; // YYYY-MM-DD or ''
  onChange: (v: string) => void;
  marked?: Set<string>;
  placeholder?: string;
  ariaLabel?: string;
  size?: 'md' | 'sm';
  className?: string;
}

export function DateField({
  value,
  onChange,
  marked,
  placeholder = 'Оберіть дату',
  ariaLabel,
  size = 'md',
  className = '',
}: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    // keep the calendar under its field while the page scrolls or resizes
    const place = () => {
      if (!btnRef.current) return;
      const r = btnRef.current.getBoundingClientRect();
      const width = 332;
      setPos({ top: r.bottom + 8, left: Math.max(12, Math.min(r.left, innerWidth - width - 12)) });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pad = size === 'sm' ? 'px-2.5 py-1' : 'px-3 py-2';

  return (
    <>
      <div className={`relative inline-flex ${className}`}>
        <button
          ref={btnRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={ariaLabel ? `${ariaLabel}${value ? `: ${fullLabel(value)}` : ''}` : undefined}
          className={`w-full inline-flex items-center gap-2 macpaw-input ${pad} text-xs text-left cursor-pointer ${
            value ? 'text-[var(--text)] pr-8' : 'text-[var(--muted)]'
          }`}
        >
          <CalendarRange className="w-4 h-4 shrink-0 text-[var(--muted-2)]" aria-hidden="true" />
          <span className="truncate">{value ? fullLabel(value) : placeholder}</span>
        </button>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="Очистити дату"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full grid place-items-center text-[var(--muted-2)] hover:text-[var(--text)] hover:bg-[var(--fill-2)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={ariaLabel ?? placeholder}
            className="fixed z-[60] macpaw-popover p-4 rounded-[24px]"
            style={{ top: pos.top, left: pos.left }}
          >
            <RangeCalendar
              single
              value={value ? { from: value, to: value } : null}
              marked={marked}
              onChange={(r) => {
                onChange(r ? r.from : '');
                if (r) window.setTimeout(() => setOpen(false), 350);
              }}
            />
          </div>,
          document.body
        )}
    </>
  );
}
