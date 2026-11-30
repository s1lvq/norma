import { useEffect, useRef, type ReactNode } from 'react';
import { register, spring, step, SPRINGS, prefersReducedMotion, type Spring } from '../utils/springs.ts';

/**
 * A row of stat cards that behaves like a hand of cards (after designbookmark's
 * "Fan cards"): hover the row and the cards fan out from their bottom edges; the
 * card under the pointer lifts and comes to the front; a click gives it a hop.
 * Laid out in a grid at rest so every number stays readable. One fan spring
 * (220/18) spreads the row; each card has its own lift (420/20) and scale (420/22).
 */
export function FanStats({ children, count }: { children: ReactNode[]; count: number }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const fan = spring(0, ...SPRINGS.fan);
    const cards = Array.from({ length: count }, (_, i) => ({
      i,
      lift: spring(0, ...SPRINGS.lift),
      sc: spring(1, ...SPRINGS.scale),
    }));
    let inside = false;
    const mid = (count - 1) / 2;

    const setHot = (hot: number) => {
      cards.forEach((c) => {
        c.lift.t = c.i === hot ? -12 : 0;
        c.sc.t = c.i === hot ? 1.02 : 1;
        const el = cardRefs.current[c.i];
        if (el) el.style.zIndex = c.i === hot ? '5' : '1';
      });
    };

    const onEnter = () => {
      inside = true;
      fan.t = 1;
    };
    const onLeave = () => {
      inside = false;
      fan.t = 0;
      setHot(-1);
    };
    row.addEventListener('pointerenter', onEnter);
    row.addEventListener('pointerleave', onLeave);
    const cleanups = cards.map((c) => {
      const el = cardRefs.current[c.i];
      if (!el) return () => {};
      const enter = () => inside && setHot(c.i);
      const click = () => {
        c.lift.v = -160;
      };
      el.addEventListener('pointerenter', enter);
      el.addEventListener('click', click);
      return () => {
        el.removeEventListener('pointerenter', enter);
        el.removeEventListener('click', click);
      };
    });

    // One short demo on arrival: fan, browse the cards, close. Skipped with reduced motion.
    const timers: number[] = [];
    if (!prefersReducedMotion()) {
      const seq = [() => (fan.t = 1), ...cards.map((c) => () => setHot(c.i)), () => setHot(-1), () => (fan.t = 0)];
      seq.forEach((fn, n) =>
        timers.push(
          window.setTimeout(() => {
            if (!inside) fn();
          }, 600 + n * 420)
        )
      );
    }

    const springs: Spring[] = [fan, ...cards.flatMap((c) => [c.lift, c.sc])];
    const unregister = register({
      frame(dt) {
        springs.forEach((s) => step(s, dt));
      },
      render() {
        cards.forEach((c) => {
          const el = cardRefs.current[c.i];
          if (!el) return;
          const d = c.i - mid;
          // Fan inward: the outer cards tilt but slide toward the centre, so their
          // corners never cross the page edges (the column clips anything outside).
          const r = d * fan.x * 1.4;
          const x = -Math.sign(d) * fan.x * 12;
          const y = Math.abs(d) * fan.x * 5 + c.lift.x;
          el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) rotate(${r.toFixed(3)}deg) scale(${c.sc.x.toFixed(4)})`;
        });
      },
    });

    return () => {
      unregister();
      timers.forEach((t) => window.clearTimeout(t));
      row.removeEventListener('pointerenter', onEnter);
      row.removeEventListener('pointerleave', onLeave);
      cleanups.forEach((fn) => fn());
    };
  }, [count]);

  return (
    <div ref={rowRef} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {children.map((child, i) => (
        <div
          key={i}
          ref={(el) => {
            cardRefs.current[i] = el;
          }}
          className="hl-card relative origin-bottom will-change-transform cursor-default"
        >
          {child}
        </div>
      ))}
    </div>
  );
}
