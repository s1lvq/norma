import { BUSINESS_PROFILES } from './actCatalog.ts';

export interface KnownActRef {
  radaId: string;
  title: string;
  aliases: string[];
  /** Optional historical/parliamentary law numbers like "1700-VII" -> "1700-18". */
  nregAliases?: string[];
}

export interface DetectedClauseRef {
  actCode: string;
  nodePath: string;
}

export interface ParsedPolicyClause {
  id: string;
  clauseNo: string;
  summary: string;
  sectionTitle: string | null;
  refs: DetectedClauseRef[];
}

export interface ParsedPolicyDocument {
  title: string;
  version: string;
  owner: string;
  primaryActCode: string;
  detectedActs: Array<{ radaId: string; title: string; refCount: number }>;
  clauses: ParsedPolicyClause[];
  rawTextPreview: string;
}

const BASE_KNOWN_ACTS: KnownActRef[] = [
  {
    radaId: '1700-18',
    title: 'Закон України «Про запобігання корупції»',
    aliases: ['запобігання корупції', 'антикорупційн'],
    nregAliases: ['1700-vii', '1700-18'],
  },
  {
    radaId: '2297-17',
    title: 'Закон України «Про захист персональних даних»',
    aliases: ['захист персональних даних', 'захисту персональних даних', 'персональних даних'],
    nregAliases: ['2297-vi', '2297-17'],
  },
  {
    radaId: '322-08',
    title: 'Кодекс законів про працю України (КЗпП)',
    aliases: ['кодекс законів про працю', 'кодексу законів про працю', 'кзпп'],
    nregAliases: ['322-08', '322-viii'],
  },
  {
    radaId: '2755-17',
    title: 'Податковий кодекс України (ПКУ)',
    aliases: ['податковий кодекс', 'податкового кодексу', 'податковому кодексі', 'пку'],
    nregAliases: ['2755-vi', '2755-17'],
  },
  {
    radaId: '435-15',
    title: 'Цивільний кодекс України (ЦКУ)',
    aliases: ['цивільний кодекс', 'цивільного кодексу', 'цивільному кодексі', 'цку'],
    nregAliases: ['435-iv', '435-15'],
  },
  {
    radaId: '436-15',
    title: 'Господарський кодекс України (ГКУ)',
    aliases: ['господарський кодекс', 'господарського кодексу', 'гку'],
    nregAliases: ['436-iv', '436-15'],
  },
  {
    radaId: '361-20',
    title: 'Закон України «Про запобігання та протидію легалізації (відмиванню) доходів»',
    aliases: ['відмиванню', 'легалізації', 'фінансового моніторингу', 'фінансовий моніторинг'],
    nregAliases: ['361-ix', '361-20'],
  },
  {
    radaId: '922-19',
    title: 'Закон України «Про публічні закупівлі»',
    aliases: ['публічні закупівлі', 'публічних закупівель'],
    nregAliases: ['922-viii', '922-19'],
  },
  {
    radaId: '889-19',
    title: 'Закон України «Про державну службу»',
    aliases: ['державну службу', 'державної служби'],
    nregAliases: ['889-viii', '889-19'],
  },
  {
    radaId: '2939-17',
    title: 'Закон України «Про доступ до публічної інформації»',
    aliases: ['доступ до публічної інформації', 'доступу до публічної інформації'],
    nregAliases: ['2939-vi', '2939-17'],
  },
  {
    radaId: '996-14',
    title: 'Закон України «Про бухгалтерський облік та фінансову звітність в Україні»',
    aliases: ['бухгалтерський облік', 'бухгалтерського обліку'],
    nregAliases: ['996-xiv', '996-14'],
  },
  {
    radaId: '2694-12',
    title: 'Закон України «Про охорону праці»',
    aliases: ['охорону праці', 'охорони праці'],
    nregAliases: ['2694-xii', '2694-12'],
  },
  {
    radaId: '755-15',
    title: 'Закон України «Про державну реєстрацію юридичних осіб, фізичних осіб - підприємців»',
    aliases: ['державну реєстрацію юридичних осіб', 'державної реєстрації юридичних осіб'],
    nregAliases: ['755-iv', '755-15'],
  },
  {
    radaId: '1023-12',
    title: 'Закон України «Про захист прав споживачів»',
    aliases: ['захист прав споживачів', 'захисту прав споживачів'],
    nregAliases: ['1023-xii', '1023-12'],
  },
  {
    radaId: '851-15',
    title: 'Закон України «Про електронні документи та електронний документообіг»',
    aliases: ['електронні документи', 'електронних документів'],
    nregAliases: ['851-iv', '851-15'],
  },
  {
    radaId: '2155-19',
    title: 'Закон України «Про електронну ідентифікацію та електронні довірчі послуги»',
    aliases: ['електронну ідентифікацію', 'електронні довірчі послуги', 'довірчі послуги'],
    nregAliases: ['2155-viii', '2155-19'],
  },
  {
    radaId: '1667-20',
    title: 'Закон України «Про стимулювання розвитку цифрової економіки в Україні» (Дія Сіті)',
    aliases: ['дія сіті', 'стимулювання розвитку цифрової економіки'],
    nregAliases: ['1667-ix', '1667-20'],
  },
  {
    radaId: '2121-14',
    title: 'Закон України «Про банки і банківську діяльність»',
    aliases: ['банки і банківську діяльність', 'банківську діяльність'],
    nregAliases: ['2121-iii', '2121-14'],
  },
  {
    radaId: '1591-20',
    title: 'Закон України «Про платіжні послуги»',
    aliases: ['платіжні послуги', 'платіжних послуг'],
    nregAliases: ['1591-ix', '1591-20'],
  },
  {
    radaId: '1953-20',
    title: 'Закон України «Про фінансові послуги та фінансові компанії»',
    aliases: ['фінансові послуги', 'фінансових послуг'],
    nregAliases: ['1953-ix', '1953-20'],
  },
  {
    radaId: '2473-19',
    title: 'Закон України «Про валюту і валютні операції»',
    aliases: ['валюту і валютні операції', 'валютні операції'],
    nregAliases: ['2473-viii', '2473-19'],
  },
  {
    radaId: '80731-10',
    title: 'Кодекс України про адміністративні правопорушення (КУпАП)',
    aliases: ['кодекс україни про адміністративні правопорушення', 'купап'],
    nregAliases: ['80731-10', '8073-x'],
  },
  {
    radaId: '2341-14',
    title: 'Кримінальний кодекс України (ККУ)',
    aliases: ['кримінальний кодекс', 'кримінального кодексу', 'кку'],
    nregAliases: ['2341-iii', '2341-14'],
  },
];

