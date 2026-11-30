interface NormaMarkProps {
  size?: number;
  className?: string;
}

/**
 * Two overlapping rings: the earlier edition (muted) and the newer one (blue).
 * They stand in for the "o" of the wordmark and fill the app-icon mark.
 */
function Rings({ width, height, strokeWidth = 3 }: { width: number | string; height: number | string; strokeWidth?: number }) {
  const r = 10 - strokeWidth / 2;
  return (
    <svg width={width} height={height} viewBox="0 0 30 20" fill="none" aria-hidden="true" className="inline-block shrink-0">
      <circle cx="10" cy="10" r={r} stroke="var(--muted-2)" strokeWidth={strokeWidth} />
      <circle cx="20" cy="10" r={r} stroke="var(--accent-indigo)" strokeWidth={strokeWidth} />
    </svg>
  );
}

/** App-icon mark: the rings on a white rounded square (the card colour in dark mode). */
export function NormaMark({ size = 32, className = '' }: NormaMarkProps) {
  return (
    <span
      style={{ width: size, height: size, borderRadius: size * 0.27 }}
      className={`inline-flex items-center justify-center shrink-0 bg-[var(--card)] border border-[var(--line)] shadow-[0_8px_20px_rgba(17,24,39,0.10)] ${className}`}
      aria-hidden="true"
    >
      <Rings width={size * 0.62} height={size * 0.62 * (2 / 3)} strokeWidth={3.2} />
    </span>
  );
}

/** "Norma" with the rings standing in for the "o". `size` scales the type (≈ old mark size). */
export function NormaWordmark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label="Norma"
      style={{ fontSize: Math.round(size * 0.68) }}
      className={`inline-flex items-baseline font-heading font-bold tracking-[-0.025em] text-[var(--text)] leading-none ${className}`}
    >
      <span aria-hidden="true">N</span>
      {/* Sits on the baseline at roughly x-height, like a lowercase "o". */}
      <span aria-hidden="true" className="inline-flex mx-[0.03em]" style={{ height: '0.56em' }}>
        <Rings width="0.84em" height="0.56em" strokeWidth={3.4} />
      </span>
      <span aria-hidden="true">rma</span>
    </span>
  );
}
