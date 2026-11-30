/**
 * Tiny spring engine shared by the animated components (fan cards, pull cord).
 * Ported from designbookmark.com/motion-src/shared/motion.js: the same
 * stiffness/damping integration, 4 sub-steps per frame, dt capped at 1/30 s.
 * Unlike the original it only runs while at least one component is mounted.
 */

export interface Spring {
  x: number; // current value
  v: number; // velocity
  t: number; // target
  k: number; // stiffness
  c: number; // damping
}

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** With reduced motion every spring is critically damped: it arrives without overshoot. */
export function tune(s: Spring, k: number, c: number): void {
  s.k = k;
  s.c = prefersReducedMotion() ? 2 * Math.sqrt(k) : c;
}

export function spring(x: number, k = 400, c = 30): Spring {
  const s: Spring = { x, v: 0, t: x, k, c };
  tune(s, k, c);
  return s;
}

export function step(s: Spring, dt: number): void {
  const a = -s.k * (s.x - s.t) - s.c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Values from designbookmark's tokens.css ("stiffness damping"). */
export const SPRINGS = {
  fan: [220, 18],
  lift: [420, 20],
  scale: [420, 22],
  lampAngle: [46, 3],
  lampTug: [300, 13],
  lightOpen: [120, 21],
  lightClose: [170, 27],
  bulbPop: [420, 13],
  hand: [210, 22],
  cordStretch: [300, 17],
} as const satisfies Record<string, readonly [number, number]>;

export interface MotionComponent {
  frame(dt: number): void;
  render(): void;
}

const comps = new Set<MotionComponent>();
let raf = 0;
let last = 0;

function loop(now: number) {
  const dt = Math.min((now - last) / 1000, 1 / 30);
  last = now;
  const sub = 4;
  for (let k = 0; k < sub; k++) comps.forEach((c) => c.frame(dt / sub));
  comps.forEach((c) => c.render());
  raf = comps.size > 0 ? requestAnimationFrame(loop) : 0;
}

/** Adds a component to the shared frame loop; returns the function that removes it. */
export function register(c: MotionComponent): () => void {
  comps.add(c);
  if (!raf) {
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }
  return () => {
    comps.delete(c);
  };
}

/**
 * Samples a spring from `from` to `to` into evenly spaced values, so a CSS/WAAPI
 * animation can move exactly like the spring (used for the theme light flood).
 */
export function sampleSpring(from: number, to: number, k: number, c: number, fps = 60, maxSec = 2): number[] {
  const s = spring(from, k, c);
  s.t = to;
  const out = [from];
  const dt = 1 / fps;
  for (let i = 0; i < fps * maxSec; i++) {
    for (let j = 0; j < 4; j++) step(s, dt / 4);
    out.push(s.x);
    if (Math.abs(s.x - to) < 0.001 && Math.abs(s.v) < 0.01) break;
  }
  out[out.length - 1] = to;
  return out;
}
