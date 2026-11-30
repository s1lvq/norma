import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The top bar is owned by App, but each section decides what goes in it.
 * Sections render <PageHeader>, which portals the title (left) and actions (right)
 * into slots App places inside the bar.
 */
interface Slots {
  title: HTMLElement | null;
  actions: HTMLElement | null;
  /** The bar applies the inset itself, so the mobile menu button lines up with the content too. */
  setInset?: (px: number) => void;
}

export const PageHeaderSlots = createContext<Slots>({ title: null, actions: null });

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /**
   * Horizontal inset (px, desktop) so the title lines up with the text inside
   * the section's cards rather than with the card edge.
   */
  inset?: number;
}

export function PageHeader({ title, description, actions, inset = 21 }: PageHeaderProps) {
  const slots = useContext(PageHeaderSlots);
  const { setInset } = slots;
  useLayoutEffect(() => {
    setInset?.(inset);
  }, [inset, setInset]);
  return (
    <>
      {slots.title &&
        title &&
        createPortal(
          <div className="min-w-0">
            <h1 className="font-heading text-lg sm:text-xl font-bold leading-tight tracking-[-0.015em] text-[var(--text)] truncate">
              {title}
            </h1>
            {description && (
              <p className="hidden sm:block mt-1 text-[13px] leading-snug text-[var(--muted)] truncate">{description}</p>
            )}
          </div>,
          slots.title
        )}
      {slots.actions &&
        actions &&
        createPortal(
          <div className="flex flex-wrap items-center justify-end gap-2">
            {actions}
          </div>,
          slots.actions
        )}
    </>
  );
}
