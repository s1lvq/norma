import type { ChangeRecord } from './types.ts';

/**
 * Groups changes by what they mean for the reader (obligations, deadlines, who is covered…),
 * rather than by how the text moved. Each change gets one theme: the first rule that matches,
 * in order of practical importance.
 */
export interface Theme {
  id: string;
  label: string;
}

const RULES: Array<Theme & { test: (c: ChangeRecord, effect: string, types: string) => boolean }> = [
  {
    id: 'duties',
    label: 'Обов’язки',
    test: (_c, e) => /зобов|обов’язковост|обов'язковост/i.test(e),
  },
  { id: 'bans', label: 'Заборони', test: (_c, e) => /заборон|обмежен/i.test(e) },
  { id: 'rights', label: 'Права й повноваження', test: (_c, e) => /повноважен|право/i.test(e) },
  {
    id: 'numbers',
    label: 'Строки й суми',
    test: (_c, e, t) => /строк|ліміт/i.test(e) || /число або строк/i.test(t),
  },
  {
    id: 'conditions',
    label: 'Умови й винятки',
    test: (_c, e, t) => /умов|виняток/i.test(e) || /умова або виняток/i.test(t),
  },
  {
    id: 'subjects',
    label: 'Кого стосується',
    test: (_c, e, t) => /адресат/i.test(e) || /суб’єкт|суб'єкт/i.test(t),
  },
  {
    id: 'norms',
    label: 'Нові й скасовані норми',
    test: (c, e) => /нова норма|скасовано|новій редакції/i.test(e) || c.structType === 'додавання' || c.structType === 'вилучення',
  },
  {
    id: 'references',
    label: 'Посилання на акти',
    test: (_c, e, t) => /посилан|відсилк/i.test(e) || /посилан|відсилк/i.test(t),
  },
  {
    id: 'technical',
    label: 'Технічні правки',
    test: (c, e, t) => c.level === 'низька' || /технічн|перенумерац|перенесенн/i.test(e) || /примітка редакції/i.test(t),
  },
];

const FALLBACK: Theme = { id: 'wording', label: 'Уточнення формулювань' };

export function themeOf(c: ChangeRecord): Theme {
  const effect = c.legalEffect ?? '';
  const types = c.contentTypes.join(' ');
  const hit = RULES.find((r) => r.test(c, effect, types));
  return hit ? { id: hit.id, label: hit.label } : FALLBACK;
}

/** Themes present in a set of changes, in display order, with counts. */
export function themeCounts(changes: ChangeRecord[]): Array<Theme & { count: number }> {
  const counts = new Map<string, number>();
  changes.forEach((c) => counts.set(themeOf(c).id, (counts.get(themeOf(c).id) ?? 0) + 1));
  return [...RULES.map(({ id, label }) => ({ id, label })), FALLBACK]
    .filter((t) => counts.has(t.id))
    .map((t) => ({ ...t, count: counts.get(t.id)! }));
}