export function buildKnownActsCatalog(extraDocs: Array<{ radaId: string; title: string }> = []): KnownActRef[] {
  const map = new Map<string, KnownActRef>();
  for (const act of BASE_KNOWN_ACTS) {
    map.set(act.radaId.toLowerCase(), { ...act });
  }
  for (const profile of BUSINESS_PROFILES) {
    for (const act of profile.acts) {
      const key = act.radaId.toLowerCase();
      if (!map.has(key)) {
        const coreTitle = act.title
          .replace(/^Закон України\s*/i, '')
          .replace(/[«»"']/g, '')
          .replace(/^Про\s+/i, '')
          .toLowerCase()
          .trim();
        map.set(key, {
          radaId: act.radaId,
          title: act.title,
          aliases: coreTitle.length >= 5 ? [coreTitle] : [],
        });
      }
    }
  }
  for (const doc of extraDocs) {
    const key = doc.radaId.toLowerCase();
    const coreTitle = doc.title
      .replace(/^Закон України\s*/i, '')
      .replace(/[«»"']/g, '')
      .replace(/^Про\s+/i, '')
      .toLowerCase()
      .trim();
    const existing = map.get(key);
    if (existing) {
      if (coreTitle.length >= 5 && !existing.aliases.includes(coreTitle)) {
        existing.aliases.push(coreTitle);
      }
    } else {
      map.set(key, {
        radaId: doc.radaId,
        title: doc.title,
        aliases: coreTitle.length >= 5 ? [coreTitle] : [],
      });
    }
  }
  return Array.from(map.values());
}

export function getActLabel(radaId: string, extraDocs: Array<{ radaId: string; title: string }> = []): string {
  const catalog = buildKnownActsCatalog(extraDocs);
  const found = catalog.find((a) => a.radaId.toLowerCase() === radaId.toLowerCase());
  return found ? `${found.title} (${found.radaId})` : radaId;
}

const ORDINAL_MAP: Record<string, string> = {
  перш: '1',
  друг: '2',
  трет: '3',
  четверт: '4',
  'п’ят': '5',
  пят: '5',
  шост: '6',
  сьом: '7',
  восьм: '8',
  дев: '9',
  десят: '10',
};

function parseOrdinalOrDigit(token: string | undefined): string | null {
  if (!token) return null;
  const trimmed = token.trim().toLowerCase();
  if (/^\d+(?:-\d+)?$/.test(trimmed)) return trimmed;
  for (const [stem, digit] of Object.entries(ORDINAL_MAP)) {
    if (trimmed.startsWith(stem)) return digit;
  }
  return null;
}

function detectActsInText(text: string, catalog: KnownActRef[]): KnownActRef[] {
  const lower = text.toLowerCase().replace(/[«»"“”„‟]/g, '');
  const hits: KnownActRef[] = [];
  for (const act of catalog) {
    let matched = false;
    if (lower.includes(act.radaId.toLowerCase())) {
      matched = true;
    } else if (act.nregAliases?.some((nr) => lower.includes(nr.toLowerCase()))) {
      matched = true;
    } else if (act.aliases.some((alias) => lower.includes(alias.toLowerCase()))) {
      matched = true;
    }
    if (matched) hits.push(act);
  }
  return hits;
}

const OWNER_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /уповноважен[ийоа]+\s+з\s+антикорупційн[оїи]+\s+діяльності/i, label: 'Уповноважений з антикорупційної діяльності' },
  { re: /офіцер[ауом]*\s+із\s+захисту\s+(?:персональних\s+)?даних|\bDPO\b/i, label: 'Офіцер із захисту даних (DPO)' },
  { re: /юридичн[ийого]+\s+(?:відділ|департамент|управління)|юрисконсульт/i, label: 'Юридичний відділ' },
  { re: /(?:відділ|служба|менеджер)\s+комплаєнс|комплаєнс[-\s]?офіцер|комплаєнс[-\s]?підрозділ/i, label: 'Служба комплаєнсу' },
  { re: /відділ\s+кадрів|департамент\s+персоналу|\bHR[-\s]?відділ\b|управління\s+персоналом/i, label: 'Відділ кадрів (HR)' },
  { re: /головн[ийого]+\s+бухгалтер|фінансов[ийого]+\s+(?:відділ|департамент)/i, label: 'Фінансовий відділ' },
  { re: /служб[аиу]\s+інформаційної\s+безпеки|\bCISO\b|відділ\s+інформаційної\s+безпеки/i, label: 'Служба інформаційної безпеки' },
  { re: /служб[аиу]\s+охорони\s+праці|інженер\s+з\s+охорони\s+праці/i, label: 'Служба охорони праці' },
  { re: /тендерн[ийого]+\s+комітет|відділ\s+закупівель/i, label: 'Відділ закупівель' },
];

function cleanFilenameToTitle(fileName?: string): string {
  if (!fileName) return '';
  return fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectDocumentTitle(lines: string[], fileName?: string): string {
  const headLines = lines.slice(0, 18);
  const titleHeadRe =
    /^(?:ПОЛОЖЕННЯ|АНТИКОРУПЦІЙНА ПРОГРАМА|ПОЛІТИКА|ПОРЯДОК|ІНСТРУКЦІЯ|РЕГЛАМЕНТ|ПРАВИЛА|КОДЕКС|СТАНДАРТ|МЕТОДИКА|ПРОГРАМА|НАКАЗ|ДОГОВІР|МЕМОРАНДУМ)(?=\s|$)/i;

  for (let i = 0; i < headLines.length; i++) {
    const line = headLines[i];
    if (titleHeadRe.test(line) && !/затверджено|погоджено|введено в дію/i.test(line)) {
      const next = headLines[i + 1];
      if (
        next &&
        /^(?:про|щодо|з\s+питань|для|працівників|компанії|товариства|підприємства)(?=\s|$)/i.test(next) &&
        next.length < 140
      ) {
        return `${line} ${next}`.replace(/\s+/g, ' ').trim();
      }
      if (line.length >= 6 && line.length <= 160) {
        return line;
      }
    }
  }

  for (const line of headLines) {
    if (
      line.length >= 8 &&
      line.length <= 140 &&
      !/^(?:затверджено|погоджено|м\.?\s*київ|додаток|стр\.|сторінка|\d+[./-]\d+|«\d+»)/i.test(line) &&
      !/^розділ\s+[IVX\d]+/i.test(line) &&
      !/^\d+(?:\.\d+)*[.)]?\s+/.test(line)
    ) {
      return line;
    }
  }

  return cleanFilenameToTitle(fileName) || 'Внутрішній документ';
}

function detectVersion(text: string): string {
  const head = text.slice(0, 2500);
  const redMatch = head.match(/(?:редакція|ред\.?|версія|v\.?)\s*(?:від\s*)?(\d{2}\.\d{2}\.\d{4}|\d{4}(?:\.\d+)?|\d+\.\d+(?:\.\d+)?)/i);
  if (redMatch) {
    return `ред. ${redMatch[1]}`;
  }
  const approvedDate = head.match(/(?:затверджено|наказ(?:ом)?|протокол(?:ом)?)\s+[^.\n]{0,60}?(?:від\s+)?(\d{2}\.\d{2}\.\d{4})/i);
  if (approvedDate) {
    return `від ${approvedDate[1]}`;
  }
  return `ред. ${new Date().getFullYear()}`;
}

function detectOwner(text: string): string {
  const explicit = text.match(/(?:відповідальн(?:ий|а|і|им)\s*(?:підрозділ|особа|за\s+виконання)?\s*[:—-]\s*)([^\n.;]{3,80})/i);
  if (explicit) {
    return explicit[1].trim();
  }
  for (const { re, label } of OWNER_PATTERNS) {
    if (re.test(text)) return label;
  }
  return 'Юридичний відділ';
}

function extractArticleReferencesFromSentence(
  text: string,
  defaultActCode: string,
  catalog: KnownActRef[]
): DetectedClauseRef[] {
  const found: DetectedClauseRef[] = [];
  const seen = new Set<string>();

  const pushRef = (actCode: string, nodePath: string) => {
    const key = `${actCode}::${nodePath}`;
    if (!seen.has(key)) {
      seen.add(key);
      found.push({ actCode, nodePath });
    }
  };

  // Pick the nearest act mentioned around the match (after the match first, e.g. "ст. 28 Закону «...»", then before)
  const resolveActAt = (matchStart: number, matchEnd: number): string => {
    const afterSlice = text.slice(matchEnd, matchEnd + 140).split(/[;.\n](?=\s+[А-ЯІЇЄҐ])/)[0] ?? '';
    const afterActs = detectActsInText(afterSlice, catalog);
    if (afterActs.length > 0) return afterActs[0].radaId;

    const beforeStart = Math.max(0, matchStart - 160);
    const beforeSlice = text.slice(beforeStart, matchStart);
    const beforeActs = detectActsInText(beforeSlice, catalog);
    if (beforeActs.length > 0) return beforeActs[beforeActs.length - 1].radaId;

    return defaultActCode;
  };

  const ordWord =
    "(?:перш[оїау]|друг[оїау]|трет[ьоїяю]|четверт[оїау]|п['’]?ят[оїау]|шост[оїау]|сьом[оїау]|восьм[оїау]|дев['’]?ят[оїау]|десят[оїау]|\\d+(?:-\\d+)?)";

  // Pattern 1: "ч. 2 ст. 25", "частиною 1 статті 28", "п. 1 ч. 1 ст. 3"
  const partFirstRe = new RegExp(
    `(?:(?:п(?:ункт[уаі]*)?\\.?)\\s*(\\d+(?:\\.\\d+)*)\\s*,?\\s*)?(?:ч(?:астин[аиіую]*)?\\.?)\\s*(${ordWord})\\s*,?\\s*(?:ст(?:ат(?:т[яією]|ей))?\\.?)\\s*(\\d+(?:[-–]\\d+)?)`,
    'gi'
  );
  // Pattern 2: "ст. 28, ч. 1", "статті 25 частини другої", "ст. 25-1"
  const artFirstRe = new RegExp(
    `(?:ст(?:ат(?:т[яією]|ей))?\\.?)\\s*(\\d+(?:[-–]\\d+)?)(?:\\s*,?\\s*(?:ч(?:астин[аиіую]*)?\\.?)\\s*(${ordWord}))?(?:\\s*,?\\s*(?:п(?:ункт[уаі]*)?\\.?)\\s*(\\d+(?:\\.\\d+)*))?`,
    'gi'
  );
  // Pattern 3: list of articles "ст.ст. 25, 26, 28" or "статтями 25 та 26"
  const multiArtRe =
    /(?:ст\.?\s*ст\.?|статтями|статей|статтях)\s*(\d+(?:[-–]\d+)?(?:\s*(?:,|та|і|й)\s*\d+(?:[-–]\d+)?)+)/gi;

  const coveredSpans: Array<[number, number]> = [];
  const isCovered = (start: number, end: number) =>
    coveredSpans.some(([s, e]) => start >= s && end <= e);

  for (const m of text.matchAll(partFirstRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    coveredSpans.push([start, end]);
    const art = m[3].replace('–', '-');
    const part = parseOrdinalOrDigit(m[2]);
    const point = m[1];
    const parts = [`ст. ${art}`];
    if (part) parts.push(`ч. ${part}`);
    if (point) parts.push(`п. ${point}`);
    pushRef(resolveActAt(start, end), parts.join(', '));
  }

  for (const m of text.matchAll(artFirstRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    coveredSpans.push([start, end]);
    const art = m[1].replace('–', '-');
    const part = parseOrdinalOrDigit(m[2]);
    const point = m[3];
    const parts = [`ст. ${art}`];
    if (part) parts.push(`ч. ${part}`);
    if (point) parts.push(`п. ${point}`);
    pushRef(resolveActAt(start, end), parts.join(', '));
  }

  for (const m of text.matchAll(multiArtRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const act = resolveActAt(start, end);
    const nums = m[1].match(/\d+(?:[-–]\d+)?/g) ?? [];
    for (const n of nums) {
      pushRef(act, `ст. ${n.replace('–', '-')}`);
    }
  }

  return found;
}

export function parsePolicyDocument(
  rawText: string,
  options: {
    fileName?: string;
    defaultActCode?: string;
    knownDocs?: Array<{ radaId: string; title: string }>;
    overrideTitle?: string;
    overrideOwner?: string;
  } = {}
): ParsedPolicyDocument {
  const catalog = buildKnownActsCatalog(options.knownDocs);
  const normalizedRaw = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const lines = normalizedRaw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => {
      if (!l) return false;
      // Strip standalone page numbers like "- 3 -" or "Сторінка 2 з 10"
      if (/^(?:-\s*\d+\s*-|сторінка\s+\d+(?:\s+з\s+\d+)?|\d+\s*\/\s*\d+)$/i.test(l)) return false;
      return true;
    });

  const title = options.overrideTitle?.trim() || detectDocumentTitle(lines, options.fileName);
  const version = detectVersion(normalizedRaw);
  const owner = options.overrideOwner?.trim() || detectOwner(normalizedRaw);

  // Detect document-wide acts first so we have a smart fallback if a clause just says "цього Закону"
  const docWideActs = detectActsInText(normalizedRaw, catalog);
  let activeActCode = options.defaultActCode?.trim() || docWideActs[0]?.radaId || '1700-18';

  const clauses: Array<{
    id: string;
    clauseNo: string;
    fullText: string;
    sectionTitle: string | null;
  }> = [];

  let currentSection: string | null = null;
  let current: { id: string; clauseNo: string; fullText: string; sectionTitle: string | null } | null = null;
  let seq = 1;

  for (const line of lines) {
    // Section headings like "Розділ 1. Загальні положення" or "1. ЗАГАЛЬНІ ПОЛОЖЕННЯ" (top-level short heading)
    const sectionMatch = line.match(/^(?:розділ|глава)\s+([IVX\d]+)[.)]?\s+(.+)$/i);
    if (sectionMatch) {
      currentSection = line;
      current = null;
      continue;
    }

    // Numbered clause: "3.2. Text...", "п. 5.1 Text...", "1.1.1) Text...", "1) Text..."
    const clauseMatch = line.match(/^(?:п(?:ункт)?\.?\s*)?(\d+(?:\.\d+)+|\d+)[.)]\s+(.+)$/i);
    if (clauseMatch) {
      const num = clauseMatch[1];
      const body = clauseMatch[2].trim();
      // Single-level uppercase short line ("1. ЗАГАЛЬНІ ПОЛОЖЕННЯ") is a section header, not a clause
      if (!num.includes('.') && body.length < 70 && body === body.toUpperCase() && /[А-ЯІЇЄҐA-Z]/.test(body)) {
        currentSection = line;
        current = null;
        continue;
      }
      // Single-level short heading without a period at the end (e.g., "1. Загальні положення")
      if (!num.includes('.') && body.length < 55 && !/[.;:]$/.test(body) && !/ст(?:ат)?\.?\s*\d+/i.test(body)) {
        currentSection = line;
        current = null;
        continue;
      }
      current = {
        id: `c_${seq++}`,
        clauseNo: `п. ${num}`,
        fullText: body,
        sectionTitle: currentSection,
      };
      clauses.push(current);
      continue;
    }

    if (current) {
      // Append continuation line to current clause unless it's a signature block at the end
      if (/^(?:підпис|посада|м\.?\s*п\.?|затверджую|ознайомлен)/i.test(line)) {
        current = null;
      } else {
        current.fullText += ` ${line}`;
      }
    }
  }

  // Fallback: if document has no numbered clauses at all, split meaningful paragraphs mentioning legal refs
  if (clauses.length === 0) {
    const paragraphs = normalizedRaw
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter((p) => p.length >= 25);
    paragraphs.forEach((p, idx) => {
      clauses.push({
        id: `c_${idx + 1}`,
        clauseNo: `п. ${idx + 1}`,
        fullText: p,
        sectionTitle: null,
      });
    });
  }

  const parsedClauses: ParsedPolicyClause[] = [];
  const actRefCounts = new Map<string, number>();

  for (const c of clauses) {
    const explicitActs = detectActsInText(c.fullText, catalog);
    if (explicitActs.length > 0 && !options.defaultActCode) {
      activeActCode = explicitActs[0].radaId;
    }
    const fallbackCode = options.defaultActCode?.trim() || explicitActs[0]?.radaId || activeActCode;
    const refs = extractArticleReferencesFromSentence(c.fullText, fallbackCode, catalog);

    for (const r of refs) {
      actRefCounts.set(r.actCode, (actRefCounts.get(r.actCode) ?? 0) + 1);
    }

    const summary = c.fullText.length > 260 ? `${c.fullText.slice(0, 260).trimEnd()}…` : c.fullText;
    parsedClauses.push({
      id: c.id,
      clauseNo: c.clauseNo,
      summary,
      sectionTitle: c.sectionTitle,
      refs,
    });
  }

  const detectedActs = Array.from(actRefCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([radaId, refCount]) => {
      const info = catalog.find((a) => a.radaId.toLowerCase() === radaId.toLowerCase());
      return {
        radaId,
        title: info?.title ?? radaId,
        refCount,
      };
    });

  const primaryActCode =
    options.defaultActCode?.trim() ||
    detectedActs[0]?.radaId ||
    docWideActs[0]?.radaId ||
    '1700-18';

  return {
    title,
    version,
    owner,
    primaryActCode,
    detectedActs,
    clauses: parsedClauses,
    rawTextPreview: normalizedRaw.slice(0, 4000),
  };
}
