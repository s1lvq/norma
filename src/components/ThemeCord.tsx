import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { clamp, register, sampleSpring, spring, step, SPRINGS, prefersReducedMotion } from '../utils/springs.ts';

/**
 * Theme switch as a small lamp on a pull cord (after designbookmark's "Pull cord").
 * The cord is a chain of weighted points held at length by soft links, so it hangs,
 * swings and whips like a rope. Drag the bead down: the cord goes tight, then
 * stretches like rubber and tugs the lamp; a pull past the click flips the theme.
 * A tap, Enter or Space pulls it too. On a flip the new theme floods out of the bulb
 * as a circle (closing back into it for dark), timed with the original light spring.
 *
 * Same physics as the original, scaled down to fit the sidebar (SCALE).
 */

const SCALE = 0.6;
const WIRE = 20; // px of wire above the shade
const SHADE_W = 36;
const SHADE_H = 18;
const N = 9; // links in the cord
const SEG = 9 * SCALE * 1.1;
const L = N * SEG;
const CLICK = 22 * SCALE; // stretch that flips the switch
const MAXS = 54 * SCALE; // the most the cord gives
const GIVE = 70 * SCALE;
const G = 2600 * SCALE; // gravity
const VMAX = 2600 * SCALE;

interface Props {
  theme: 'light' | 'dark';
  onToggle: () => void;
  className?: string;
}

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };

/** Switches the theme; the light opens from (x, y) or closes back into it, on the light spring. */
function floodTheme(toLight: boolean, x: number, y: number, apply: () => void) {
  const doc = document as ViewTransitionDoc;
  if (!doc.startViewTransition || prefersReducedMotion()) {
    apply();
    return;
  }
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 24;
  const [k, c] = toLight ? SPRINGS.lightOpen : SPRINGS.lightClose;
  const radii = sampleSpring(toLight ? 0 : 1, toLight ? 1 : 0, k, c).map((r) => Math.max(0, r) * far);
  const root = document.documentElement;
  root.classList.add(toLight ? 'vt-open' : 'vt-close');
  const t = doc.startViewTransition(apply);
  t.ready
    .then(() => {
      const anim = root.animate(
        { clipPath: radii.map((r) => `circle(${r.toFixed(1)}px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`) },
        {
          duration: (radii.length / 60) * 1000,
          easing: 'linear',
          pseudoElement: toLight ? '::view-transition-new(root)' : '::view-transition-old(root)',
          fill: 'forwards',
        }
      );
      return anim.finished;
    })
    .catch(() => {})
    .finally(() => root.classList.remove('vt-open', 'vt-close'));
}

