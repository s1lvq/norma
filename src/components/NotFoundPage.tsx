import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Home } from 'lucide-react';
import { NormaMark, NormaWordmark } from './NormaLogo.tsx';
import { celebrate } from './EasterEggs.tsx';

interface Maxim {
  latin: string;
  translation: string;
  verdict: string;
}

// Latin legal maxims (public domain) with a 404-flavoured "ruling".
const MAXIMS: Maxim[] = [
  {
    latin: 'Quod non est in actis, non est in mundo.',
    translation: 'Чого немає в матеріалах справи, того немає у світі.',
    verdict: 'Чого немає в маршрутах — того немає на сайті.',
  },
  {
    latin: 'Dura lex, sed lex.',
    translation: 'Закон суворий, але це закон.',
    verdict: 'Помилка 404 сувора, але це помилка 404.',
  },
  {
    latin: 'Ignorantia iuris non excusat.',
    translation: 'Незнання закону не звільняє від відповідальності.',
    verdict: 'А от незнання правильної адреси — цілком звільняє.',
  },
  {
    latin: 'Lex retro non agit.',
    translation: 'Закон не має зворотної дії в часі.',
    verdict: 'Ця сторінка, на жаль, теж.',
  },
  {
    latin: 'Audiatur et altera pars.',
    translation: 'Нехай буде вислухана й інша сторона.',
    verdict: 'Ми вислухали сервер. Його позиція: «404».',
  },
  {
    latin: 'Nullum crimen sine lege.',
    translation: 'Немає злочину без закону.',
    verdict: 'І немає сторінки без маршруту.',
  },
  {
    latin: 'Pacta sunt servanda.',
    translation: 'Договори мають виконуватися.',
    verdict: 'Ми обіцяли вам сторінку. Цей пункт договору порушено.',
  },
];

const STAMPS = ['ВТРАТИЛА ЧИННІСТЬ', 'ОСКАРЖЕНО', 'СКАРГУ ВІДХИЛЕНО'];
const MAXIM_INTERVAL_MS = 7000;

function goHome() {
  window.location.assign(import.meta.env.BASE_URL);
}

