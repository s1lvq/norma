import type { DictionaryConfig, MethodParams } from './types.ts';

export const DEFAULT_METHOD_PARAMS: MethodParams = {
  wt: 0.7,
  wl: 0.2,
  wp: 0.1,
  theta: 0.5,
  theta_m: 0.75,
  delta: 0.25,
  dict_version: '2026.1',
};

export const DEFAULT_DICTIONARIES: DictionaryConfig = {
  modality: {
    obligation: [
      'зобов’язаний',
      'зобов’язана',
      'зобов’язане',
      'зобов’язані',
      'повинен',
      'повинна',
      'повинне',
      'повинні',
      'мусить',
      'мусять',
      'має',
      'мають',
      'підлягає',
      'підлягають',
      'несуть відповідальність',
      'несе відповідальність',
    ],
    right: [
      'має право',
      'мають право',
      'вправі',
      'може',
      'можуть',
      'дозволяється',
      'уповноважений',
      'уповноважена',
      'уповноважені',
    ],
    prohibition: [
      'не допускається',
      'не допускаються',
      'не має права',
      'не мають право',
      'не мають права',
      'не може',
      'не можуть',
      'не вправі',
      'не дозволяється',
      'забороняється',
      'заборонено',
    ],
  },
  conditions: [
    'за винятком',
    'за виключенням',
    'у тому числі',
    'в тому числі',
    'за умови',
    'у разі',
    'в разі',
    'у випадку',
    'в випадку',
    'за наявності',
    'за відсутності',
    'крім',
    'окрім',
    'якщо',
    'лише',
    'виключно',
    'незалежно від',
  ],
  units: [
    'робочий день',
    'календарний день',
    'банківський день',
    'день',
    'доба',
    'тиждень',
    'місяць',
    'квартал',
    'рік',
    'година',
    'хвилина',
    'гривня',
    'грн',
    'відсоток',
    'процент',
    '%',
    'мінімальна заробітна плата',
    'прожитковий мінімум',
    'неоподатковуваний мінімум',
    'раз',
  ],
  weights: {
    'Модальність': 1.0,
    'Число або строк': 0.9,
    'Умова або виняток': 0.9,
    'Додавання або вилучення структурного елемента': 0.8,
    'Посилання': 0.8,
    'Суб’єкт': 0.7,
    'Інше переформулювання': 0.5,
    'Заміна відсилки на визначений термін': 0.45,
    'Оновлено назву акта в посиланні': 0.2,
    'Додано посилання на акт': 0.5,
    'Примітка редакції': 0.15,
    'Перенумерація або переміщення без зміни тексту': 0.2,
    'Зміна посилання внаслідок перенумерації': 0.1,
    'Редакційна правка': 0.1,
  },
};

const HOMOGLYPHS: Record<string, string> = {
  a: 'а',
  c: 'с',
  e: 'е',
  i: 'і',
  o: 'о',
  p: 'р',
  x: 'х',
  y: 'у',
  k: 'к',
  m: 'м',
  t: 'т',
  h: 'н',
  b: 'в',
};

/**
 * Normalize text:
 * 1. Lowercase
 * 2. Unified quotes («»)
 * 3. Unified dashes (-)
 * 4. Unified apostrophes (’)
 * 5. Replace NBSP & tabs
 * 6. Collapse spaces
 * 7. Convert Latin homoglyphs inside Cyrillic words to Cyrillic
 */