export function ThemeCord({ theme, onToggle, className = '' }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const lampRef = useRef<HTMLDivElement>(null);
  const bulbRef = useRef<HTMLSpanElement>(null);
  const wireRef = useRef<SVGPathElement>(null);
  const ropeRef = useRef<SVGPathElement>(null);
  const beadRef = useRef<HTMLSpanElement>(null);
  const grabRef = useRef<HTMLButtonElement>(null);
  const onToggleRef = useRef(onToggle);
  onToggleRef.current = onToggle;
  const lit = theme === 'light';
  const litRef = useRef(lit);
  litRef.current = lit;

  useEffect(() => {
    const box = boxRef.current;
    const grab = grabRef.current;
    if (!box || !grab) return;

    const TH = spring(0, ...SPRINGS.lampAngle);
    const TUG = spring(0, ...SPRINGS.lampTug);
    const BP = spring(1, ...SPRINGS.bulbPop);
    const HX = spring(0, ...SPRINGS.hand);
    const HY = spring(0, ...SPRINGS.hand);
    const K = spring(1, ...SPRINGS.cordStretch);
    let armed = true;
    let held: null | { id: number; x: number; y: number; ox: number; oy: number; moved: number; sx: number; sy: number; flipped: boolean } = null;
    let ghost = false;
    let side = 1;
    let W = box.clientWidth;
    const timers: number[] = [];

    // where the cord leaves the shade (its right edge), in the box's coordinates
    const anchor = (): [number, number] => {
      const c = Math.cos(TH.x);
      const s = Math.sin(TH.x);
      const ax = SHADE_W * 0.3;
      const y = WIRE + TUG.x + SHADE_H - 1;
      return [W / 2 + ax * c - y * s, ax * s + y * c];
    };
    const bulbAt = (): [number, number] => {
      const c = Math.cos(TH.x);
      const s = Math.sin(TH.x);
      const y = WIRE + TUG.x + SHADE_H + 3;
      return [W / 2 - y * s, y * c];
    };

    const pts = (() => {
      const [ax, ay] = anchor();
      return Array.from({ length: N + 1 }, (_, i) => ({ x: ax, y: ay + i * SEG, vx: 0, vy: 0 }));
    })();

    const flip = () => {
      armed = false;
      BP.x = litRef.current ? 0.8 : 1.35;
      TUG.v += 150 * SCALE;
      const r = box.getBoundingClientRect();
      const [bx, by] = bulbAt();
      floodTheme(!litRef.current, r.left + bx, r.top + by, () => flushSync(() => onToggleRef.current()));
    };

    const pin = (): [number, number] | null => (held ? [held.x, held.y] : ghost ? [HX.x, HY.x] : null);

    // one pull by an invisible hand: a tap, Enter or Space
    const pull = () => {
      if (ghost || held) return;
      const b = pts[N];
      ghost = true;
      armed = true;
      side = -side;
      HX.x = b.x;
      HY.x = b.y;
      HX.v = b.vx;
      HY.v = b.vy;
      const [ax, ay] = anchor();
      HX.t = ax + side * 26 * SCALE;
      HY.t = ay + L + 64 * SCALE;
      timers.push(window.setTimeout(() => (ghost = false), 1100));
    };

    const local = (e: PointerEvent): [number, number] => {
      const r = box.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const down = (e: PointerEvent) => {
      const [x, y] = local(e);
      const b = pts[N];
      held = { id: e.pointerId, x: b.x, y: b.y, ox: b.x - x, oy: b.y - y, moved: 0, sx: x, sy: y, flipped: false };
      ghost = false;
      armed = true;
      try {
        grab.setPointerCapture(e.pointerId);
      } catch {
        // pointer capture is best-effort
      }
      grab.classList.add('cursor-grabbing');
    };
    const move = (e: PointerEvent) => {
      if (!held || e.pointerId !== held.id) return;
      const [x, y] = local(e);
      held.x = x + held.ox;
      held.y = y + held.oy;
      held.moved = Math.max(held.moved, Math.hypot(x - held.sx, y - held.sy));
    };
    const drop = (e: PointerEvent) => {
      if (!held || e.pointerId !== held.id) return;
      const tap = held.moved < 5 && !held.flipped && e.type === 'pointerup';
      held = null;
      grab.classList.remove('cursor-grabbing');
      if (tap) pull();
    };
    const key = (e: MouseEvent) => {
      if (!e.detail) pull(); // keyboard "click"
    };
    grab.addEventListener('pointerdown', down);
    grab.addEventListener('pointermove', move);
    grab.addEventListener('pointerup', drop);
    grab.addEventListener('pointercancel', drop);
    grab.addEventListener('click', key);

    const unregister = register({
      frame(dt) {
        [TH, TUG, BP, HX, HY, K].forEach((s) => step(s, dt));
        if (dt <= 0) return;
        const [ax, ay] = anchor();
        const p = pin();
        const b = pts[N];
        let px = 0;
        let py = 0;
        let stretch = 0;
        let lean = 0;
        if (p) {
          const dx = p[0] - ax;
          const dy = p[1] - ay;
          const d = Math.hypot(dx, dy) || 1;
          const over = Math.max(0, d - L);
          const give = MAXS * (1 - Math.exp(-over / GIVE));
          const r = Math.min(d, L) + give;
          px = ax + (dx / d) * r;
          py = ay + (dy / d) * r;
          stretch = give;
          lean = over > 0 ? dx / d : 0;
          if (over > 0) {
            K.x = K.t = r / L;
            K.v = 0;
          }
          if (armed && give > CLICK) {
            flip();
            if (held) held.flipped = true;
            else timers.push(window.setTimeout(() => (ghost = false), 120));
          }
        }
        if (!p || !stretch) K.t = 1;
        const seg = SEG * Math.max(1, K.x);
        TUG.t = stretch * 0.22;
        TH.t = clamp((-lean * stretch) / MAXS * 0.5, -0.3, 0.3);

        // the rope: gravity, then links pulled back to length a few times
        const prev = pts.map((q) => [q.x, q.y]);
        for (let i = 1; i <= N; i++) {
          const q = pts[i];
          const k = Math.exp(-(i === N ? 1.1 : 2.4) * dt);
          q.vy += G * dt;
          q.vx *= k;
          q.vy *= k;
          const sp = Math.hypot(q.vx, q.vy);
          if (sp > VMAX) {
            q.vx *= VMAX / sp;
            q.vy *= VMAX / sp;
          }
          q.x += q.vx * dt;
          q.y += q.vy * dt;
        }
        for (let it = 0; it < 8; it++) {
          pts[0].x = ax;
          pts[0].y = ay;
          if (p) {
            b.x = px;
            b.y = py;
          }
          for (let i = 0; i < N; i++) {
            const a = pts[i];
            const c = pts[i + 1];
            const dx = c.x - a.x;
            const dy = c.y - a.y;
            const d = Math.hypot(dx, dy) || 1e-6;
            const f = ((d - seg) / d) * 0.5;
            const wa = i === 0 ? 0 : 1;
            const wc = i + 1 === N ? (p ? 0 : 0.3) : 1; // the bead is heavy
            const sum = wa + wc || 1;
            a.x += ((dx * f * wa) / sum) * 2;
            a.y += ((dy * f * wa) / sum) * 2;
            c.x -= ((dx * f * wc) / sum) * 2;
            c.y -= ((dy * f * wc) / sum) * 2;
          }
        }
        pts[0].x = ax;
        pts[0].y = ay;
        if (p) {
          b.x = px;
          b.y = py;
        }
        for (let i = 1; i <= N; i++) {
          pts[i].vx = (pts[i].x - prev[i][0]) / dt;
          pts[i].vy = (pts[i].y - prev[i][1]) / dt;
        }
        BP.t = 1;
      },
      render() {
        W = box.clientWidth;
        const th = TH.x;
        const tug = TUG.x;
        const b = pts[N];
        const e = pts[N - 1];
        let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
        for (let i = 1; i < N; i++) {
          d += `Q${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${((pts[i].x + pts[i + 1].x) / 2).toFixed(1)} ${((pts[i].y + pts[i + 1].y) / 2).toFixed(1)}`;
        }
        d += `L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
        ropeRef.current?.setAttribute('d', d);
        const wl = WIRE + tug;
        wireRef.current?.setAttribute(
          'd',
          `M${(W / 2).toFixed(1)} 0L${(W / 2 - Math.sin(th) * wl).toFixed(2)} ${(Math.cos(th) * wl).toFixed(2)}`
        );
        if (lampRef.current) lampRef.current.style.transform = `rotate(${th.toFixed(4)}rad) translateY(${wl.toFixed(2)}px)`;
        if (bulbRef.current) bulbRef.current.style.transform = `scale(${BP.x.toFixed(4)})`;
        const ang = Math.atan2(e.x - b.x, b.y - e.y);
        if (beadRef.current) beadRef.current.style.transform = `translate(${b.x.toFixed(2)}px,${b.y.toFixed(2)}px) rotate(${ang.toFixed(4)}rad)`;
        grab.style.transform = `translate(${b.x.toFixed(2)}px,${b.y.toFixed(2)}px)`;
      },
    });

    return () => {
      unregister();
      timers.forEach((t) => window.clearTimeout(t));
      grab.removeEventListener('pointerdown', down);
      grab.removeEventListener('pointermove', move);
      grab.removeEventListener('pointerup', drop);
      grab.removeEventListener('pointercancel', drop);
      grab.removeEventListener('click', key);
    };
  }, []);

  return (
    <div ref={boxRef} className={`relative w-14 h-[104px] shrink-0 select-none ${className}`}>
      <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none" aria-hidden="true">
        <path ref={wireRef} fill="none" stroke="var(--muted-2)" strokeWidth="1.5" strokeLinecap="round" />
        <path ref={ropeRef} fill="none" stroke="var(--muted-2)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {/* lamp: rotates on its wire around the top centre */}
      <div ref={lampRef} className="absolute left-1/2 top-0 w-0 h-0 origin-top-left pointer-events-none" aria-hidden="true">
        <span
          ref={bulbRef}
          className={`absolute left-[-7px] top-[11px] w-[14px] h-[14px] rounded-full transition-colors duration-300 ${
            lit ? 'bg-[#EBCB8B]' : 'bg-[var(--fill-3)]'
          }`}
        />
        <span
          className="absolute top-0 bg-[var(--text)]"
          style={{ left: -SHADE_W / 2, width: SHADE_W, height: SHADE_H, borderRadius: `${SHADE_W / 2}px ${SHADE_W / 2}px 3px 3px / ${SHADE_H}px ${SHADE_H}px 3px 3px` }}
        />
      </div>
      <span
        ref={beadRef}
        className="absolute left-[-4px] top-[-1px] w-[8px] h-[16px] rounded-full bg-[var(--text)] origin-[4px_1px] pointer-events-none"
        aria-hidden="true"
      />
      {/* the one real control: it sits on the bead and follows it */}
      <button
        ref={grabRef}
        type="button"
        role="switch"
        aria-checked={lit}
        aria-label={lit ? 'Світла тема. Потягніть, щоб увімкнути темну' : 'Темна тема. Потягніть, щоб увімкнути світлу'}
        title={lit ? 'Потягніть — темна тема' : 'Потягніть — світла тема'}
        className="absolute left-[-18px] top-[-10px] w-9 h-10 rounded-lg cursor-grab touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-indigo-soft)]"
      />
    </div>
  );
}
