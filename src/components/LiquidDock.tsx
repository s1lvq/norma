import React, { useRef, useState, useCallback, useEffect } from 'react';

export interface DockAppItem {
  id: string;
  label: string;
  isActive?: boolean;
  badgeCount?: number;
  icon: React.ReactNode;
  onClick?: (id: string) => void;
}

interface LiquidDockProps {
  items: DockAppItem[];
  baseSize?: number;
  maxScale?: number;
  magnificationRange?: number;
  ariaLabel?: string;
  onSelect?: (id: string) => void;
}

export const LiquidDock: React.FC<LiquidDockProps> = ({
  items,
  baseSize = 50,
  maxScale = 1.38,
  magnificationRange = 140,
  ariaLabel = 'Швидка навігація',
  onSelect,
}) => {
  const dockRef = useRef<HTMLElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [scales, setScales] = useState<number[]>(() => items.map(() => 1));
  const rafRef = useRef<number | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    setScales(items.map(() => 1));
  }, [items.length]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (reducedMotion) return;
      const mouseX = e.clientX;

      if (rafRef.current) cancelAnimationFrame(rafRef.current);

      rafRef.current = requestAnimationFrame(() => {
        const nextScales = itemRefs.current.map((el) => {
          if (!el) return 1;
          const rect = el.getBoundingClientRect();
          const itemCenterX = rect.left + rect.width / 2;
          const distance = Math.abs(mouseX - itemCenterX);

          if (distance > magnificationRange) return 1;

          // Smooth cosine bell-curve falloff
          const normalized = distance / magnificationRange;
          const influence = Math.cos((normalized * Math.PI) / 2);
          return 1 + (maxScale - 1) * Math.pow(influence, 1.6);
        });

        setScales(nextScales);
      });
    },
    [magnificationRange, maxScale, reducedMotion]
  );

  const handleMouseLeave = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    setScales(items.map(() => 1));
  }, [items]);

  return (
    <nav
      ref={dockRef}
      className="liquid-panel"
      aria-label={ariaLabel}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      {items.map((item, idx) => {
        const scale = scales[idx] ?? 1;
        const size = baseSize * scale;

        return (
          <button
            key={item.id}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            type="button"
            className="liquid-item"
            aria-label={item.label}
            aria-current={item.isActive ? 'page' : undefined}
            style={{
              width: `${size}px`,
              height: `${size}px`,
              transition:
                scale === 1
                  ? 'width 0.26s cubic-bezier(0.22, 1, 0.36, 1), height 0.26s cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'none',
            }}
            onClick={() => {
              item.onClick?.(item.id);
              onSelect?.(item.id);
            }}
          >
            <span className="liquid-tooltip">{item.label}</span>
            <div className="liquid-icon-box">
              {item.icon}
              {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                <span className="liquid-badge tabular-nums">
                  {item.badgeCount > 99 ? '99+' : item.badgeCount}
                </span>
              )}
            </div>
            <span
              className={`liquid-dot ${item.isActive ? '' : 'inactive'}`}
              aria-hidden="true"
            />
          </button>
        );
      })}
    </nav>
  );
};
