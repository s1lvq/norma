import { CheckCircle2 } from 'lucide-react';
import type { SignificanceLevel } from '../core/types.ts';

interface SeverityIndicatorProps {
  level: SignificanceLevel;
  score?: number;
  compact?: boolean;
}

export function SeverityIndicator({ level, score, compact = false }: SeverityIndicatorProps) {
  if (level === 'висока') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--badge-high-bg)] text-[var(--badge-high-text)] whitespace-nowrap shrink-0">
        <span
          className="w-1.5 h-1.5 rounded-full bg-[var(--badge-high-dot)] shrink-0"
          aria-hidden="true"
        />
        <span>Висока</span>
        {!compact && score !== undefined && (
          <span className="tabular-nums opacity-85">{score.toFixed(1)}</span>
        )}
      </span>
    );
  }
  if (level === 'середня') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--badge-medium-bg)] text-[var(--badge-medium-text)] whitespace-nowrap shrink-0">
        <span
          className="w-1.5 h-1.5 rounded-full bg-[var(--badge-medium-dot)] shrink-0"
          aria-hidden="true"
        />
        <span>Середня</span>
        {!compact && score !== undefined && (
          <span className="tabular-nums opacity-85">{score.toFixed(1)}</span>
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[var(--badge-clean-bg)] text-[var(--badge-clean-text)] whitespace-nowrap shrink-0">
      <span
        className="w-1.5 h-1.5 rounded-full bg-[var(--badge-clean-dot)] shrink-0"
        aria-hidden="true"
      />
      <span>Технічна</span>
      {!compact && score !== undefined && (
        <span className="tabular-nums opacity-85">{score.toFixed(1)}</span>
      )}
    </span>
  );
}

export function NominalIndicator({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--badge-clean-bg)] text-[var(--badge-clean-text)] whitespace-nowrap shrink-0">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
