import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Gavel, X } from 'lucide-react';

/*
 * Easter eggs. Where to find them:
 *  1. Konami code (↑ ↑ ↓ ↓ ← → ← → B A) anywhere.
 *  2. Type "duralex" anywhere outside a text field.
 *  3. Click the big Norma logo on the sign-in card five times.
 *  4. On the 404 page, click the "ВТРАТИЛА ЧИННІСТЬ" stamp to appeal.
 *  5. Open the browser console.
 */

const EVENT = 'norma:easter-egg';

const TOAST_MS = 6000;

interface EggDetail {
  title: string;
  message: string;
}

export function celebrate(message: string, title = 'Пасхалку знайдено') {
  window.dispatchEvent(new CustomEvent<EggDetail>(EVENT, { detail: { title, message } }));
}

const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
const WORD = 'duralex';

let greeted = false;
function greetConsole() {
  if (greeted) return;
  greeted = true;
  console.log(
    '%c§ Norma',
    'font: 700 28px "Plus Jakarta Sans", sans-serif; color: #8A79BE; padding: 4px 0;'
  );
  console.log(
    '%cСтаття 0. Усі, хто відкрив консоль, вважаються свідками.\n' +
      'Знайшли баг? Notitia criminis прийнято — розповідайте розробниці.',
    'font: 500 13px "Plus Jakarta Sans", sans-serif; color: #5E6472; line-height: 1.6;'
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function EasterEggs() {
  const [toast, setToast] = useState<(EggDetail & { id: number }) | null>(null);

  useEffect(() => {
    greetConsole();

    let konamiPos = 0;
    let typed = '';

    const onKey = (e: KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

      konamiPos = key === KONAMI[konamiPos] ? konamiPos + 1 : key === KONAMI[0] ? 1 : 0;
      if (konamiPos === KONAMI.length) {
        konamiPos = 0;
        celebrate('Поправку ↑↑↓↓←→←→BA прийнято одноголосно. Набирає чинності негайно.', 'Конституційна поправка');
      }

      if (!isTypingTarget(e.target) && key.length === 1) {
        typed = (typed + key).slice(-WORD.length);
        if (typed === WORD) {
          typed = '';
          celebrate('…sed lex. Закон суворий, але це закон.', 'Dura lex');
        }
      }
    };

    const onEgg = (e: Event) => {
      setToast({ id: Date.now(), ...(e as CustomEvent<EggDetail>).detail });
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener(EVENT, onEgg);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(EVENT, onEgg);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(t);
  }, [toast]);

  return (
    <div className="fixed inset-x-0 bottom-5 sm:bottom-8 z-[60] flex justify-center px-4 pointer-events-none" aria-live="polite">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 24, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97, transition: { duration: 0.18 } }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            role="status"
            className="pointer-events-auto relative w-full max-w-[400px] overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--popover-bg)] backdrop-blur-xl shadow-[var(--shadow-popover)]"
          >
            <div className="flex items-start gap-3 pl-3.5 pr-2 py-3.5">
              <motion.span
                aria-hidden="true"
                initial={{ rotate: -50, scale: 0.6 }}
                animate={{ rotate: [-50, 18, 0], scale: [0.6, 1.08, 1] }}
                transition={{ duration: 0.55, ease: 'easeOut', delay: 0.05 }}
                className="shrink-0 w-9 h-9 rounded-xl inline-flex items-center justify-center bg-[var(--accent-soft)] text-[var(--accent)]"
              >
                <Gavel className="w-[18px] h-[18px]" />
              </motion.span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-[13px] font-semibold text-[var(--text)] leading-tight">{toast.title}</p>
                <p className="mt-1 text-[13px] text-[var(--muted)] leading-snug">{toast.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Закрити"
                className="shrink-0 w-7 h-7 -mt-0.5 inline-flex items-center justify-center rounded-lg text-[var(--muted-2)] hover:text-[var(--text)] hover:bg-[var(--fill-2)] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <motion.span
              aria-hidden="true"
              initial={{ scaleX: 1 }}
              animate={{ scaleX: 0 }}
              transition={{ duration: TOAST_MS / 1000, ease: 'linear' }}
              className="absolute left-0 bottom-0 h-[2px] w-full origin-left bg-[var(--accent)] opacity-60"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
