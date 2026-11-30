import {
  alignTokensLcs,
  DEFAULT_DICTIONARIES,
  lemmatizeUkWord,
  normalizeText,
  normalizeTextForHash,
  parseUkrainianNumber,
  tokenizeWithPunctuation,
  tokenizeWords,
} from './morphology.ts';
import { computeTextSimilarity, type MatchingResult } from './matcher.ts';
import type {
  ActNode,
  ActTree,
  ChangeRecord,
  ComparisonStats,
  DictionaryConfig,
  DiffFragment,
  MethodParams,
  SignificanceLevel,
  StructType,
} from './types.ts';

interface ExtractedRef {
  raw: string;
  articleLabel: string | null;
  partLabel: string | null;
  pointLabel: string | null;
  externalAct: string | null;
}

/** Порядкові числівники в усіх відмінках, що трапляються у посиланнях («частиною третьою статті 5»). */
const ORDINAL_FORMS: Array<[string, string[]]> = [
  ['1', ['перший', 'першого', 'першому', 'першим', 'першій', 'першу', 'першої', 'першою']],
  ['2', ['другий', 'другого', 'другому', 'другим', 'другій', 'другу', 'другої', 'другою']],
  ['3', ['третій', 'третього', 'третьому', 'третім', 'третю', 'третьої', 'третьою']],
  ['4', ['четвертий', 'четвертого', 'четвертому', 'четвертим', 'четвертій', 'четверту', 'четвертої', 'четвертою']],
  ['5', ['п’ятий', 'п’ятого', 'п’ятому', 'п’ятим', 'п’ятій', 'п’яту', 'п’ятої', 'п’ятою']],
  ['6', ['шостий', 'шостого', 'шостому', 'шостим', 'шостій', 'шосту', 'шостої', 'шостою']],
  ['7', ['сьомий', 'сьомого', 'сьомому', 'сьомим', 'сьомій', 'сьому', 'сьомої', 'сьомою']],
  ['8', ['восьмий', 'восьмого', 'восьмому', 'восьмим', 'восьмій', 'восьму', 'восьмої', 'восьмою']],
  ['9', ['дев’ятий', 'дев’ятого', 'дев’ятому', 'дев’ятим', 'дев’ятій', 'дев’яту', 'дев’ятої', 'дев’ятою']],
  ['10', ['десятий', 'десятого', 'десятому', 'десятим', 'десятій', 'десяту', 'десятої', 'десятою']],
];

const ORDINAL_TO_DIGIT: Record<string, string> = Object.fromEntries(
  ORDINAL_FORMS.flatMap(([digit, words]) => words.map((word) => [word, digit]))
);

function parseRefLabel(raw: string): string | null {
  const n = normalizeText(raw);
  if (/^\d+(?:-\d+)?(?:\.\d+)*$/.test(n)) return n;
  if (ORDINAL_TO_DIGIT[n]) return ORDINAL_TO_DIGIT[n];
  return null;
}

function extractReferencesFromText(text: string): ExtractedRef[] {
  const norm = normalizeText(text);
  const refs: ExtractedRef[] = [];

  // Part + Article combined e.g. "частини другої статті 25" or "частиною 3 статті 10"
  const partArtRe =
    /(?:частин[аиіоюу]|ч\.)\s+([а-яіїєґ’]+|\d+(?:-\d+)?)\s+(?:статт[іюяею]|ст\.)\s+(\d+(?:-\d+)?)/gi;
  let m: RegExpExecArray | null;
  while ((m = partArtRe.exec(norm)) !== null) {
    refs.push({
      raw: m[0],
      partLabel: parseRefLabel(m[1]),
      articleLabel: m[2],
      pointLabel: null,
      externalAct: null,
    });
  }

  // Standalone article e.g. "статті 25", "ст. 25-1"
  const artRe = /(?:статт[іюяею]|статтею|ст\.)\s+(\d+(?:-\d+)?)/gi;
  while ((m = artRe.exec(norm)) !== null) {
    if (!refs.some((r) => r.raw.includes(m![0]))) {
      refs.push({
        raw: m[0],
        articleLabel: m[1],
        partLabel: null,
        pointLabel: null,
        externalAct: null,
      });
    }
  }

  // Standalone part e.g. "частини четвертої", "ч. 3"
  const partRe = /(?:частин[аиіоюу]|ч\.)\s+([а-яіїєґ’]+|\d+(?:-\d+)?)/gi;
  while ((m = partRe.exec(norm)) !== null) {
    const lbl = parseRefLabel(m[1]);
    if (lbl && !refs.some((r) => r.raw.includes(m![0]))) {
      refs.push({
        raw: m[0],
        articleLabel: null,
        partLabel: lbl,
        pointLabel: null,
        externalAct: null,
      });
    }
  }

  // Point e.g. "пункту 2", "п. 14.1.36"
  const pointRe = /(?:пункт[уіаома]?|п\.)\s+(\d+(?:\.\d+)*(?:-\d+)?|[а-яіїєґ’]+)/gi;
  while ((m = pointRe.exec(norm)) !== null) {
    const lbl = parseRefLabel(m[1]);
    if (lbl) {
      refs.push({
        raw: m[0],
        articleLabel: null,
        partLabel: null,
        pointLabel: lbl,
        externalAct: null,
      });
    }
  }

  // External act reference e.g. "Закон України «...»" or "№ 1700-VII"
  const extRe = /(?:закон[а-яіїєґ]*\s+україни\s+«[^»]+»|№\s*\d+-[IVXLCDM\d]+)/gi;
  while ((m = extRe.exec(norm)) !== null) {
    refs.push({
      raw: m[0],
      articleLabel: null,
      partLabel: null,
      pointLabel: null,
      externalAct: m[0],
    });
    // Each further title in a list is its own reference.
    if (/^закон/i.test(m[0])) {
      const chainRe = /^\s*(?:,|та|і|й)\s*«([^»]+)»/i;
      let rest = norm.slice(extRe.lastIndex);
      let link: RegExpExecArray | null;
      while ((link = chainRe.exec(rest)) !== null) {
        const raw = `закону україни «${link[1]}»`;
        refs.push({ raw, articleLabel: null, partLabel: null, pointLabel: null, externalAct: raw });
        rest = rest.slice(link[0].length);
      }
    }
  }

  return refs;
}

function findAncestorArticle(tree: ActTree, nodeId: string): ActNode | null {
  let cur: ActNode | undefined = tree.nodes[nodeId];
  while (cur) {
    if (cur.nodeType === 'стаття') return cur;
    cur = cur.parentId ? tree.nodes[cur.parentId] : undefined;
  }
  return null;
}

function resolveRefNode(tree: ActTree, contextNodeId: string, ref: ExtractedRef): ActNode | null {
  if (ref.externalAct) return null;

  let articleNode: ActNode | null = null;
  if (ref.articleLabel) {
    for (const id of tree.orderedIds) {
      const n = tree.nodes[id];
      if (n.nodeType === 'стаття' && n.label === ref.articleLabel) {
        articleNode = n;
        break;
      }
    }
  } else {
    articleNode = findAncestorArticle(tree, contextNodeId);
  }

  if (ref.partLabel && articleNode) {
    for (const cid of articleNode.childrenIds) {
      const c = tree.nodes[cid];
      if (c.nodeType === 'частина' && c.label === ref.partLabel) return c;
    }
  }

  if (ref.pointLabel) {
    const scopeRoot = articleNode ?? tree.nodes[tree.rootId];
    const stack = [...scopeRoot.childrenIds];
    while (stack.length > 0) {
      const cid = stack.shift()!;
      const c = tree.nodes[cid];
      if (c.nodeType === 'пункт' && c.label === ref.pointLabel) return c;
      stack.push(...c.childrenIds);
    }
  }

  return articleNode;
}