export function normalizeText(raw: string): string {
  let s = raw
    .replace(/\u00a0/g, ' ')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/[“”„‟"]/g, '«')
    .replace(/[‘‚‛']/g, '’')
    .replace(/[ʼ`]/g, '’')
    .replace(/[–—−]/g, '-')
    .toLowerCase();

  // Fix closing quote pairs if we turned all " into «
  let quoteToggle = false;
  s = s.replace(/«/g, () => {
    quoteToggle = !quoteToggle;
    return quoteToggle ? '«' : '»';
  });

  // Homoglyph normalization inside Cyrillic tokens
  s = s.replace(/[a-zа-яіїєґ’]+/gi, (token) => {
    const hasCyrillic = /[а-яіїєґ]/i.test(token);
    if (!hasCyrillic) return token;
    return token.replace(/[aceiopxykmthb]/g, (ch) => HOMOGLYPHS[ch] ?? ch);
  });

  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Separate VRU portal service notes like:
 * {Абзац ... в редакції Закону № ...}
 * {Пункт 6 доповнено підпунктом 17 згідно з Розпорядженням Голови ВР № 235 від 04.03.2026}
 * {Положення в редакції Розпорядження Голови ВР № 734 від 20.11.2014}
 * (Із змінами, внесеними згідно із Законами / Розпорядженнями ...)
 */
export function extractServiceNotes(raw: string): { cleanText: string; serviceNotes: string[] } {
  const serviceNotes: string[] = [];
  let cleanText = raw;

  const patterns = [
    /\{[^{}]*?(?:Закон|Розпорядж|Постанов|Указ|Наказ|Положенн|Поряд|Статт|Частин|Пункт|Підпункт|Абзац|Розділ|Глав|Назв|У\s+текст|Із\s+змінами|редакці|доповнен|виключен|змінено|замінено|викладен|втратил[аои]\s+чинність|№\s*\d)[^}]*?\}/gi,
    /\([^()]*?(?:Із змінами,\s*внесеними|Абзац[^)]*(?:Закон|Розпорядж|редакці|змінено|виключен|доповнен)|Частину[^)]*(?:Закон|Розпорядж|редакці|змінено|доповнен|виключен)|Пункт[^)]*(?:Закон|Розпорядж|редакці|змінено|доповнен|виключен)|Підпункт[^)]*(?:Закон|Розпорядж|редакці|змінено|доповнен|виключен)|Статтю[^)]*(?:Закон|Розпорядж|редакці|змінено|доповнен|виключен)|Положення[^)]*(?:в редакції|доповнено|втратило))[^)]*?\)/gi,
  ];

  for (const re of patterns) {
    cleanText = cleanText.replace(re, (match) => {
      const trimmed = match.trim();
      if (trimmed.length > 0) serviceNotes.push(trimmed);
      return ' ';
    });
  }

  cleanText = cleanText.replace(/\s+([.,;:!?])/g, '$1').replace(/\s+/g, ' ').trim();
  return { cleanText, serviceNotes };
}

export function tokenizeWords(text: string): string[] {
  const norm = normalizeText(text);
  return norm.match(/[а-яіїєґa-z0-9’-]+/gi) ?? [];
}

export function tokenizeWithPunctuation(text: string): string[] {
  const norm = normalizeText(text);
  return norm.match(/[а-яіїєґa-z0-9’-]+|[.,;:!?()«»-]/gi) ?? [];
}

const IRREGULAR_LEMMAS: Record<string, string> = {
  днів: 'день',
  дня: 'день',
  дні: 'день',
  днях: 'день',
  днями: 'день',
  днем: 'день',
  місяців: 'місяць',
  місяця: 'місяць',
  місяці: 'місяць',
  місяцях: 'місяць',
  місяцем: 'місяць',
  років: 'рік',
  року: 'рік',
  роки: 'рік',
  роках: 'рік',
  році: 'рік',
  роком: 'рік',
  годин: 'година',
  години: 'година',
  годину: 'година',
  гривень: 'гривня',
  гривні: 'гривня',
  гривнях: 'гривня',
  відсотків: 'відсоток',
  відсотка: 'відсоток',
  відсотки: 'відсоток',
  процентів: 'процент',
  осіб: 'особа',
  особи: 'особа',
  особі: 'особа',
  особою: 'особа',
  особам: 'особа',
  особами: 'особа',
  статті: 'стаття',
  статтю: 'стаття',
  статтею: 'стаття',
  статей: 'стаття',
  статтях: 'стаття',
  статтями: 'стаття',
  частини: 'частина',
  частині: 'частина',
  частину: 'частина',
  частиною: 'частина',
  частин: 'частина',
  пункту: 'пункт',
  пункті: 'пункт',
  пункти: 'пункт',
  пунктів: 'пункт',
  пунктом: 'пункт',
  підпункту: 'підпункт',
  підпункті: 'підпункт',
  підпункти: 'підпункт',
  підпунктів: 'підпункт',
  підпунктом: 'підпункт',
  'зобов’язані': 'зобов’язаний',
  'зобов’язана': 'зобов’язаний',
  'зобов’язане': 'зобов’язаний',
  повинні: 'повинен',
  повинна: 'повинен',
  повинне: 'повинен',
  можуть: 'може',
  мають: 'має',
  мав: 'має',
  підлягають: 'підлягає',
  допускаються: 'допускається',
  вправі: 'вправі',
  забороняються: 'забороняється',
  'суб’єкта': 'суб’єкт',
  'суб’єкту': 'суб’єкт',
  'суб’єктів': 'суб’єкт',
  'суб’єктом': 'суб’єкт',
  органів: 'орган',
  органу: 'орган',
  органи: 'орган',
  органам: 'орган',
  органами: 'орган',
  органом: 'орган',
  керівника: 'керівник',
  керівнику: 'керівник',
  керівником: 'керівник',
  керівників: 'керівник',
  даних: 'дані',
  даним: 'дані',
  даними: 'дані',
  працівника: 'працівник',
  працівників: 'працівник',
  умов: 'умова',
  умови: 'умова',
  умовою: 'умова',
  умовах: 'умова',
  умовами: 'умова',
  випадку: 'випадок',
  випадків: 'випадок',
  випадках: 'випадок',
  випадки: 'випадок',
  розділу: 'розділ',
  розділі: 'розділ',
  глави: 'глава',
  главі: 'глава',
  закону: 'закон',
  законом: 'закон',
  законі: 'закон',
  законів: 'закон',
};

const FUNCTION_SYNONYM_MAP: Record<string, string> = {
  у: 'в',
  в: 'в',
  і: 'та',
  й: 'та',
  та: 'та',
  з: 'з',
  із: 'з',
  зі: 'з',
};

const UK_SUFFIXES = [
  'уватися',
  'юватися',
  'атися',
  'итися',
  'тися',
  'енням',
  'анням',
  'янням',
  'ості',
  'істю',
  'ями',
  'ами',
  'ові',
  'еві',
  'ого',
  'ому',
  'ими',
  'іми',
  'их',
  'іх',
  'ої',
  'ій',
  'ий',
  'им',
  'ім',
  'ою',
  'ею',
  'єю',
  'ах',
  'ях',
  'ам',
  'ям',
  'ом',
  'ем',
  'єв',
  'ів',
  'їв',
  'ує',
  'ює',
  'ає',
  'яє',
  'уть',
  'ють',
  'ать',
  'ять',
  'ий',
  'ій',
  'а',
  'я',
  'о',
  'е',
  'у',
  'ю',
  'и',
  'і',
];

export function lemmatizeUkWord(word: string, unifyFunctionVariants = false): string {
  const clean = normalizeText(word).replace(/^[«»().,;:!?-]+|[«»().,;:!?-]+$/g, '');
  if (!clean) return '';
  if (unifyFunctionVariants && FUNCTION_SYNONYM_MAP[clean]) {
    return FUNCTION_SYNONYM_MAP[clean];
  }
  if (IRREGULAR_LEMMAS[clean]) return IRREGULAR_LEMMAS[clean];
  if (clean.length <= 3 || /^\d+([.,]\d+)?$/.test(clean)) return clean;

  for (const suf of UK_SUFFIXES) {
    if (clean.endsWith(suf) && clean.length - suf.length >= 3) {
      return clean.slice(0, clean.length - suf.length);
    }
  }
  return clean;
}

export const NUMBER_WORDS_UK: Record<string, number> = {
  один: 1,
  одного: 1,
  одну: 1,
  однієї: 1,
  одному: 1,
  перший: 1,
  першого: 1,
  першої: 1,
  першу: 1,
  два: 2,
  двох: 2,
  дві: 2,
  другий: 2,
  другого: 2,
  другої: 2,
  другу: 2,
  три: 3,
  трьох: 3,
  третій: 3,
  третього: 3,
  третьої: 3,
  третю: 3,
  чотири: 4,
  чотирьох: 4,
  четвертий: 4,
  четвертого: 4,
  четвертої: 4,
  четверту: 4,
  'п’ять': 5,
  'п’яти': 5,
  'п’ятьох': 5,
  'п’ятий': 5,
  'п’ятого': 5,
  'п’ятої': 5,
  'п’яту': 5,
  шість: 6,
  шести: 6,
  шостий: 6,
  шостої: 6,
  сім: 7,
  семи: 7,
  сьомий: 7,
  вісім: 8,
  восьми: 8,
  'дев’ять': 9,
  'дев’яти': 9,
  десять: 10,
  десяти: 10,
  десятий: 10,
  десятиденний: 10,
  десятиденного: 10,
  дванадцять: 12,
  'п’ятнадцять': 15,
  'п’ятнадцяти': 15,
  двадцять: 20,
  двадцяти: 20,
  тридцять: 30,
  тридцяти: 30,
  тридцятиденний: 30,
  тридцятиденного: 30,
  сорок: 40,
  сорока: 40,
  'п’ятдесят': 50,
  шістдесят: 60,
  сімдесят: 70,
  вісімдесят: 80,
  'дев’яносто': 90,
  сто: 100,
  ста: 100,
  двісті: 200,
  триста: 300,
  'п’ятсот': 500,
  тисяча: 1000,
  тисячі: 1000,
};

export function parseUkrainianNumber(token: string): number | null {
  const norm = normalizeText(token).replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(norm)) {
    return Number(norm);
  }
  if (NUMBER_WORDS_UK[norm] !== undefined) {
    return NUMBER_WORDS_UK[norm];
  }
  return null;
}

/**
 * Compute LCS length of two string arrays using Hirschberg/DP optimization.
 */
export function lcsLength(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  // Swap to minimize memory
  if (a.length < b.length) return lcsLength(b, a);
  let prev = new Int32Array(b.length + 1);
  let curr = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = curr[j - 1] > prev[j] ? curr[j - 1] : prev[j];
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return prev[b.length];
}

export type LcsOp =
  | { type: 'equal'; oldIdx: number; newIdx: number; token: string }
  | { type: 'delete'; oldIdx: number; token: string }
  | { type: 'insert'; newIdx: number; token: string };

/**
 * Full word-level LCS alignment for two token sequences.
 */
export function alignTokensLcs(a: string[], b: string[]): LcsOp[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = dp[i - 1][j] >= dp[i][j - 1] ? dp[i - 1][j] : dp[i][j - 1];
      }
    }
  }

  const ops: LcsOp[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      ops.push({ type: 'equal', oldIdx: i - 1, newIdx: j - 1, token: a[i - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.push({ type: 'insert', newIdx: j - 1, token: b[j - 1] });
      j--;
    } else if (i > 0) {
      ops.push({ type: 'delete', oldIdx: i - 1, token: a[i - 1] });
      i--;
    }
  }
  ops.reverse();
  return ops;
}

/**
 * Canonical normalization for deterministic hash comparison across moved structural units:
 * ignores list-boundary trailing punctuation (';' vs '.') and surrounding noise.
 */
export function normalizeTextForHash(raw: string): string {
  return normalizeText(raw)
    .replace(/[.;:,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Isomorphic 128-bit deterministic hash (dual 64-bit FNV-1a + Murmur finalizer mix).
 * Safe in both browser (Vite client bundle) and Node.js server.
 */
export function deterministicHash128(input: string): string {
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x9e3779b97f4a7c15n;
  const FNV_PRIME = 0x100000001b3n;
  const MASK64 = 0xffffffffffffffffn;

  for (let i = 0; i < input.length; i++) {
    const code = BigInt(input.charCodeAt(i));
    h1 = ((h1 ^ code) * FNV_PRIME) & MASK64;
    h2 = ((h2 ^ (code + BigInt(i))) * 0xbf58476d1ce4e5b9n) & MASK64;
    h2 = ((h2 << 13n) | (h2 >> 51n)) & MASK64;
  }

  return h1.toString(16).padStart(16, '0') + h2.toString(16).padStart(16, '0');
}

export function computeNodeTextHash(rawText: string): string {
  const canonical = normalizeTextForHash(rawText);
  if (!canonical) return '';
  return deterministicHash128(canonical);
}

export function computeSubtreeContentHash(
  ownText: string,
  childSubtreeHashes: string[],
  nodeType?: string
): string {
  const canonicalOwn = normalizeTextForHash(ownText);
  const parts = nodeType
    ? [nodeType, canonicalOwn, ...childSubtreeHashes]
    : [canonicalOwn, ...childSubtreeHashes];
  return deterministicHash128(parts.join('\u0001'));
}

const CLAUSE_FAMILY = new Set(['частина', 'пункт', 'підпункт', 'абзац']);
const DIVISION_FAMILY = new Set(['розділ', 'глава']);

export function areNodeTypesMoveCompatible(typeA: string, typeB: string): boolean {
  if (typeA === typeB) return true;
  if (CLAUSE_FAMILY.has(typeA) && CLAUSE_FAMILY.has(typeB)) return true;
  if (DIVISION_FAMILY.has(typeA) && DIVISION_FAMILY.has(typeB)) return true;
  return false;
}

export interface HashMatchCandidate {
  id: string;
  nodeType: string;
  normalizedText: string;
  textHash: string;
  subtreeContentHash: string;
  relativeOrder: number; // 0..1 position inside act
  childCount: number;
}

export interface HashMatchedMovePair {
  oldId: string;
  newId: string;
  mode: 'subtree_hash' | 'text_hash';
}

/**
 * Deterministic structural-move matching based on node text hashes and subtree hashes.
 * Resolves 1-to-1 and duplicate moved units by compatibility & minimal positional shift,
 * preventing false 'вилучення' / 'додавання' pairs when paragraphs or clauses move.
 */
export function matchNodesByContentHashes(
  oldCandidates: HashMatchCandidate[],
  newCandidates: HashMatchCandidate[]
): HashMatchedMovePair[] {
  const usedOld = new Set<string>();
  const usedNew = new Set<string>();
  const matched: HashMatchedMovePair[] = [];

  const pairBucketByHash = (
    hashGetter: (c: HashMatchCandidate) => string,
    mode: 'subtree_hash' | 'text_hash',
    minTextLen: number
  ) => {
    const newByHash = new Map<string, HashMatchCandidate[]>();
    for (const nc of newCandidates) {
      if (usedNew.has(nc.id)) continue;
      if (nc.childCount === 0 && nc.normalizedText.length < minTextLen) continue;
      const h = hashGetter(nc);
      if (!h) continue;
      const arr = newByHash.get(h);
      if (arr) arr.push(nc);
      else newByHash.set(h, [nc]);
    }

    // Group old candidates by hash, match largest containers first (more children first)
    const sortedOld = [...oldCandidates].sort((a, b) => b.childCount - a.childCount);
    for (const oc of sortedOld) {
      if (usedOld.has(oc.id)) continue;
      if (oc.childCount === 0 && oc.normalizedText.length < minTextLen) continue;
      const h = hashGetter(oc);
      if (!h) continue;
      const bucket = newByHash.get(h);
      if (!bucket || bucket.length === 0) continue;

      let bestIdx = -1;
      let bestScore = -Infinity;
      for (let i = 0; i < bucket.length; i++) {
        const nc = bucket[i];
        if (usedNew.has(nc.id)) continue;
        if (!areNodeTypesMoveCompatible(oc.nodeType, nc.nodeType)) continue;
        // Prefer exact same nodeType, then closer relative position
        const typeBonus = oc.nodeType === nc.nodeType ? 1 : 0;
        const posScore = 1 - Math.abs(oc.relativeOrder - nc.relativeOrder);
        const score = typeBonus * 2 + posScore;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        const winner = bucket[bestIdx];
        usedOld.add(oc.id);
        usedNew.add(winner.id);
        matched.push({ oldId: oc.id, newId: winner.id, mode });
      }
    }
  };

  // Phase 1: Match full subtree content hashes first (entire moved paragraphs, clauses, or articles)
  pairBucketByHash((c) => c.subtreeContentHash, 'subtree_hash', 6);
  // Phase 2: Match full own-text hashes (moved container headings or moved clauses whose children changed)
  pairBucketByHash((c) => c.textHash, 'text_hash', 12);

  return matched;
}

