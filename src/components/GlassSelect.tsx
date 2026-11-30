import { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Check } from 'lucide-react';

export interface GlassSelectOption {
  value: string;
  label: string;
  subLabel?: string;
}

interface GlassSelectProps {
  id?: string;
  ariaLabel?: string;
  value: string;
  options: GlassSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
}

export function GlassSelect({
  id,
  ariaLabel,
  value,
  options,
  onChange,
  placeholder = 'Оберіть...',
  mono = false,
  disabled = false,
  className = '',
  menuClassName = '',
}: GlassSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 text-left macpaw-input px-3.5 py-2 text-[var(--text)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)] focus-visible:outline-none ${
          mono ? 'tabular-nums' : ''
        } ${open ? 'border-[var(--accent)] shadow-[0_0_0_3px_var(--accent-soft)]' : ''}`}
      >
        <span className="min-w-0 flex-1 flex items-center gap-2">
          <span className="min-w-0 truncate font-medium">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.subLabel && (
            <span className="text-[11px] font-sans text-[var(--muted)] shrink-0">
              {selectedOption.subLabel}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-[var(--muted)] shrink-0 transition-transform duration-200 ease-out ${
            open ? 'rotate-180 text-[var(--text)]' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            initial={{ opacity: 0, y: -4, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.985 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className={`absolute left-0 right-0 z-50 mt-1.5 max-h-64 overflow-y-auto macpaw-popover p-1.5 space-y-0.5 ${menuClassName}`}
          >
            {options.length === 0 ? (
              <li className="px-3 py-2 text-xs text-[var(--muted)]">Поки що порожньо</li>
            ) : (
              options.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <li key={opt.value} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 text-left px-3 py-2 rounded-xl text-xs transition-colors duration-150 cursor-pointer ${
                        mono ? 'tabular-nums' : ''
                      } ${
                        isSelected
                          ? 'bg-[var(--accent-soft)] text-[var(--text)] font-semibold'
                          : 'text-[var(--text-2)] hover:bg-[var(--fill-1)] hover:text-[var(--text)]'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate flex items-center justify-between gap-2">
                        <span className="truncate">{opt.label}</span>
                        {opt.subLabel && (
                          <span className="text-[11px] font-sans text-[var(--muted)] shrink-0">
                            {opt.subLabel}
                          </span>
                        )}
                      </span>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      )}
                    </button>
                  </li>
                );
              })
            )}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