function stripReferenceNumbers(text: string): string {
  return normalizeText(text)
    // Legislative structural references including plural/range forms (e.g. "пунктами 2, 2-1", "статтями 172-4-172-8")
    .replace(
      /(?:статт[яіюєюейямх]*|статтею|ст\.)\s+\d+(?:-\d+)?(?:\s*[-–,]\s*\d+(?:-\d+)?|\s+(?:і|та)\s+\d+(?:-\d+)?)*/gi,
      ' '
    )
    .replace(
      /(?:частин[аиіоюуамх]*|ч\.)\s+(?:\d+(?:-\d+)?|[а-яіїєґ’]+)(?:\s*[-–,]\s*(?:\d+(?:-\d+)?|[а-яіїєґ’]+)|\s+(?:і|та)\s+(?:\d+(?:-\d+)?|[а-яіїєґ’]+))*/gi,
      ' '
    )
    .replace(
      /(?:пункт[уіаомиівх]*|п\.)\s+(?:\d+(?:\.\d+)*(?:-\d+)?)(?:\s*[-–,]\s*\d+(?:\.\d+)*(?:-\d+)?|\s+(?:і|та)\s+\d+(?:\.\d+)*(?:-\d+)?)*/gi,
      ' '
    )
    .replace(
      /(?:підпункт[уіаомиівх]*|пп\.)\s+[а-яіїєґa-z0-9-]+(?:\s*[-–,]\s*[а-яіїєґa-z0-9-]+)*/gi,
      ' '
    )
    .replace(/(?:розділ[уіаомиівх]*|глав[аиіоюуамх]*)\s+[ivxlcdm\d-]+/gi, ' ')
    .replace(/№\s*\d+(?:[/-][a-zа-яіїєґ\d]+)*/gi, ' ')
    .replace(/\bвід\s+\d{1,2}\.\d{1,2}\.\d{2,4}(?:\s*р(?:оку|\.)?)?/gi, ' ')
    // Amending-act digit instructions & quoted item prefixes (e.g. 'цифр "188-45"', '"7-1)')
    .replace(/цифр(?:ами)?\s+[«"]?\d+(?:-\d+)*[»"]?/gi, ' ')
    .replace(/[«"]?\d+(?:-\d+)*\)/g, ' ');
}

interface QuantityHit {
  raw: string;
  value: number;
  unit: string;
}

const QUANTITATIVE_CONTEXT_RE =
  /(?:більш|менш|понад|розмір|кільк|строк|термін|ліміт|поріг|квот|ставк|сум[аиіуою]|вартіст|обсяг|не\s+пізніш|не\s+раніш|протягом|рівн|крат|частк|вік|стаж|досяг|щонайменш|щонайбільш|до\s+\d|від\s+\d+(?:\s+до|\s*%))/i;

/**
 * Stable key for unit words: the lemmatizer is not idempotent for a few irregular
 * forms (година/годин, гривня/гривень, тиждень/тижнів), so normalise twice and fold those.
 */
function unitKey(word: string): string {
  const key = lemmatizeUkWord(lemmatizeUkWord(word));
  if (key.startsWith('тиж')) return 'тиж';
  return key;
}

function extractQuantities(text: string, units: string[]): QuantityHit[] {
  const cleaned = stripReferenceNumbers(text);
  const words = tokenizeWords(cleaned);
  // Multi-word units ("робочий день") must be normalised word by word.
  const normUnits = units.map((u) => u.split(/\s+/).map(unitKey).join(' '));
  const hits: QuantityHit[] = [];

  for (let i = 0; i < words.length; i++) {
    // Hyphenated tokens like "2-12" or "188-45" are clause/article indices, not scalar quantities
    if (/^\d+(?:-\d+)+$/.test(words[i])) continue;

    const val = parseUkrainianNumber(words[i]);
    if (val === null) continue;

    // Look ahead 1-3 words for a unit (e.g. "робочих днів", "мінімальної заробітної плати")
    let matchedUnit = '';
    for (let span = 3; span >= 1; span--) {
      if (i + span < words.length) {
        const phrase = words
          .slice(i + 1, i + 1 + span)
          .map((w) => unitKey(w))
          .join(' ');
        const found = normUnits.find((u) => phrase === u || phrase.startsWith(u));
        if (found) {
          const unitWords = words.slice(i + 1, i + 1 + span);
          while (unitWords.length > 1 && unitWords[unitWords.length - 1].length <= 2) unitWords.pop();
          matchedUnit = unitWords.join(' ');
          break;
        }
      }
    }

    // Also handle compound Ukrainian adjectives like "десятиденний"
    if (!matchedUnit && /(?:денн|річн|місячн)/.test(words[i])) {
      matchedUnit = 'днів';
    }

    if (matchedUnit || words[i + 1] === '%') {
      const unitStr = matchedUnit || '%';
      hits.push({
        raw: `${words[i]} ${unitStr}`.trim(),
        value: val,
        unit: unitStr,
      });
    } else {
      const prevWindow = words.slice(Math.max(0, i - 5), i + 1).join(' ');
      if (QUANTITATIVE_CONTEXT_RE.test(prevWindow)) {
        hits.push({
          raw: words[i],
          value: val,
          unit: 'числове значення',
        });
      }
    }
  }
  return hits;
}

type ModalityClass = 'обов’язок' | 'право' | 'заборона';

function detectModalities(
  text: string,
  dict: DictionaryConfig['modality']
): Array<{ cls: ModalityClass; marker: string }> {
  const norm = normalizeText(text);
  const found: Array<{ cls: ModalityClass; marker: string; pos: number }> = [];

  // Check multi-word phrases first so "має право" is NOT misclassified as obligation "має"
  const ordered: Array<{ cls: ModalityClass; list: string[] }> = [
    { cls: 'заборона', list: [...dict.prohibition].sort((a, b) => b.length - a.length) },
    { cls: 'право', list: [...dict.right].sort((a, b) => b.length - a.length) },
    { cls: 'обов’язок', list: [...dict.obligation].sort((a, b) => b.length - a.length) },
  ];

  const occupiedRanges: Array<[number, number]> = [];
  const overlaps = (start: number, end: number) =>
    occupiedRanges.some(([s, e]) => start < e && end > s);

  for (const group of ordered) {
    for (const marker of group.list) {
      const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![а-яіїєґ’])${escaped}(?![а-яіїєґ’])`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = re.exec(norm)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (!overlaps(start, end)) {
          occupiedRanges.push([start, end]);
          found.push({ cls: group.cls, marker: m[0], pos: start });
        }
      }
    }
  }

  found.sort((a, b) => a.pos - b.pos);
  return found.map(({ cls, marker }) => ({ cls, marker }));
}

function detectConditionMarkers(text: string, markers: string[]): string[] {
  const norm = normalizeText(text);
  const sorted = [...markers].sort((a, b) => b.length - a.length);
  const hits: string[] = [];
  const occupied: Array<[number, number]> = [];

  for (const marker of sorted) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![а-яіїєґ’])${escaped}(?![а-яіїєґ’])`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(norm)) !== null) {
      const s = m.index;
      const e = s + m[0].length;
      if (!occupied.some(([os, oe]) => s < oe && e > os)) {
        occupied.push([s, e]);
        hits.push(m[0]);
      }
    }
  }
  return hits;
}

/**
 * Detect VRU portal index formatting artifacts where superscript sub-indices were concatenated
 * in legacy `.txt` exports vs hyphenated in `.html` / newer `.txt` exports:
 * e.g. "1728" vs "172-8", "212" vs "2-12", "18845" vs "188-45", "1724-1728" vs "172-4-172-8", "71" vs "7-1".
 */
function isPortalIndexFormatDiff(oldText: string, newText: string): boolean {
  const a = normalizeText(oldText);
  const b = normalizeText(newText);
  if (!a || !b || a === b) return false;
  if (!/\d+-\d+/.test(a) && !/\d+-\d+/.test(b)) return false;

  // Must consist solely of index characters (digits, hyphens, dots, punctuation/quotes)
  if (!/^[0-9.,;:()«»\s-]+$/.test(a) || !/^[0-9.,;:()«»\s-]+$/.test(b)) {
    return false;
  }

  const collapseDigitHyphens = (s: string) => s.replace(/(?<=\d)-(?=\d)/g, '').replace(/\s+/g, '');
  return collapseDigitHyphens(a) === collapseDigitHyphens(b);
}

function isEditorialEquivalent(oldText: string, newText: string): boolean {
  if (isPortalIndexFormatDiff(oldText, newText)) return true;

  const oldLemmas = tokenizeWords(oldText)
    .map((w) => lemmatizeUkWord(w, true))
    .filter(Boolean);
  const newLemmas = tokenizeWords(newText)
    .map((w) => lemmatizeUkWord(w, true))
    .filter(Boolean);

  if (oldLemmas.length !== newLemmas.length) return false;
  for (let i = 0; i < oldLemmas.length; i++) {
    if (oldLemmas[i] !== newLemmas[i]) return false;
  }
  return true;
}