export function NotFoundPage() {
  const path = useMemo(() => decodeURIComponent(window.location.pathname), []);
  const [index, setIndex] = useState(() => Math.floor(Math.random() * MAXIMS.length));
  const [stampIndex, setStampIndex] = useState(0);
  const maxim = MAXIMS[index];

  const [paused, setPaused] = useState(false);

  // Rotate maxims on their own; pause while the reader hovers the quote.
  useEffect(() => {
    if (paused) return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % MAXIMS.length), MAXIM_INTERVAL_MS);
    return () => window.clearInterval(t);
  }, [paused]);

  // Easter egg: "appeal" the ruling by clicking the stamp.
  const appeal = () => {
    const next = (stampIndex + 1) % STAMPS.length;
    setStampIndex(next);
    if (next === 1) celebrate('Строк розгляду — 404 робочі дні. Очікуйте повістку.', 'Скаргу прийнято до розгляду');
    if (next === 2) celebrate('Рішення залишено без змін. Сторінки досі немає.', 'Апеляційний суд');
  };

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--text)] flex flex-col relative isolate overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10" style={{ background: 'var(--bg-ambient)' }} />
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute -z-10 left-1/2 top-[46%] -translate-x-1/2 -translate-y-1/2 font-heading font-bold leading-none tracking-[-0.06em] text-[var(--fill-2)] text-[38vw] sm:text-[26vw]"
      >
        404
      </div>

      <header className="h-16 px-5 sm:px-8 flex items-center">
        <a href={import.meta.env.BASE_URL} aria-label="Norma — на головну">
          <NormaWordmark size={28} />
        </a>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[640px] space-y-8">
          {/* The "act" */}
          <motion.article
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
            className="macpaw-card relative px-6 py-8 sm:px-10 sm:py-10"
            aria-labelledby="nf-title"
          >
            <div className="flex items-center justify-between gap-4 pb-5 border-b border-dashed border-[var(--line)]">
              <span className="text-[11px] uppercase tracking-[0.14em] text-[var(--muted-2)]">
                Кодекс Norma · Розділ IV
              </span>
              <span className="text-[11px] text-[var(--muted-2)]">ред. від 404.04.2026</span>
            </div>

            <h1 id="nf-title" className="mt-6 text-2xl sm:text-[28px] font-bold tracking-[-0.02em] leading-tight">
              Стаття 404. Відсутність сторінки
            </h1>

            <ol className="mt-5 space-y-3 text-[15px] leading-relaxed text-[var(--text-2)] dark:text-[var(--text)]">
              <li>
                <span className="font-semibold">1.</span> Сторінка за адресою{' '}
                <code className="text-[13px] px-1.5 py-0.5 rounded-md bg-[var(--fill-2)] break-all">{path}</code>{' '}
                не набрала чинності, втратила чинність або ніколи не існувала.
              </li>
              <li>
                <span className="font-semibold">2.</span> Користувач має право повернутися на головну сторінку без
                жодних правових наслідків.
              </li>
            </ol>

            {/* Edition diff, in the app's own language */}
            <div className="mt-6 rounded-xl border border-[var(--line)] overflow-hidden text-sm">
              <div className="px-4 py-2 text-[11px] uppercase tracking-[0.12em] text-[var(--muted-2)] bg-[var(--fill-1)] border-b border-[var(--line)]">
                Зміни до ч. 1 ст. 404
              </div>
              <div className="px-4 py-2.5 bg-[var(--diff-del-bg)] text-[var(--diff-del-text)] line-through decoration-[1.5px]">
                − Сторінка доступна за цією адресою.
              </div>
              <div className="px-4 py-2.5 bg-[var(--diff-add-bg)] text-[var(--diff-add-text)]">
                + Сторінку не знайдено.
              </div>
            </div>

            <button
              type="button"
              onClick={appeal}
              title="Оскаржити"
              className="absolute -top-4 right-4 sm:-top-5 sm:right-8 rotate-[-9deg] bg-[var(--card)] cursor-pointer select-none rounded-md border-[3px] border-[var(--accent-rose)] px-3 py-1.5 text-[11px] sm:text-xs font-bold tracking-[0.12em] text-[var(--accent-rose)] shadow-[var(--shadow-card)] hover:scale-105 transition-transform"
            >
              <motion.span
                key={stampIndex}
                initial={{ scale: 1.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                className="block"
              >
                {STAMPS[stampIndex]}
              </motion.span>
            </button>
          </motion.article>

          {/* Maxim, Letterboxd-style: changes on its own */}
          <div
            className="text-center px-2 min-h-[132px] sm:min-h-[120px]"
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
          >
            <AnimatePresence mode="wait">
              <motion.figure
                key={index}
                initial={{ opacity: 0, y: 8, filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
                transition={{ duration: 0.45, ease: 'easeOut' }}
              >
                <blockquote className="font-heading text-xl sm:text-2xl font-semibold italic tracking-[-0.01em]">
                  «{maxim.latin}»
                </blockquote>
                <figcaption className="mt-2 space-y-1">
                  <p className="text-sm text-[var(--muted)]">{maxim.translation}</p>
                  <p className="text-sm font-medium text-[var(--text)]">{maxim.verdict}</p>
                </figcaption>
              </motion.figure>
            </AnimatePresence>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={goHome}
              className="w-full sm:w-auto py-3 px-6 text-sm font-semibold macpaw-btn-primary rounded-full inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Home className="w-4 h-4" />
              На головну
            </button>
            <button
              type="button"
              onClick={() => (window.history.length > 1 ? window.history.back() : goHome())}
              className="w-full sm:w-auto py-3 px-6 text-sm font-semibold macpaw-btn-secondary rounded-full inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Назад
            </button>
          </div>
        </div>
      </main>

      <footer className="px-5 sm:px-8 py-6 flex items-center justify-center gap-2 text-xs text-[var(--muted-2)]">
        <NormaMark size={16} />
        <span>Norma © 2026</span>
      </footer>
    </div>
  );
}
