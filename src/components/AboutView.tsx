import { ArrowLeft } from 'lucide-react';
import { PageHeader } from './PageHeader.tsx';

interface AboutViewProps {
  onBack: () => void;
  onStart: () => void;
}

const STEPS = [
  {
    title: 'Знаходимо акт',
    text: 'Ви вводите код, номер або назву акта. Norma бере офіційні редакції з data.rada.gov.ua і показує, які з них уже набрали чинності, а які заплановані.',
  },
  {
    title: 'Зіставляємо структуру',
    text: 'Розділи, статті, частини й пункти двох редакцій паруються між собою. Норма знаходить пару, навіть якщо статтю перенумерували чи перенесли.',
  },
  {
    title: 'Пояснюємо зміни',
    text: 'Кожну зміну описано людською мовою: що саме змінилося, чого це стосується і наскільки це важливо для вашої роботи.',
  },
  {
    title: 'Показуємо вплив',
    text: 'Якщо ваші політики чи договори посилаються на змінені норми, Norma підсвітить пункти, які варто переглянути.',
  },
];

const DETECTS = [
  ['Строки й суми', 'скорочення чи продовження строків, зміна розмірів, ставок і порогів'],
  ['Обов’язки, права й заборони', 'коли «може» стає «зобов’язаний» або навпаки'],
  ['Умови й винятки', 'нові «крім», «у разі», «у тому числі», що звужують чи розширюють норму'],
  ['Посилання на акти', 'нові відсилки, перейменовані закони, терміни замість відсилок'],
  ['Нова редакція статті', 'коли статтю переписано повністю — одним записом, а не десятком'],
  ['Примітки редакції', 'рішення Конституційного Суду та інші позначки щодо норми'],
];

const LEVELS = [
  ['Що треба зробити', 'Зміни, які можуть вимагати дій: нові обов’язки, строки, суми, заборони.'],
  ['Що уточнено', 'Норма стала точнішою чи ширшою, але суть залишилася.'],
  ['Технічні правки', 'Редакційні й стилістичні зміни без правових наслідків.'],
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="macpaw-card px-5 sm:px-6 py-6 grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
      <h2 className="text-[14px] font-semibold text-[var(--text)]">{title}</h2>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function AboutView({ onBack, onStart }: AboutViewProps) {
  return (
    <div className="space-y-4">
      <PageHeader title="" inset={21} />

      <div className="px-[21px] lg:pt-[22px] pb-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 -ml-1 px-1 py-0.5 rounded-md text-[13px] font-medium text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Повернутися на головну
        </button>
        <h1 className="mt-4 font-heading text-[30px] sm:text-[34px] font-bold leading-tight tracking-[-0.025em] text-[var(--text)]">
          Що таке Norma?
        </h1>
        <p className="mt-2 max-w-2xl text-[16px] leading-relaxed text-[var(--muted)]">
          Сервіс для юристів і комплаєнсу, який порівнює редакції нормативно-правових актів України і простими словами
          пояснює, що змінилося та що з цим робити.
        </p>
      </div>

      <Section title="Як працює система">
        <ol className="grid gap-6 sm:grid-cols-2">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="text-[12px] font-semibold tabular-nums text-[var(--muted-2)]">0{i + 1}</span>
              <p className="mt-1 text-[14px] font-semibold text-[var(--text)]">{s.title}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">{s.text}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Що розпізнає">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {DETECTS.map(([term, desc]) => (
            <div key={term}>
              <dt className="text-[13.5px] font-semibold text-[var(--text)]">{term}</dt>
              <dd className="mt-0.5 text-[13px] leading-relaxed text-[var(--muted)]">{desc}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Як читати результат">
        <dl className="divide-y divide-[var(--line)]">
          {LEVELS.map(([term, desc]) => (
            <div key={term} className="grid gap-1 sm:grid-cols-[200px_minmax(0,1fr)] py-3 first:pt-0 last:pb-0">
              <dt className="text-[13.5px] font-semibold text-[var(--text)]">{term}</dt>
              <dd className="text-[13px] leading-relaxed text-[var(--muted)]">{desc}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Звідки дані">
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          Тексти актів і їхні редакції — з офіційного порталу відкритих даних Верховної Ради України (data.rada.gov.ua).
          Norma не змінює текстів і не дає юридичних консультацій: вона допомагає швидше знайти, що змінилося, а
          висновки лишаються за вами.
        </p>
        <button
          type="button"
          onClick={onStart}
          className="mt-5 macpaw-btn-primary inline-flex items-center h-10 px-5 rounded-full text-[13px] font-semibold cursor-pointer"
        >
          Порівняти редакції
        </button>
      </Section>
    </div>
  );
}