/** Позиція маркера як окремого слова: «має» не збігається з частиною слова «приймає». */
function findWholeWordIndex(text: string, marker: string): number {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?<![а-яіїєґ’])${escaped}(?![а-яіїєґ’])`, 'i').exec(text);
  return match ? match.index : -1;
}

/** Власний текст вузла разом із текстом усіх нащадків: норма часто міститься в дочірніх пунктах. */
function subtreeText(tree: ActTree, node: ActNode): string {
  return [node.text, ...node.childrenIds.map((id) => subtreeText(tree, tree.nodes[id]))].join(' ');
}

function extractSubjectBeforeModal(
  sentence: string,
  modalMarkers: Array<{ cls: ModalityClass; marker: string }>
): string | null {
  if (modalMarkers.length === 0) return null;
  const norm = normalizeText(sentence);
  const idx = findWholeWordIndex(norm, modalMarkers[0].marker);
  if (idx <= 0) return null;
  const prefix = norm.slice(0, idx).trim();
  // Take trailing clause after comma/semicolon/colon
  const clause = prefix.split(/[,;:]/).pop()?.trim() ?? '';
  const words = tokenizeWords(clause);
  if (words.length === 0) return null;
  return words.slice(Math.max(0, words.length - 4)).join(' ');
}

function isPunctOnly(s: string): boolean {
  return s.replace(/[.,;:!?«»"'()[\]{}—–\-\s]/g, '').length === 0;
}

function stripLeadingEnum(text: string): string {
  return text
    .replace(/^(?:РОЗДІЛ|Розділ|ГЛАВА|Глава|Стаття|СТАТТЯ)\s+[IVXLCDM\d-]+(?:\.\s*|\s+)/i, '')
    .replace(/^\d+(?:\.\d+){0,4}(?:-\d+)?[.)]\s*/, '')
    .replace(/^[а-яіїєґa-z](?:-\d+)?\)\s*/i, '')
    .trim();
}

function truncateClean(text: string, maxLen = 88): string {
  const clean = text
    .replace(/\s+/g, ' ')
    .replace(/«\s+/g, '«')
    .replace(/\s+»/g, '»')
    .replace(/^[\s«»"',;:.()-]+/, '')
    .replace(/[\s«»"',;:.(-]+$/, '')
    .trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.55 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

function buildHumanContextPath(tree: ActTree, node: ActNode): string {
  const chain: ActNode[] = [];
  let cur: ActNode | undefined = node;
  while (cur && cur.nodeType !== 'root') {
    chain.push(cur);
    cur = cur.parentId ? tree.nodes[cur.parentId] : undefined;
  }
  chain.reverse();

  const headingNode = [...chain]
    .reverse()
    .find(
      (n) =>
        n.id !== node.id &&
        (n.nodeType === 'стаття' || n.nodeType === 'глава' || n.nodeType === 'розділ')
    );

  if (headingNode) {
    const headingClean = truncateClean(stripLeadingEnum(headingNode.text), 52);
    const shortMap: Record<string, string> = {
      розділ: 'Розд.',
      глава: 'Гл.',
      стаття: 'Ст.',
    };
    const prefix = `${shortMap[headingNode.nodeType] ?? ''} ${headingNode.label ?? ''}`.trim();
    const tail = chain
      .filter((n) => n.id !== headingNode.id && n.nodeType !== 'розділ')
      .map((n) => {
        const pMap: Record<string, string> = {
          глава: 'гл.',
          стаття: 'ст.',
          частина: 'ч.',
          пункт: 'п.',
          підпункт: 'пп.',
          абзац: `абз. ${n.position + 1}`,
        };
        if (n.nodeType === 'абзац') return `абз. ${n.position + 1}`;
        return `${pMap[n.nodeType] ?? n.nodeType} ${n.label ?? ''}`.trim();
      })
      .join(', ');

    const headPart = headingClean && headingClean.toLowerCase() !== prefix.toLowerCase()
      ? `${prefix} «${headingClean}»`
      : prefix;
    return tail ? `${headPart} → ${tail}` : headPart;
  }

  return node.path;
}

const ACTOR_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /Голов[аиіою]\s+Верховної\s+Ради\s+України/i, label: 'Голова ВРУ' },
  { re: /Керівник[аом]?\s+Апарату(?:\s+Верховної\s+Ради\s+України)?/i, label: 'Керівник Апарату' },
  { re: /Апарат[уом]?\s+Верховної\s+Ради\s+України/i, label: 'Апарат ВРУ' },
  { re: /комітет[уіаом]*\s+Верховної\s+Ради(?:\s+України)?/i, label: 'Комітет ВРУ' },
  { re: /Відділ[уом]?\s+зв[’']язків\s+з\s+органами\s+правосуддя/i, label: 'Відділ зв’язків з органами правосуддя' },
  { re: /Верховн(?:а|ої|ій|у|ою)\s+Рад(?:а|и|і|у|ою)\s+України/i, label: 'Верховна Рада України' },
  { re: /Кабінет[уом]?\s+Міністрів\s+України/i, label: 'Кабінет Міністрів України' },
  { re: /Національн(?:е|ого|ому)\s+агентств(?:о|а|у)\s+з\s+питань\s+запобігання\s+корупції/i, label: 'НАЗК' },
  { re: /адміністративн(?:их|ому|ий)\s+суд(?:ах|і|у|и)?/i, label: 'Адміністративні суди' },
  { re: /орган(?:ах|и|ів|ам)?\s+прокуратур[иі]/i, label: 'Прокуратура' },
  { re: /правоохоронн(?:их|і|им)\s+орган(?:ах|и|ів)?/i, label: 'Правоохоронні органи' },
  { re: /Національн(?:ій|ої|ій)\s+поліці[їя]/i, label: 'Національна поліція' },
  { re: /суб[’']єкт[аиіву]*\s+господарювання/i, label: 'Суб’єкт господарювання' },
  { re: /державн(?:ий|ого|ому|і|их)\s+службов(?:ець|ця|цю|ці|ців)/i, label: 'Державний службовець' },
  { re: /посадов(?:а|ої|ій|і|их)\s+особ(?:а|и|і|ам)/i, label: 'Посадова особа' },
  { re: /роботодав(?:ець|ця|цю|ці|ців)/i, label: 'Роботодавець' },
  { re: /працівник(?:а|у|ом|и|ів)?/i, label: 'Працівник' },
  { re: /платник(?:а|у|ом|и|ів)?\s+податк(?:у|ів)/i, label: 'Платник податків' },
  { re: /замовник(?:а|у|ом|и|ів)?/i, label: 'Замовник' },
  { re: /суб[’']єкт[аом]?\s+владних\s+повноважень/i, label: 'Суб’єкт владних повноважень' },
];

function extractAffectedActors(text: string): string[] {
  const hits: string[] = [];
  for (const { re, label } of ACTOR_PATTERNS) {
    if (re.test(text) && !hits.includes(label)) {
      hits.push(label);
      if (hits.length >= 3) break;
    }
  }
  return hits;
}

function buildTopicPhrase(rawText: string): string {
  const stripped = stripLeadingEnum(rawText);
  return truncateClean(stripped, 92);
}

function formatNodeRefShort(node: ActNode): string {
  const shortMap: Record<string, string> = {
    розділ: 'розд.',
    глава: 'гл.',
    стаття: 'ст.',
    частина: 'ч.',
    пункт: 'п.',
    підпункт: 'пп.',
    абзац: `абз. ${node.position + 1}`,
  };
  if (node.nodeType === 'абзац') return `абз. ${node.position + 1}`;
  return `${shortMap[node.nodeType] ?? node.nodeType} ${node.label ?? ''}`.trim();
}

function buildWordFragments(oldText: string, newText: string): DiffFragment[] {
  const tokensA = tokenizeWithPunctuation(oldText);
  const tokensB = tokenizeWithPunctuation(newText);
  const ops = alignTokensLcs(tokensA, tokensB);

  const fragments: DiffFragment[] = [];
  let i = 0;

  while (i < ops.length) {
    if (ops[i].type === 'equal') {
      i++;
      continue;
    }

    const startOpIdx = i;
    const oldTokens: string[] = [];
    const newTokens: string[] = [];

    while (i < ops.length && ops[i].type !== 'equal') {
      if (ops[i].type === 'delete') oldTokens.push(ops[i].token);
      else newTokens.push(ops[i].token);
      i++;
    }

    const ctxBefore = ops
      .slice(Math.max(0, startOpIdx - 6), startOpIdx)
      .filter((o) => o.type === 'equal')
      .map((o) => o.token)
      .join(' ');
    const ctxAfter = ops
      .slice(i, Math.min(ops.length, i + 6))
      .filter((o) => o.type === 'equal')
      .map((o) => o.token)
      .join(' ');

    const oldFrag = oldTokens.join(' ').replace(/\s+([.,;:!?])/g, '$1').trim();
    const newFrag = newTokens.join(' ').replace(/\s+([.,;:!?])/g, '$1').trim();

    if ((oldFrag || newFrag) && !(isPunctOnly(oldFrag) && isPunctOnly(newFrag))) {
      fragments.push({
        oldText: oldFrag,
        newText: newFrag,
        oldContext: `${ctxBefore} ${oldFrag} ${ctxAfter}`.replace(/\s+/g, ' ').trim(),
        newContext: `${ctxBefore} ${newFrag} ${ctxAfter}`.replace(/\s+/g, ' ').trim(),
      });
    }
  }

  return fragments;
}

export const RENAMED_ACT_REFERENCE = 'Оновлено назву акта в посиланні';
export const ADDED_ACT_REFERENCE = 'Додано посилання на акт';
export const EDITORIAL_NOTE = 'Примітка редакції';

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Two act titles that mostly share words: the same act after it was renamed. */
function sameActRenamed(oldRaw: string, newRaw: string): boolean {
  const words = (t: string) =>
    new Set(
      tokenizeWords(t.replace(/закон[а-яіїєґ]*\s+україни/gi, ' '))
        .filter((w) => w.length >= 4)
        .map((w) => lemmatizeUkWord(w))
    );
  const a = words(oldRaw);
  const b = words(newRaw);
  if (a.size < 2 || b.size < 2) return false;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / Math.min(a.size, b.size) >= 0.75;
}

/** Pronouns, determiners and connectors that do not change the substance of a norm. */
const FUNCTION_WORDS = new Set([
  'цей', 'цього', 'цьому', 'цим', 'ця', 'цієї', 'цю', 'ці', 'цих', 'цими',
  'той', 'того', 'тому', 'тим', 'та', 'тієї', 'ту', 'ті', 'тих', 'тими',
  'такий', 'такого', 'такому', 'таким', 'така', 'такої', 'таку', 'такі', 'таких', 'такими',
  'який', 'якого', 'якому', 'яким', 'яка', 'якої', 'яку', 'які', 'яких', 'якими', 'яке',
  'свій', 'свого', 'своєму', 'своїм', 'своя', 'своєї', 'свою', 'свої', 'своїх', 'своїми',
  'його', 'її', 'їх', 'нього', 'неї', 'них', 'ними', 'ньому', 'ній',
  'відповідний', 'відповідного', 'відповідному', 'відповідним', 'відповідна', 'відповідної',
  'відповідну', 'відповідні', 'відповідних', 'відповідними', 'відповідно',
  'зазначений', 'зазначеного', 'зазначеному', 'зазначених', 'зазначені', 'зазначена', 'зазначеної',
  'вказаний', 'вказаного', 'вказаних', 'вказані',
  'також', 'тощо', 'щодо', 'згідно', 'через', 'після', 'перед', 'разом',
]);

function isContentWord(word: string): boolean {
  return word.length >= 4 && !/^\d+$/.test(word) && !FUNCTION_WORDS.has(word.toLowerCase());
}

/**
 * Bump when classification rules change: saved comparisons with an older
 * version are recalculated the next time they are read.
 */
export const CLASSIFIER_VERSION = 6;

/* ---------- Term replacing a reference to another act ---------- */

export const TERM_FOR_REFERENCE = 'Заміна відсилки на визначений термін';

interface TermSubstitution {
  /** Inserted term, e.g. "малозабезпечених". */
  term: string;
  /** Title of the act the removed reference pointed to. */
  actTitle: string;
  /** Lower-cased start of the act title, used to recognise the reference among extracted refs. */
  actKey: string;
  /** The removed qualifier, e.g. ", які отримують допомогу відповідно до Закону України «…»". */
  removed: string;
}

function sharedPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Detects the drafting pattern where a long qualifier that refers to another act
 * ("сімей, які отримують допомогу відповідно до Закону України «Про … малозабезпеченим сім'ям»")
 * is replaced by a short term built from the same root ("малозабезпечених сімей").
 * The substitution is usually equivalent, but not always — callers must say "likely".
 */
function detectTermForReference(fragments: DiffFragment[]): TermSubstitution | null {
  const inserted = fragments
    .map((f) => f.newText)
    .filter((t) => t.trim())
    .join(' ');
  const removed = fragments
    .map((f) => f.oldText)
    .filter((t) => t.trim())
    .join(' ');
  if (!inserted || !removed) return null;

  // A term is short; a rewrite of the whole sentence is not this pattern.
  const insertedWords = tokenizeWords(inserted).filter((w) => w.length >= 5);
  if (insertedWords.length === 0 || insertedWords.length > 4) return null;
  if (tokenizeWords(removed).length < insertedWords.length + 3) return null;

  const actRe = /закон[а-яіїєґ]*\s+україни\s+«\s*([^»]+?)\s*»/gi;
  let m: RegExpExecArray | null;
  while ((m = actRe.exec(removed)) !== null) {
    const rawTitle = m[1].replace(/\s+/g, ' ').trim();
    const actTitle = rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1);
    const titleLemmas = tokenizeWords(actTitle)
      .filter((w) => w.length >= 5)
      .map((w) => lemmatizeUkWord(w));
    for (const word of insertedWords) {
      const lemma = lemmatizeUkWord(word);
      if (titleLemmas.some((t) => sharedPrefixLength(lemma, t) >= 7)) {
        return {
          term: inserted.replace(/\s+/g, ' ').trim(),
          actTitle,
          actKey: rawTitle.toLowerCase().slice(0, 24),
          removed: removed.replace(/\s+/g, ' ').replace(/^[,;\s]+/, '').trim(),
        };
      }
    }
  }
  return null;
}

function determineLevel(score: number): SignificanceLevel {
  if (score >= 0.7) return 'висока';
  if (score >= 0.3) return 'середня';
  return 'низька';
}

function findNearestMatchedAncestor(
  tree: ActTree,
  nodeId: string,
  map: Record<string, string>
): { oldOrNewId: string; mappedId: string } | null {
  let cur = tree.nodes[nodeId]?.parentId;
  while (cur) {
    if (map[cur]) return { oldOrNewId: cur, mappedId: map[cur] };
    cur = tree.nodes[cur]?.parentId ?? null;
  }
  return null;
}

function computeSameParentReorderedOldIds(
  oldTree: ActTree,
  newTree: ActTree,
  matching: MatchingResult
): Set<string> {
  const reordered = new Set<string>();
  for (const oldParentId of oldTree.orderedIds) {
    const oldParent = oldTree.nodes[oldParentId];
    if (!oldParent || oldParent.childrenIds.length < 2) continue;

    // Collect children whose matched counterpart sits in the SAME mapped parent
    const seq: Array<{ oldId: string; newPos: number }> = [];
    const expectedNewParent = matching.oldToNew[oldParentId];
    if (!expectedNewParent) continue;

    for (const cid of oldParent.childrenIds) {
      const nid = matching.oldToNew[cid];
      if (!nid) continue;
      const newChild = newTree.nodes[nid];
      if (!newChild || (newChild.parentId ?? newTree.rootId) !== expectedNewParent) continue;
      seq.push({ oldId: cid, newPos: newChild.position });
    }

    if (seq.length < 2) continue;

    // Compute Longest Increasing Subsequence (LIS) of newPos
    const n = seq.length;
    const dp = new Array<number>(n).fill(1);
    const parent = new Array<number>(n).fill(-1);
    let maxLen = 0;
    let maxEnd = 0;

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        if (seq[j].newPos < seq[i].newPos && dp[j] + 1 > dp[i]) {
          dp[i] = dp[j] + 1;
          parent[i] = j;
        }
      }
      if (dp[i] > maxLen) {
        maxLen = dp[i];
        maxEnd = i;
      }
    }

    const inLis = new Set<number>();
    let cur = maxEnd;
    while (cur !== -1) {
      inLis.add(cur);
      cur = parent[cur];
    }

    for (let i = 0; i < n; i++) {
      if (!inLis.has(i)) {
        reordered.add(seq[i].oldId);
      }
    }
  }
  return reordered;
}

function getStructType(
  u: ActNode,
  v: ActNode,
  oldTree: ActTree,
  newTree: ActTree,
  matching: MatchingResult,
  sameParentReordered: Set<string>
): StructType {
  const uParent = u.parentId ?? oldTree.rootId;
  const vParent = v.parentId ?? newTree.rootId;
  const mappedParent = matching.oldToNew[uParent];

  if (mappedParent !== undefined) {
    if (mappedParent !== vParent) {
      return 'переміщення';
    }
  } else {
    // uParent itself was unmatched: check if vParent is actually matched to a DIFFERENT old node
    const reverseMapped = matching.newToOld[vParent];
    if (reverseMapped !== undefined && reverseMapped !== uParent) {
      return 'переміщення';
    }

    // Check nearest matched ancestors across both trees (if ancestors diverged -> true move)
    const ancU = findNearestMatchedAncestor(oldTree, u.id, matching.oldToNew);
    const ancV = findNearestMatchedAncestor(newTree, v.id, matching.newToOld);
    if (ancU && ancV && ancU.mappedId !== ancV.oldOrNewId) {
      return 'переміщення';
    }

    // Fallback: compare structural parent paths if both parents exist outside root
    const uParentPath = u.parentId ? oldTree.nodes[u.parentId]?.path ?? '' : '';
    const vParentPath = v.parentId ? newTree.nodes[v.parentId]?.path ?? '' : '';
    if (uParentPath && vParentPath && uParentPath !== vParentPath) {
      return 'переміщення';
    }
  }

  // Same parent, but relative order among siblings explicitly swapped/reordered (e.g. moved paragraph 2 -> 1)
  if (sameParentReordered.has(u.id)) {
    return 'переміщення';
  }

  if ((u.label ?? '') !== (v.label ?? '')) {
    const uNormLabel = (u.label ?? '').replace(/-/g, '');
    const vNormLabel = (v.label ?? '').replace(/-/g, '');
    if (
      uNormLabel &&
      uNormLabel === vNormLabel &&
      /^\d+(?:-\d+)*$/.test(u.label ?? '') &&
      /^\d+(?:-\d+)*$/.test(v.label ?? '')
    ) {
      return 'без структурних змін';
    }
    return 'перенумерація';
  }
  return 'без структурних змін';
}

export interface ClassificationOutput {
  changes: ChangeRecord[];
  stats: ComparisonStats;
}

/**
 * When an article is "викладено в новій редакції", the diff sees most of its parts removed
 * and new ones added. Reporting a dozen separate removals is noise: fold them into one change.
 */
function collapseRestatedArticles(
  changes: ChangeRecord[],
  oldTree: ActTree,
  newTree: ActTree,
  matching: MatchingResult
): ChangeRecord[] {
  const groups = new Map<string, { removed: ChangeRecord[]; added: ChangeRecord[] }>();
  const groupOf = (key: string) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { removed: [], added: [] }));
    return g;
  };

  for (const c of changes) {
    if (c.structType === 'вилучення' && c.oldNodeId) {
      const art = findAncestorArticle(oldTree, c.oldNodeId);
      const mapped = art ? matching.oldToNew[art.id] : undefined;
      if (art && mapped && art.id !== c.oldNodeId) groupOf(mapped).removed.push(c);
    } else if (c.structType === 'додавання' && c.newNodeId) {
      const art = findAncestorArticle(newTree, c.newNodeId);
      if (art && art.id !== c.newNodeId) groupOf(art.id).added.push(c);
    }
  }

  const folded = new Set<number>();
  const merged: ChangeRecord[] = [];
  for (const [newArtId, g] of groups) {
    if (g.removed.length < 3 || g.added.length < 1) continue;
    const art = newTree.nodes[newArtId];
    const oldArtId = matching.newToOld[newArtId];
    const oldArt = oldArtId ? oldTree.nodes[oldArtId] : undefined;
    if (!art) continue;
    const all = [...g.removed, ...g.added];
    all.forEach((c) => folded.add(c.id));
    const significance = Math.max(...all.map((c) => c.significance));
    const ref = formatNodeRefShort(art);
    const oldText = g.removed.map((c) => c.oldFullText).join('\n');
    const newText = g.added.map((c) => c.newFullText).join('\n');
    merged.push({
      id: Math.min(...all.map((c) => c.id)),
      oldNodeId: oldArtId ?? null,
      newNodeId: newArtId,
      oldPath: oldArt?.path ?? art.path,
      newPath: art.path,
      contextPath: buildHumanContextPath(newTree, art),
      oldLabel: oldArt?.label ?? null,
      newLabel: art.label,
      nodeType: art.nodeType,
      structType: 'без структурних змін',
      contentTypes: ['Додавання або вилучення структурного елемента'],
      significance,
      level: determineLevel(significance),
      headline: `${capitalize(ref)} викладено в новій редакції`,
      legalEffect: 'Норму викладено в новій редакції',
      affectedActors: Array.from(new Set(all.flatMap((c) => c.affectedActors ?? []))),
      explanation: `вилучено ${g.removed.length} та додано ${g.added.length} структурних елементів — ${ref} фактично переписано; перевірте статтю повністю`,
      triggeredRuleDetails: [`Згорнуто ${all.length} змін у межах ${ref}: більшість частин замінено новими`],
      fragments: [{ oldText, newText, oldContext: '', newContext: '' }],
      oldFullText: oldText,
      newFullText: newText,
      oldServiceNotes: [],
      newServiceNotes: art.serviceNotes,
      passNo: null,
      similarity: 0,
    });
  }

  if (merged.length === 0) return changes;
  return [...changes.filter((c) => !folded.has(c.id)), ...merged];
}

/**
 * Classify structural and semantic changes across matched pairs and unmatched subtrees,
 * assign deterministic significance scores, and compute review reduction ratio.
 */
export function classifyChanges(
  oldTree: ActTree,
  newTree: ActTree,
  matching: MatchingResult,
  params: MethodParams,
  dicts: DictionaryConfig = DEFAULT_DICTIONARIES,
  analysisStartMs = performance.now()
): ClassificationOutput {
  const changes: ChangeRecord[] = [];
  let changeSeq = 1;
  const sameParentReordered = computeSameParentReorderedOldIds(oldTree, newTree, matching);

  // 1. Evaluate all matched pairs (u, v) ∈ M
  for (const pair of matching.pairs) {
    const u = oldTree.nodes[pair.oldNodeId];
    const v = newTree.nodes[pair.newNodeId];
    if (!u || !v || u.nodeType === 'root') continue;

    const structType = getStructType(u, v, oldTree, newTree, matching, sameParentReordered);
    const textsDiffer =
      u.normalizedText !== v.normalizedText &&
      normalizeTextForHash(u.text) !== normalizeTextForHash(v.text);

    if (structType === 'без структурних змін' && !textsDiffer) {
      const norm = (n: string) => normalizeText(n).replace(/\s+/g, ' ');
      const oldNotes = new Set(u.serviceNotes.map(norm));
      const AMENDMENT_HISTORY_RE =
        /(?:із\s+змінами|внесеними\s+згідно|згідно\s+із\s+закон|виключено|доповнено|в\s+редакції\s+закону|втратив\s+чинність)/i;
      const addedNotes = v.serviceNotes.filter((n) => !oldNotes.has(norm(n)) && !AMENDMENT_HISTORY_RE.test(n));
      if (addedNotes.length > 0) {
        const note = addedNotes[0].replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
        const isCourt = /конституційн/i.test(note);
        const w = dicts.weights[EDITORIAL_NOTE] ?? 0.15;
        changes.push({
          id: changeSeq++,
          oldNodeId: u.id,
          newNodeId: v.id,
          oldPath: u.path,
          newPath: v.path,
          contextPath: buildHumanContextPath(newTree, v),
          oldLabel: u.label,
          newLabel: v.label,
          nodeType: u.nodeType,
          structType,
          contentTypes: [EDITORIAL_NOTE],
          significance: w,
          level: determineLevel(w),
          headline: isCourt ? 'Рішення Конституційного Суду щодо норми' : 'Додано примітку редакції',
          legalEffect: EDITORIAL_NOTE,
          affectedActors: [],
          explanation: `текст норми не змінився; додано примітку: «${truncateClean(note, 220)}»`,
          triggeredRuleDetails: ['Нова службова примітка редакції без зміни тексту норми'],
          fragments: [],
          oldFullText: u.text,
          newFullText: v.text,
          oldServiceNotes: u.serviceNotes,
          newServiceNotes: v.serviceNotes,
          passNo: pair.passNo,
          similarity: pair.similarity,
        });
      }
      continue;
    }

    const contentTypes = new Set<string>();
    const explanations: string[] = [];
    const ruleDetails: string[] = [];
    let fragments: DiffFragment[] = [];
    let headlineNumSummary: string | null = null;
    let headlineModSummary: string | null = null;
    let headlineCondSummary: string | null = null;
    let headlineSubjSummary: string | null = null;
    let termSub: TermSubstitution | null = null;
    let headlineAddedAct: string | null = null;

    if (structType === 'перенумерація') {
      explanations.push(
        `${u.nodeType} ${u.label ?? ''} отримала новий номер ${v.label ?? ''}`.trim()
      );
      ruleDetails.push(`Структура: ${u.path} → ${v.path}`);
    } else if (structType === 'переміщення') {
      const levelNote = u.nodeType !== v.nodeType ? ` (${u.nodeType} → ${v.nodeType})` : '';
      explanations.push(
        `структурну одиницю переміщено${levelNote}: ${u.path} → ${v.path}`
      );
      ruleDetails.push(
        pair.similarity === 1 && pair.passNo === 3
          ? 'Переміщення за повним збігом змісту'
          : 'Переміщення між структурними позиціями'
      );
    }

    if (textsDiffer) {
      fragments = buildWordFragments(u.text, v.text);
      termSub = detectTermForReference(fragments);

      const editorialFrags = new Set<DiffFragment>();
      for (const frag of fragments) {
        // Step 5: Editorial & portal formatting equivalence check
        if (isPortalIndexFormatDiff(frag.oldText, frag.newText)) {
          editorialFrags.add(frag);
          contentTypes.add('Редакційна правка');
          ruleDetails.push(
            `Технічне форматування індексу порталом ВРУ: «${frag.oldText || '∅'}» → «${frag.newText || '∅'}»`
          );
          continue;
        }
        if (isEditorialEquivalent(frag.oldText, frag.newText)) {
          editorialFrags.add(frag);
          contentTypes.add('Редакційна правка');
          ruleDetails.push(`Редакційна правка: «${frag.oldText || '∅'}» → «${frag.newText || '∅'}»`);
          continue;
        }

        // Step 6a: Reference check using node mapping
        let oldRefs = extractReferencesFromText(frag.oldContext);
        let newRefs = extractReferencesFromText(frag.newContext);
        if (termSub) {
          const sub = termSub;
          const isReplaced = (r: ExtractedRef) =>
            Boolean(r.externalAct) && r.raw.toLowerCase().replace(/\s+/g, ' ').includes(sub.actKey);
          const hadReplaced = oldRefs.some(isReplaced) && !newRefs.some(isReplaced);
          oldRefs = oldRefs.filter((r) => !isReplaced(r));
          newRefs = newRefs.filter((r) => !isReplaced(r));
          if (hadReplaced && !contentTypes.has(TERM_FOR_REFERENCE)) {
            contentTypes.add(TERM_FOR_REFERENCE);
            explanations.push(
              `відсилку до Закону України «${sub.actTitle}» замінено терміном «${sub.term}» — ймовірно, рівнозначне скорочення; перевірте, чи термін визначено через той самий закон`
            );
            ruleDetails.push(
              `Спільний корінь терміна «${sub.term}» і назви акта «${sub.actTitle}»: вилучено «${sub.removed}»`
            );
          }
        }
        if (oldRefs.length > 0 || newRefs.length > 0) {
          const oldSig = oldRefs.map((r) => r.raw).join('; ');
          const newSig = newRefs.map((r) => r.raw).join('; ');
          if (oldSig !== newSig) {
            let isConsistentRenumber = false;
            if (oldRefs.length === 1 && newRefs.length === 1 && !oldRefs[0].externalAct && !newRefs[0].externalAct) {
              const targetOld = resolveRefNode(oldTree, u.id, oldRefs[0]);
              const targetNew = resolveRefNode(newTree, v.id, newRefs[0]);
              if (targetOld && targetNew && matching.oldToNew[targetOld.id] === targetNew.id) {
                isConsistentRenumber = true;
              }
            }

            const renamedAct =
              !isConsistentRenumber &&
              oldRefs.length === newRefs.length &&
              oldRefs.every((r, i) => {
                const n = newRefs[i];
                if (r.raw === n.raw) return true;
                return Boolean(r.externalAct && n.externalAct) && sameActRenamed(r.raw, n.raw);
              });

            const onlyAddedActs =
              !isConsistentRenumber &&
              newRefs.length > oldRefs.length &&
              oldRefs.every((r) => newRefs.some((n) => n.raw === r.raw)) &&
              newRefs.filter((n) => !oldRefs.some((r) => r.raw === n.raw)).every((n) => n.externalAct);

            if (onlyAddedActs) {
              const added = newRefs.filter((n) => !oldRefs.some((r) => r.raw === n.raw));
              contentTypes.add(ADDED_ACT_REFERENCE);
              const title = added[0].raw.match(/«([^»]+)»/)?.[1]?.trim() ?? added[0].raw;
              headlineAddedAct ??= `Додано посилання на закон «${truncateClean(capitalize(title), 70)}»`;
              explanations.push(`додано посилання на ${added.map((a) => `«${truncateClean(a.raw, 80)}»`).join(', ')}`);
              ruleDetails.push('До переліку актів додано новий акт; наявні посилання не змінилися');
            } else if (renamedAct) {
              contentTypes.add(RENAMED_ACT_REFERENCE);
              const changed = oldRefs.findIndex((r, i) => r.raw !== newRefs[i].raw);
              explanations.push(
                `оновлено назву акта в посиланні: «${truncateClean(oldRefs[changed].raw, 80)}» → «${truncateClean(newRefs[changed].raw, 80)}»`
              );
              ruleDetails.push('Назва акта в посиланні змінилася, але більшість слів збігається — ймовірно, той самий акт після перейменування');
            } else if (isConsistentRenumber) {
              contentTypes.add('Зміна посилання внаслідок перенумерації');
              explanations.push(
                `технічне оновлення посилання: «${oldRefs[0].raw}» → «${newRefs[0].raw}»`
              );
              ruleDetails.push(
                `Перехресне посилання оновлено відповідно до нової структури: «${oldRefs[0].raw}» → «${newRefs[0].raw}»`
              );
            } else {
              contentTypes.add('Посилання');
              explanations.push(
                `змінено посилання: «${oldSig || '—'}» → «${newSig || '—'}»`
              );
              ruleDetails.push(`Посилання вказує на інший елемент або реквізити акта`);
            }
          }
        }

        // Step 6b: Number or deadline check (with reference numbers stripped!)
        const oldNums = extractQuantities(frag.oldContext, dicts.units);
        const newNums = extractQuantities(frag.newContext, dicts.units);
        const oldNumSig = JSON.stringify(oldNums.map((q) => `${q.value}:${q.unit}`));
        const newNumSig = JSON.stringify(newNums.map((q) => `${q.value}:${q.unit}`));
        if (oldNumSig !== newNumSig && (oldNums.length > 0 || newNums.length > 0)) {
          let diffIdx = 0;
          while (
            diffIdx < oldNums.length &&
            diffIdx < newNums.length &&
            oldNums[diffIdx].value === newNums[diffIdx].value &&
            oldNums[diffIdx].unit === newNums[diffIdx].unit
          ) {
            diffIdx++;
          }
          const prev = oldNums[diffIdx]?.raw ?? oldNums[0]?.raw ?? 'відсутнє';
          const next = newNums[diffIdx]?.raw ?? newNums[0]?.raw ?? 'вилучено';
          if (prev !== next) {
            contentTypes.add('Число або строк');
            headlineNumSummary ??=
              prev === 'відсутнє'
                ? `Додано кількісний показник: ${next}`
                : next === 'вилучено'
                  ? `Вилучено кількісний показник: ${prev}`
                  : `Число/строк: ${prev} → ${next}`;
            explanations.push(`число/строк змінено з «${prev}» на «${next}»`);
            ruleDetails.push(`Правило числа/строку: ${prev} → ${next}`);
          }
        }

        // Step 6c: Modality check (multi-word markers evaluated first)
        const oldModFrag = detectModalities(frag.oldContext, dicts.modality);
        const newModFrag = detectModalities(frag.newContext, dicts.modality);
        const oldClasses = oldModFrag.map((m) => m.cls).join('+');
        const newClasses = newModFrag.map((m) => m.cls).join('+');
        if (oldClasses !== newClasses && (oldModFrag.length > 0 || newModFrag.length > 0)) {
          const fromMod = oldModFrag[0]?.cls ?? 'нейтральна норма';
          const toMod = newModFrag[0]?.cls ?? 'вилучено маркер';
          contentTypes.add('Модальність');
          headlineModSummary ??= `Характер норми: ${fromMod} → ${toMod}`;
          explanations.push(`модальність: ${fromMod} замінено на ${toMod}`);
          ruleDetails.push(
            `Маркер модальності: «${oldModFrag[0]?.marker ?? '—'}» → «${newModFrag[0]?.marker ?? '—'}»`
          );
        }

        // Step 6d: Condition or exception check
        const oldCond = detectConditionMarkers(frag.oldText, dicts.conditions);
        const newCond = detectConditionMarkers(frag.newText, dicts.conditions);
        const condInContextAdded = newCond.filter((c) => !oldCond.includes(c));
        const condInContextRemoved = oldCond.filter((c) => !newCond.includes(c));
        if (condInContextAdded.length > 0 || condInContextRemoved.length > 0) {
          contentTypes.add('Умова або виняток');
          if (condInContextAdded.length > 0 && condInContextRemoved.length > 0) {
            headlineCondSummary ??= `Умову змінено: «${condInContextRemoved[0]}» → «${condInContextAdded[0]}»`;
            explanations.push(
              `умову/виняток змінено: «${condInContextRemoved[0]}» → «${condInContextAdded[0]}»`
            );
          } else if (condInContextAdded.length > 0) {
            headlineCondSummary ??= `Додано умову/виняток («${condInContextAdded[0]}»)`;
            explanations.push(
              `додано умову/виняток із маркером «${condInContextAdded[0]}» («${frag.newText.slice(0, 90)}${frag.newText.length > 90 ? '…' : ''}»)`
            );
          } else {
            headlineCondSummary ??= `Скасовано умову/виняток («${condInContextRemoved[0]}»)`;
            explanations.push(
              `вилучено умову/виняток із маркером «${condInContextRemoved[0]}»`
            );
          }
          ruleDetails.push(
            `Маркер умови/винятку: додано [${condInContextAdded.join(', ') || '—'}], вилучено [${condInContextRemoved.join(', ') || '—'}]`
          );
        }

        // Step 6e: Subject check (noun phrase before modal marker)
        const subjOld = extractSubjectBeforeModal(frag.oldContext, oldModFrag);
        const subjNew = extractSubjectBeforeModal(frag.newContext, newModFrag);
        if (
          subjOld &&
          subjNew &&
          subjOld !== subjNew &&
          !isEditorialEquivalent(subjOld, subjNew) &&
          (frag.oldText.includes(subjOld.split(' ').pop() ?? '') ||
            frag.newText.includes(subjNew.split(' ').pop() ?? ''))
        ) {
          contentTypes.add('Суб’єкт');
          headlineSubjSummary ??= `Змінено суб’єкта: ${subjOld} → ${subjNew}`;
          explanations.push(`суб’єкт норми змінено: «${subjOld}» → «${subjNew}»`);
          ruleDetails.push(`Іменникова група перед модальним маркером: ${subjOld} → ${subjNew}`);
        }
      }

      // Step 6f: an act appended to a list of acts, judged on the whole texts
      if (![ADDED_ACT_REFERENCE, 'Посилання', RENAMED_ACT_REFERENCE].some((t) => contentTypes.has(t))) {
        const allOld = extractReferencesFromText(u.text).filter((r) => r.externalAct);
        const allNew = extractReferencesFromText(v.text).filter((r) => r.externalAct);
        const added = allNew.filter((n) => !allOld.some((r) => r.raw === n.raw));
        const removedActs = allOld.filter((r) => !allNew.some((n) => n.raw === r.raw));
        if (added.length > 0 && removedActs.length === 0) {
          const title = added[0].raw.match(/«([^»]+)»/)?.[1]?.trim() ?? added[0].raw;
          contentTypes.add(ADDED_ACT_REFERENCE);
          headlineAddedAct ??= `Додано посилання на закон «${truncateClean(capitalize(title), 70)}»`;
          explanations.push(`додано посилання на ${added.map((a) => `«${truncateClean(a.raw, 80)}»`).join(', ')}`);
          ruleDetails.push('До переліку актів додано новий акт; наявні посилання не змінилися');
        }
      }

      // Step 7: Other reformulation if no specific semantic rule fired.
      // Fragments already explained as editorial must not hide substantive ones.
      const nonEditorialFired = Array.from(contentTypes).some((t) => t !== 'Редакційна правка');
      const unexplained = fragments.filter((f) => !editorialFrags.has(f));
      if (!nonEditorialFired && unexplained.length > 0) {
        const rho = 1 - computeTextSimilarity(tokenizeWords(u.text), tokenizeWords(v.text));
        const substantiveChangedWords = unexplained.reduce((acc, frag) => {
          const oldW = tokenizeWords(frag.oldText).filter(isContentWord);
          const newW = tokenizeWords(frag.newText).filter(isContentWord);
          return acc + oldW.length + newW.length;
        }, 0);

        // Two or more meaningful words added/removed already change what the norm says
        // ("…результатів навчання", "…, створювач електронної печатки").
        if (rho > params.delta || substantiveChangedWords >= 2) {
          contentTypes.add('Інше переформулювання');
          explanations.push('суттєве переформулювання тексту положення');
          ruleDetails.push(
            `Оновлено ${Math.max(1, Math.round(rho * 100))}% слів положення (суттєва зміна формулювання)`
          );
        } else {
          contentTypes.add('Редакційна правка');
          explanations.push('незначна стилістична або пунктуаційна правка');
          ruleDetails.push(`Оновлено ${Math.round(rho * 100)}% слів положення (стилістична або пунктуаційна правка)`);
        }
      }
    }

    // Step 8: Significance score S(c) = max weight of active rules
    const activeWeights: number[] = [];
    for (const ct of contentTypes) {
      activeWeights.push(dicts.weights[ct] ?? 0.5);
    }
    if (structType === 'перенумерація' || structType === 'переміщення') {
      activeWeights.push(dicts.weights['Перенумерація або переміщення без зміни тексту'] ?? 0.2);
    }

    const significance = Math.round((activeWeights.length > 0 ? Math.max(...activeWeights) : 0.1) * 100) / 100;
    const level = determineLevel(significance);

    if (explanations.length === 0) {
      explanations.push('формулювання уточнено без зміни базових маркерів');
    }

    const affectedActors = extractAffectedActors(`${v.text} ${u.text}`);
    const contextPath = buildHumanContextPath(newTree, v);

    let legalEffect = 'Уточнення норми';
    let headline = '';

    if (!textsDiffer && structType === 'переміщення') {
      legalEffect = 'Перенесення норми';
      headline = `Перенесено без зміни змісту: ${formatNodeRefShort(u)} → ${formatNodeRefShort(v)}`;
    } else if (!textsDiffer && structType === 'перенумерація') {
      legalEffect = 'Перенумерація';
      headline = `Оновлено нумерацію: ${formatNodeRefShort(u)} → ${formatNodeRefShort(v)}`;
    } else if (contentTypes.has('Модальність')) {
      legalEffect = 'Зміна обов’язковості / права';
      headline = headlineModSummary ?? 'Змінено характер обов’язковості норми';
    } else if (contentTypes.has('Число або строк')) {
      legalEffect = 'Зміна строку / ліміту';
      headline = headlineNumSummary ?? 'Оновлено числове значення або строк';
    } else if (contentTypes.has('Умова або виняток')) {
      legalEffect = 'Додано умову / виняток';
      headline = headlineCondSummary ?? 'Змінено умови або винятки застосування';
    } else if (contentTypes.has('Суб’єкт')) {
      legalEffect = 'Зміна адресатів';
      headline = headlineSubjSummary ?? 'Змінено коло відповідальних суб’єктів';
    } else if (contentTypes.has(ADDED_ACT_REFERENCE) && headlineAddedAct && !contentTypes.has('Посилання')) {
      legalEffect = 'Зміна посилання';
      headline = headlineAddedAct;
    } else if (contentTypes.has(RENAMED_ACT_REFERENCE) && !contentTypes.has('Посилання') && !contentTypes.has('Інше переформулювання')) {
      legalEffect = 'Технічна правка';
      headline = 'Оновлено назву акта в посиланні';
    } else if (contentTypes.has(TERM_FOR_REFERENCE) && termSub) {
      legalEffect = 'Термін замість відсилки';
      headline = `Відсилку до закону замінено терміном «${truncateClean(termSub.term, 40)}»`;
    } else if (contentTypes.has('Посилання')) {
      legalEffect = 'Зміна посилання';
      headline = `Оновлено посилання у ${formatNodeRefShort(v)}`;
    } else if (contentTypes.has('Зміна посилання внаслідок перенумерації')) {
      legalEffect = 'Технічна правка';
      headline = `Оновлено посилання відповідно до нової нумерації`;
    } else if (contentTypes.has('Інше переформулювання')) {
      legalEffect = 'Уточнення норми';
      const hasLetters = (t: string) => /[а-яіїєґa-z]/i.test(t);
      const weight = (f: DiffFragment) =>
        tokenizeWords(f.oldText).filter(isContentWord).length + tokenizeWords(f.newText).filter(isContentWord).length;
      const firstFrag =
        [...fragments].filter((f) => hasLetters(f.oldText) || hasLetters(f.newText)).sort((a, b) => weight(b) - weight(a))[0] ??
        fragments[0];
      const oldClean = firstFrag ? truncateClean(firstFrag.oldText, 36) : '';
      const newClean = firstFrag ? truncateClean(firstFrag.newText, 36) : '';
      if (!firstFrag || (!oldClean && !newClean)) {
        headline = `Оновлено текст ${formatNodeRefShort(v)}`;
      } else if (!oldClean) {
        headline = `Доповнено текстом: «${truncateClean(firstFrag.newText, 58)}»`;
      } else if (!newClean) {
        headline = `Вилучено фрагмент: «${truncateClean(firstFrag.oldText, 58)}»`;
      } else {
        headline = `Замінено «${oldClean}» на «${newClean}»`;
      }
    } else {
      legalEffect = 'Технічна правка';
      headline = `Стилістичне уточнення у ${formatNodeRefShort(v)}`;
    }

    changes.push({
      id: changeSeq++,
      oldNodeId: u.id,
      newNodeId: v.id,
      oldPath: u.path,
      newPath: v.path,
      contextPath,
      oldLabel: u.label,
      newLabel: v.label,
      nodeType: u.nodeType,
      structType,
      contentTypes: Array.from(contentTypes),
      significance,
      level,
      headline,
      legalEffect,
      affectedActors,
      explanation: explanations.join('; '),
      triggeredRuleDetails: ruleDetails,
      fragments,
      oldFullText: u.text,
      newFullText: v.text,
      oldServiceNotes: u.serviceNotes,
      newServiceNotes: v.serviceNotes,
      passNo: pair.passNo,
      similarity: pair.similarity,
    });
  }

  // 2. Unmatched old subtrees -> Вилучення (collapsed to highest deleted ancestor)
  for (const uId of matching.unmatchedOldRoots) {
    const u = oldTree.nodes[uId];
    if (!u) continue;
    const structuralWeight = dicts.weights['Додавання або вилучення структурного елемента'] ?? 0.8;
    // Скасування заборони, обов'язку чи умови значить не менше, ніж їх запровадження.
    const removedText = subtreeText(oldTree, u);
    const removedModalities = detectModalities(removedText, dicts.modality);
    const removedConditions = detectConditionMarkers(removedText, dicts.conditions);
    const removedTags: string[] = ['Додавання або вилучення структурного елемента'];
    if (removedModalities.length > 0) removedTags.push('Модальність');
    if (removedConditions.length > 0) removedTags.push('Умова або виняток');
    const w = Math.max(
      structuralWeight,
      removedModalities.length > 0 ? (dicts.weights['Модальність'] ?? 1.0) : 0,
      removedConditions.length > 0 ? (dicts.weights['Умова або виняток'] ?? 0.9) : 0
    );
    const childSuffix = u.childrenIds.length > 0 ? ` (разом із ${u.childrenIds.length} складовими)` : '';
    const refShort = formatNodeRefShort(u);
    const topic = buildTopicPhrase(u.text);
    const contextPath = buildHumanContextPath(oldTree, u);
    const affectedActors = extractAffectedActors(u.text);

    changes.push({
      id: changeSeq++,
      oldNodeId: u.id,
      newNodeId: null,
      oldPath: u.path,
      newPath: '— (вилучено)',
      contextPath,
      oldLabel: u.label,
      newLabel: null,
      nodeType: u.nodeType,
      structType: 'вилучення',
      contentTypes: removedTags,
      significance: w,
      level: determineLevel(w),
      headline: topic ? `Вилучено ${refShort}: ${topic}` : `Вилучено ${refShort}`,
      legalEffect: 'Скасовано норму',
      affectedActors,
      explanation: `вилучено структурний елемент ${u.path}${childSuffix}`,
      triggeredRuleDetails: [`Вузол ${u.path} відсутній у новій редакції`],
      fragments: [{ oldText: u.text, newText: '', oldContext: u.text, newContext: '' }],
      oldFullText: u.text,
      newFullText: '',
      oldServiceNotes: u.serviceNotes,
      newServiceNotes: [],
      passNo: null,
      similarity: 0,
    });
  }

  // 3. Unmatched new subtrees -> Додавання
  for (const vId of matching.unmatchedNewRoots) {
    const v = newTree.nodes[vId];
    if (!v) continue;
    const w = dicts.weights['Додавання або вилучення структурного елемента'] ?? 0.8;
    const childSuffix = v.childrenIds.length > 0 ? ` (разом із ${v.childrenIds.length} складовими)` : '';
    const extraTags: string[] = ['Додавання або вилучення структурного елемента'];
    const addedText = subtreeText(newTree, v);
    const mods = detectModalities(addedText, dicts.modality);
    const conds = detectConditionMarkers(addedText, dicts.conditions);
    if (mods.length > 0) extraTags.push('Модальність');
    if (conds.length > 0) extraTags.push('Умова або виняток');

    const maxW = Math.max(
      w,
      mods.length > 0 ? (dicts.weights['Модальність'] ?? 1.0) : 0,
      conds.length > 0 ? (dicts.weights['Умова або виняток'] ?? 0.9) : 0
    );

    const refShort = formatNodeRefShort(v);
    const topic = buildTopicPhrase(v.text);
    const contextPath = buildHumanContextPath(newTree, v);
    const affectedActors = extractAffectedActors(v.text);

    let legalEffect = 'Нова норма';
    if (mods.some((m) => m.cls === 'заборона')) {
      legalEffect = 'Нове обмеження / заборона';
    } else if (mods.some((m) => m.cls === 'обов’язок') || /^(?:забезпечує|здійснює|подає|веде|готує)\b/i.test(stripLeadingEnum(v.text))) {
      legalEffect = 'Нове зобов’язання';
    } else if (mods.some((m) => m.cls === 'право') || /представництв|самопредставництв|участь\s+у\s+суд/i.test(v.text)) {
      legalEffect = 'Нове повноваження / право';
    } else if (conds.length > 0) {
      legalEffect = 'Додано умову / виняток';
    }

    const condHint = conds.length > 0 ? `; діє умова «${conds[0]}»` : '';
    const modHint = mods[0] ? ` (встановлено ${mods[0].cls})` : '';

    changes.push({
      id: changeSeq++,
      oldNodeId: null,
      newNodeId: v.id,
      oldPath: '— (нове положення)',
      newPath: v.path,
      contextPath,
      oldLabel: null,
      newLabel: v.label,
      nodeType: v.nodeType,
      structType: 'додавання',
      contentTypes: extraTags,
      significance: maxW,
      level: determineLevel(maxW),
      headline: topic ? `Додано ${refShort}: ${topic}` : `Додано ${refShort}`,
      legalEffect,
      affectedActors,
      explanation: `додано новий елемент ${v.path}${childSuffix}${modHint}${condHint}`,
      triggeredRuleDetails: [
        `Новий вузол ${v.path} з’явився у новій редакції`,
        ...(affectedActors.length > 0 ? [`Суб’єкти норми: ${affectedActors.join(', ')}`] : []),
      ],
      fragments: [{ oldText: '', newText: v.text, oldContext: '', newContext: v.text }],
      oldFullText: '',
      newFullText: v.text,
      oldServiceNotes: [],
      newServiceNotes: v.serviceNotes,
      passNo: null,
      similarity: 0,
    });
  }

  const collapsed = collapseRestatedArticles(changes, oldTree, newTree, matching);
  if (collapsed !== changes) {
    changes.length = 0;
    changes.push(...collapsed);
  }

  // Sort high significance first, then medium, then low
  changes.sort((a, b) => {
    if (b.significance !== a.significance) return b.significance - a.significance;
    return a.id - b.id;
  });

  const highCount = changes.filter((c) => c.level === 'висока').length;
  const mediumCount = changes.filter((c) => c.level === 'середня').length;
  const lowCount = changes.filter((c) => c.level === 'низька').length;
  const structuralCount = changes.filter((c) => c.structType !== 'без структурних змін').length;
  const nSig = highCount + mediumCount;
  const nAll = changes.length;
  const reviewReductionE = nAll > 0 ? Math.round((1 - nSig / nAll) * 1000) / 1000 : 1;

  const analysisTimeMs = Math.round((performance.now() - analysisStartMs) * 100) / 100;

  return {
    changes,
    stats: {
      totalNodesOld: oldTree.nodeCount,
      totalNodesNew: newTree.nodeCount,
      pass1Anchored: matching.pass1Count,
      pass2Matched: matching.pass2Count,
      pass3Moved: matching.pass3Count,
      alphaAnchorShare: matching.alphaAnchorShare,
      totalChanges: nAll,
      highCount,
      mediumCount,
      lowCount,
      structuralCount,
      reviewReductionE,
      analysisTimeMs,
    },
  };
}
