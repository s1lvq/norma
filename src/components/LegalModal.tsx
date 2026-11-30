import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';

export type LegalDoc = 'privacy' | 'terms';

const UPDATED_AT = '29 листопада 2026 р.';

interface Section {
  heading: string;
  body: string[];
}

const DOCS: Record<LegalDoc, { title: string; sections: Section[] }> = {
  privacy: {
    title: 'Політика конфіденційності',
    sections: [
      {
        heading: '1. Які дані ми обробляємо',
        body: [
          'Дані акаунта: ім’я, посада (якщо вказана) та електронна пошта. Пароль зберігається лише у вигляді криптографічного хешу (scrypt) — ми не бачимо і не можемо відновити ваш пароль.',
          'Робочі дані: акти, редакції, порівняння та внутрішні документи, які ви додаєте в Norma.',
          'Технічні дані: токен сесії (на сервері зберігається лише його хеш), а також IP-адреса, яку бачать сервери хостингу під час звичайної роботи мережі.',
        ],
      },
      {
        heading: '2. Навіщо ми їх обробляємо',
        body: [
          'Щоб надавати доступ до акаунта, зберігати вашу історію порівнянь і внутрішні документи, надсилати листи для скидання пароля та захищати сервіс від зловживань (наприклад, обмежувати кількість спроб входу).',
          'Ми не продаємо дані, не використовуємо рекламні трекери та сторонню аналітику.',
        ],
      },
      {
        heading: '3. Де зберігаються дані',
        body: [
          'База даних — Neon (PostgreSQL), регіон ЄС (Франкфурт). Сервер застосунку — Render, регіон ЄС (Франкфурт). Вебінтерфейс розміщено на GitHub Pages. Листи для скидання пароля надсилаються через Brevo. Шрифти завантажуються з Google Fonts.',
          'З’єднання з сервером і базою даних шифруються (HTTPS / TLS).',
        ],
      },
      {
        heading: '4. Локальне сховище браузера',
        body: [
          'Norma зберігає у вашому браузері токен входу, вибрану тему та ознаку режиму «без входу». Рекламні чи аналітичні cookie не використовуються.',
        ],
      },
      {
        heading: '5. Строк зберігання',
        body: [
          'Дані акаунта та робочі дані зберігаються, доки існує акаунт. Сесії діють 14 днів, посилання для скидання пароля — 30 хвилин.',
        ],
      },
      {
        heading: '6. Ваші права',
        body: [
          'Ви можете отримати копію своїх даних, виправити їх або попросити видалити акаунт разом з усіма даними. Для цього зверніться до адміністратора сервісу.',
        ],
      },
    ],
  },
  terms: {
    title: 'Умови використання',
    sections: [
      {
        heading: '1. Про сервіс',
        body: [
          'Norma допомагає порівнювати редакції нормативно-правових актів України та оцінювати вплив змін на внутрішні документи. Тексти актів отримуються з порталу відкритих даних Верховної Ради України (data.rada.gov.ua).',
        ],
      },
      {
        heading: '2. Не є юридичною консультацією',
        body: [
          'Результати порівняння, класифікація змін і дайджести формуються автоматично та мають довідковий характер. Вони не замінюють офіційних текстів актів і професійної юридичної консультації. Перед ухваленням рішень звіряйтеся з офіційним джерелом.',
        ],
      },
      {
        heading: '3. Акаунт',
        body: [
          'Ви відповідаєте за збереження пароля та за дії, вчинені з вашого акаунта. Якщо підозрюєте несанкціонований доступ — змініть пароль через «Забули пароль?».',
        ],
      },
      {
        heading: '4. Допустиме використання',
        body: [
          'Заборонено намагатися отримати доступ до чужих акаунтів, перевантажувати сервіс автоматизованими запитами, обходити обмеження безпеки або завантажувати незаконний контент.',
        ],
      },
      {
        heading: '5. Доступність і відповідальність',
        body: [
          'Сервіс надається «як є». Ми докладаємо зусиль для його стабільної роботи, але не гарантуємо безперервної доступності, повноти чи точності даних і не несемо відповідальності за рішення, ухвалені на їх основі.',
        ],
      },
      {
        heading: '6. Зміни умов',
        body: [
          'Умови можуть оновлюватися. Актуальна редакція завжди доступна за цим посиланням; продовжуючи користуватися Norma, ви погоджуєтеся з нею.',
        ],
      },
    ],
  },
};

interface LegalModalProps {
  doc: LegalDoc | null;
  onClose: () => void;
}

export function LegalModal({ doc, onClose }: LegalModalProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!doc) return;
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      previous?.focus();
    };
  }, [doc, onClose]);

  const content = doc ? DOCS[doc] : null;

  return (
    <AnimatePresence>
      {doc && content && (
        <motion.div
          key="legal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-0 sm:p-6"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="legal-title"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            className="w-full sm:max-w-xl max-h-[88vh] flex flex-col bg-[var(--card)] text-[var(--text)] border border-[var(--card-border)] rounded-t-[var(--radius-drawer)] sm:rounded-[var(--radius-drawer)] shadow-[var(--shadow-popover)]"
          >
            <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-4 border-b border-[var(--line)]">
              <div>
                <h2 id="legal-title" className="text-lg font-bold tracking-[-0.01em]">
                  {content.title}
                </h2>
                <p className="text-xs text-[var(--muted)] mt-1">Редакція від {UPDATED_AT}</p>
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                aria-label="Закрити"
                className="w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-full text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--fill-2)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto px-6 py-5 space-y-5">
              {content.sections.map((section) => (
                <section key={section.heading} className="space-y-2">
                  <h3 className="text-sm font-semibold">{section.heading}</h3>
                  {section.body.map((p) => (
                    <p key={p.slice(0, 32)} className="text-sm leading-relaxed text-[var(--muted)]">
                      {p}
                    </p>
                  ))}
                </section>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
