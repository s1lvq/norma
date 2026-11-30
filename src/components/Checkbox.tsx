import { Check } from 'lucide-react';

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
  className?: string;
}

/** Прапорець у стилі застосунку: нативний input лишається для клавіатури та екранних читачів. */
export function Checkbox({ checked, onChange, children, className = '' }: CheckboxProps) {
  return (
    <label className={`group inline-flex items-center gap-2 cursor-pointer select-none ${className}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={`w-[18px] h-[18px] rounded-md flex items-center justify-center shrink-0 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)] peer-focus-visible:ring-offset-1 ${
          checked ? 'bg-[var(--accent)] text-white dark:text-[var(--cta-text)]' : 'bg-[var(--card)] ring-1 ring-inset ring-[var(--line)]'
        }`}
      >
        {checked && <Check className="w-3 h-3" />}
      </span>
      {children}
    </label>
  );
}
