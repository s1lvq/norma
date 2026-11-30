import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import {
  computeNodeTextHash,
  computeSubtreeContentHash,
  extractServiceNotes,
  normalizeText,
  normalizeTextForHash,
} from './morphology.ts';
import type { ActNode, ActTree, NodeType } from './types.ts';

const LEVEL_RANK: Record<NodeType, number> = {
  root: 0,
  розділ: 1,
  глава: 2,
  стаття: 3,
  частина: 4,
  пункт: 5,
  підпункт: 6,
  абзац: 7,
};

const SHORT_LABEL: Record<NodeType, string> = {
  root: '',
  розділ: 'розд.',
  глава: 'гл.',
  стаття: 'ст.',
  частина: 'ч.',
  пункт: 'п.',
  підпункт: 'пп.',
  абзац: 'абз.',
};

interface DetectedParagraph {
  nodeType: NodeType;
  label: string | null;
  text: string;
  serviceNotes: string[];
  isExcluded: boolean;
  serviceNoteOnly?: boolean;
  isDotStyle?: boolean;
}

function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function cleanExtractedLine(rawLine: string): string {
  let line = rawLine
    .replace(/\u00a0/g, ' ')
    .replace(/\[→\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?)])/g, '$1')
    .trim();

  // Normalize VRU HTML spaced sub-indices like "Стаття 172 - 4." -> "Стаття 172-4.",
  // "7 - 1)" -> "7-1)", "пунктами 2 - 12" -> "пунктами 2-12", "цифр \"188 - 45 \"" -> "цифр \"188-45\""
  for (let pass = 0; pass < 3; pass++) {
    const next = line
      .replace(
        /((?:Стаття|статт[яіюєюейямх]*|ст\.|пункт[уіаомиівх]*|п\.|частин[аиіоюуамх]*|ч\.|підпункт[уіаомиівх]*|пп\.|розділ[уіаомиівх]*|глав[аиіоюуамх]*|цифр(?:ами)?)\s+(?:\d+(?:-\d+)*,\s*)*["«]?)(\d+)\s+-\s+(\d+)/gi,
        '$1$2-$3'
      )
      .replace(/^(["«]?)(\d+)\s+-\s+(\d+)\s*([.)])/g, '$1$2-$3$4')
      .replace(/(["«]\d+(?:-\d+)+)\s+(["»])/g, '$1$2');
    if (next === line) break;
    line = next;
  }

  return line;
}

/**
 * Extract clean paragraphs from either VRU HTML ("Текст для друку" / web page) or plain text.
 */
function extractParagraphs(rawInput: string): { paragraphs: string[]; headerNotes: string[] } {
  const trimmed = rawInput.trim();
  const looksLikeHtml = /<(?:html|body|p|div|span|tr|td|h[1-6]|br)\b/i.test(trimmed);

  let lines: string[] = [];
  if (looksLikeHtml) {
    // Convert inline numeric superscripts (e.g. 172<sup>8</sup> or 172<sup>-8</sup>) into hyphenated index before stripping HTML tags
    const htmlPrepared = trimmed.replace(
      /(\d)\s*<sup[^>]*>\s*-?\s*(\d{1,3})\s*<\/sup>/gi,
      '$1-$2'
    );
    const $ = cheerio.load(htmlPrepared);
    $(
      'script, style, nav, header, footer, noscript, select, option, form, button, .noprint, .navbar, .breadcrumb, .alert'
    ).remove();

    const container = $('#article .txt, #article, .txt, .document-content, main, body').first();
    const hasContainer = container.length > 0;

    $('br').replaceWith('\n');
    const blockSelector = 'p, h1, h2, h3, h4, h5, li, div.rvps0, div.rvps1, div.rvps2, tr';
    const blocks = hasContainer ? container.find(blockSelector) : $(blockSelector);
    if (blocks.length > 0) {
      blocks.each((_, el) => {
        if ($(el).find('p, h1, h2, h3, h4, h5, tr').length > 0 && el.tagName !== 'tr') {
          return;
        }
        const text = cleanExtractedLine($(el).text());
        if (text) lines.push(text);
      });
    }
    if (lines.length === 0) {
      const rawTextBlock = hasContainer ? container.text() : $.root().text();
      lines = rawTextBlock
        .split(/\r?\n+/)
        .map((l) => cleanExtractedLine(l))
        .filter(Boolean);
    }
  } else {
    lines = trimmed
      .split(/\r?\n+/)
      .map((l) => cleanExtractedLine(l))
      .filter(Boolean);
  }

  const headerNotes: string[] = [];
  const rawParagraphs: string[] = [];
  let inCurlyHeaderBlock = false;
  let inParenHeaderBlock = false;
  let seenStructuralBody = false;

  const isTopBodyHeading = (s: string) =>
    /^(?:РОЗДІЛ|Розділ|ГЛАВА|Глава|Стаття|СТАТТЯ)\s+(?:[IVXLCDM]+|\d+)/.test(s);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!seenStructuralBody && isTopBodyHeading(line)) {
      seenStructuralBody = true;
      inCurlyHeaderBlock = false;
      inParenHeaderBlock = false;
    }

    // Skip/separate VRU portal edition banner ("Текст документа від 28.11.2026:")
    if (
      !seenStructuralBody &&
      i < 40 &&
      /^текст документа\s+(?:від|станом на)\s+\d{2}\.\d{2}\.\d{4}:?$/i.test(line)
    ) {
      headerNotes.push(line);
      continue;
    }

    if (
      !seenStructuralBody &&
      i < 30 &&
      /^(?:перейти|друк|версія для друку|назад|вгору|історія змін|картка документа|текст для друку|картка|текст|зміст документа|зберегти|перейти до тексту)$/i.test(
        line
      )
    ) {
      continue;
    }

    if (inCurlyHeaderBlock) {
      if (isTopBodyHeading(line)) {
        inCurlyHeaderBlock = false;
        seenStructuralBody = true;
      } else {
        headerNotes.push(line);
        if (line.includes('}')) {
          inCurlyHeaderBlock = false;
        }
        continue;
      }
    }

    if (inParenHeaderBlock) {
      if (isTopBodyHeading(line)) {
        inParenHeaderBlock = false;
        seenStructuralBody = true;
      } else {
        headerNotes.push(line);
        if (/\)\s*$/.test(line)) {
          inParenHeaderBlock = false;
        }
        continue;
      }
    }

    const isHeaderMetaStart =
      !seenStructuralBody &&
      i < 350 &&
      (/^\(?\s*\{?\s*із змінами,\s*внесеними згідно/i.test(line) ||
        /^(?:\(|{)?\s*(?:в редакції|офіційний вісник|відомості верховної ради|ввр,\s*\d{4})/i.test(
          line
        ) ||
        /^\{(?:зміни до закону|додатково\s+див|щодо\s+|у\s+тексті|текст\s+документа|див\.|вводиться\s+в\s+дію)/i.test(
          line
        ));

    if (isHeaderMetaStart) {
      headerNotes.push(line);
      if (line.includes('{') && !line.includes('}')) {
        inCurlyHeaderBlock = true;
      } else if (line.startsWith('(') && !/\)\s*$/.test(line)) {
        inParenHeaderBlock = true;
      }
      continue;
    }

    rawParagraphs.push(line);
  }

  // Merge two-line structural headings typical of data.rada.gov.ua .txt exports
  const paragraphs: string[] = [];
  const isStructuralStart = (s: string) =>
    /^(?:РОЗДІЛ|Розділ|ГЛАВА|Глава|Стаття|СТАТТЯ)\s+/i.test(s) ||
    /^[IVXLCDM]+\.\s+[А-ЯІЇЄҐA-Z]/.test(s) ||
    /^(?:ПРИКІНЦЕВІ|ПЕРЕХІДНІ)\b/i.test(s) ||
    /^\d+(?:\.\d+){0,4}(?:-\d+)?[.)]\s+/.test(s) ||
    /^[а-яіїєґa-z](?:-\d+)?\)\s+/i.test(s);

  for (let i = 0; i < rawParagraphs.length; i++) {
    const cur = rawParagraphs[i];
    const next = rawParagraphs[i + 1];
    const afterNext = rawParagraphs[i + 2];

    const bareSec = cur.match(/^(?:РОЗДІЛ|Розділ)\s+([IVXLCDM]+(?:-\d+)?|\d+(?:-\d+)?)\.?\s*$/i);
    if (bareSec && next && next.length < 220 && !isStructuralStart(next)) {
      paragraphs.push(`Розділ ${bareSec[1].toUpperCase()}. ${next}`);
      i++;
      continue;
    }

    const bareRoman = cur.match(/^([IVXLCDM]+)\.\s*$/);
    if (bareRoman && next && next.length < 220 && !isStructuralStart(next)) {
      paragraphs.push(`Розділ ${bareRoman[1].toUpperCase()}. ${next}`);
      i++;
      continue;
    }

    const bareChap = cur.match(/^(?:ГЛАВА|Глава)\s+([IVXLCDM]+(?:-\d+)?|\d+(?:-\d+)?)\.?\s*$/i);
    if (bareChap && next && next.length < 220 && !isStructuralStart(next)) {
      paragraphs.push(`Глава ${bareChap[1].toUpperCase()}. ${next}`);
      i++;
      continue;
    }

    const bareArt = cur.match(/^(?:Стаття|СТАТТЯ)\s+(\d+(?:-\d+)?)\.?\s*$/);
    if (
      bareArt &&
      next &&
      next.length < 180 &&
      !isStructuralStart(next) &&
      (!/[.!?]$/.test(next) || (afterNext !== undefined && isStructuralStart(afterNext)))
    ) {
      paragraphs.push(`Стаття ${bareArt[1]}. ${next}`);
      i++;
      continue;
    }

    paragraphs.push(cur);
  }

  return { paragraphs, headerNotes };
}

/**
 * Classify start of paragraph according to Ukrainian legislative structure rules.
 */
function detectNodeFromParagraph(rawLine: string, currentParentType: NodeType): DetectedParagraph {
  const { cleanText, serviceNotes } = extractServiceNotes(rawLine);

  // If the entire line was a VRU editorial note like "{Пункт 6 доповнено підпунктом 17...}",
  // do NOT turn it into a fake legal paragraph node!
  if (!cleanText && serviceNotes.length > 0) {
    return {
      nodeType: 'абзац',
      label: null,
      text: '',
      serviceNotes,
      isExcluded: false,
      serviceNoteOnly: true,
    };
  }

  const line = cleanText || rawLine;
  const isExcluded =
    /\{[^}]*(?:виключен|втратил[аио]\s+чинність)[^}]*\}/i.test(rawLine) ||
    /\([^)]*(?:виключен|втратил[аио]\s+чинність)[^)]*\)/i.test(rawLine);

  // 1. Розділ (word "Розділ" + Arabic/Roman number, Прикінцеві положення, OR Roman numeral heading e.g. "II. ОСНОВНІ НАПРЯМИ...")
  const mSection = line.match(
    /^(?:РОЗДІЛ|Розділ)\s+([IVXLCDM]+(?:-\d+)?|\d+(?:-\d+)?)\b\.?\s*(.*)$/i
  );
  if (mSection) {
    const label = mSection[1].toUpperCase();
    const titleRest = mSection[2]?.trim();
    return {
      nodeType: 'розділ',
      label,
      text: titleRest ? `Розділ ${label}. ${titleRest}` : `Розділ ${label}`,
      serviceNotes,
      isExcluded,
    };
  }

  const mRomanHeading = line.match(/^([IVXLCDM]{1,6})\.\s+([А-ЯІЇЄҐA-Z«"][^;!?]{2,180})$/);
  if (mRomanHeading && !/[.!?]$/.test(mRomanHeading[2].trim())) {
    const label = mRomanHeading[1].toUpperCase();
    const titleRest = mRomanHeading[2].trim();
    return {
      nodeType: 'розділ',
      label,
      text: `Розділ ${label}. ${titleRest}`,
      serviceNotes,
      isExcluded,
    };
  }

  if (/^(?:ПРИКІНЦЕВІ(?:\s+ТА\s+ПЕРЕХІДНІ)?\s+ПОЛОЖЕННЯ|ПЕРЕХІДНІ\s+ПОЛОЖЕННЯ)\b/i.test(line)) {
    return {
      nodeType: 'розділ',
      label: 'Прикінцеві положення',
      text: line,
      serviceNotes,
      isExcluded,
    };
  }

  // 2. Глава
  const mChapter = line.match(/^(?:ГЛАВА|Глава)\s+([IVXLCDM]+(?:-\d+)?|\d+(?:-\d+)?)\b\.?\s*(.*)$/i);
  if (mChapter) {
    const label = mChapter[1].toUpperCase();
    const titleRest = mChapter[2]?.trim();
    return {
      nodeType: 'глава',
      label,
      text: titleRest ? `Глава ${label}. ${titleRest}` : `Глава ${label}`,
      serviceNotes,
      isExcluded,
    };
  }

  // 3. Стаття (e.g. "Стаття 25.", "Стаття 25-1. Назва статті")
  const mArticle = line.match(/^(?:Стаття|СТАТТЯ)\s+(\d+(?:-\d+)?)\.?\s*(.*)$/);
  if (mArticle) {
    const bodyText = mArticle[2]?.trim() ? mArticle[2].trim() : line;
    return {
      nodeType: 'стаття',
      label: mArticle[1],
      text: bodyText,
      serviceNotes,
      isExcluded,
    };
  }

  // 4. Багаторівневий пункт (e.g. "14.1.36. Текст...")
  const mMultiPoint = line.match(/^(\d+(?:\.\d+){1,4})\.?\s+(.+)$/);
  if (mMultiPoint) {
    return {
      nodeType: 'пункт',
      label: mMultiPoint[1],
      text: mMultiPoint[2].trim(),
      serviceNotes,
      isExcluded,
      isDotStyle: true,
    };
  }

  // 5. Частина or Dot-numbered Пункт inside Положення/Розділ (e.g. "6. Апарат...")
  const mPart = line.match(/^(\d+(?:-\d+)?)\.\s+(.+)$/);
  if (mPart) {
    const nodeType: NodeType =
      currentParentType === 'розділ' || currentParentType === 'глава' || currentParentType === 'root'
        ? 'пункт'
        : 'частина';
    return {
      nodeType,
      label: mPart[1],
      text: mPart[2].trim(),
      serviceNotes,
      isExcluded,
      isDotStyle: nodeType === 'пункт',
    };
  }

  // 6. Пункт або Підпункт з дужкою (e.g. "16) ..." inside "6. Апарат..." is підпункт; directly under стаття/частина is пункт)
  const mPoint = line.match(/^(\d+(?:-\d+)?)\)\s*(.+)$/);
  if (mPoint) {
    const nodeType: NodeType =
      currentParentType === 'пункт' || currentParentType === 'підпункт' ? 'підпункт' : 'пункт';
    return {
      nodeType,
      label: mPoint[1],
      text: mPoint[2].trim(),
      serviceNotes,
      isExcluded,
    };
  }

  // 7. Підпункт (Cyrillic/Latin letter with closing parenthesis, e.g. "а) ..." or "б) ...")
  const mSubpoint = line.match(/^([а-яіїєґa-z](?:-\d+)?)\)\s*(.+)$/i);
  if (mSubpoint) {
    return {
      nodeType: 'підпункт',
      label: mSubpoint[1].toLowerCase(),
      text: mSubpoint[2].trim(),
      serviceNotes,
      isExcluded,
    };
  }

  // 8. Абзац (default)
  return {
    nodeType: 'абзац',
    label: null,
    text: line,
    serviceNotes,
    isExcluded,
  };
}

function buildNodePath(nodes: Record<string, ActNode>, nodeId: string): string {
  const parts: string[] = [];
  let cur: ActNode | undefined = nodes[nodeId];
  while (cur && cur.nodeType !== 'root') {
    const prefix = SHORT_LABEL[cur.nodeType];
    if (cur.label) {
      parts.push(`${prefix} ${cur.label}`);
    } else if (cur.nodeType === 'абзац') {
      parts.push(`абз. ${cur.position + 1}`);
    }
    cur = cur.parentId ? nodes[cur.parentId] : undefined;
  }
  parts.reverse();
  return parts.join(', ') || 'Акт';
}

/**
 * Parse raw HTML or plain text of a legal act edition into an ordered tree T = (V, E)
 * with bottom-up SHA-256 subtree hashes.
 */
export function parseActToTree(rawInput: string, editionTag = 'ed'): ActTree {
  const start = performance.now();
  const { paragraphs, headerNotes } = extractParagraphs(rawInput);

  const rootId = `${editionTag}:root`;
  const nodes: Record<string, ActNode> = {
    [rootId]: {
      id: rootId,
      nodeType: 'root',
      label: null,
      text: '',
      normalizedText: '',
      serviceNotes: [],
      parentId: null,
      position: 0,
      path: 'Акт',
      childrenIds: [],
      subtreeHash: '',
    },
  };

  const orderedIds: string[] = [rootId];
  const stack: ActNode[] = [nodes[rootId]];
  const dotPointIds = new Set<string>();
  let seq = 1;

  for (const rawLine of paragraphs) {
    // Peek at nearest non-same-level parent for dot vs paren nesting
    const topType = stack[stack.length - 1]?.nodeType ?? 'root';
    let effectiveParentType = topType;
    if (/^\d+(?:-\d+)?\)\s+/.test(rawLine)) {
      // Look up stack to see if we're under a dot-numbered 'пункт' (e.g. "6. ...")
      // rather than another paren-numbered 'пункт' (e.g. "1) ...")
      for (let sIdx = stack.length - 1; sIdx >= 0; sIdx--) {
        const sn = stack[sIdx];
        if (sn.nodeType === 'пункт' && dotPointIds.has(sn.id)) {
          effectiveParentType = 'пункт';
          break;
        }
        if (sn.nodeType === 'частина' || sn.nodeType === 'стаття' || sn.nodeType === 'розділ' || sn.nodeType === 'глава' || sn.nodeType === 'root') {
          effectiveParentType = sn.nodeType;
          break;
        }
      }
    }

    const detected = detectNodeFromParagraph(rawLine, effectiveParentType);

    if (detected.serviceNoteOnly) {
      if (orderedIds.length > 1) {
        const prevNode = nodes[orderedIds[orderedIds.length - 1]];
        prevNode.serviceNotes.push(...detected.serviceNotes);
      } else {
        headerNotes.push(...detected.serviceNotes);
      }
      continue;
    }

    const newRank = LEVEL_RANK[detected.nodeType];
    while (stack.length > 1 && LEVEL_RANK[stack[stack.length - 1].nodeType] >= newRank) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    const id = `${editionTag}:n${seq++}`;
    const pos = parent.childrenIds.length;

    const node: ActNode = {
      id,
      nodeType: detected.nodeType,
      label: detected.label,
      text: detected.text,
      normalizedText: normalizeText(detected.text),
      serviceNotes: detected.serviceNotes,
      parentId: parent.id,
      position: pos,
      path: '',
      childrenIds: [],
      subtreeHash: '',
      isExcluded: detected.isExcluded,
    };

    nodes[id] = node;
    parent.childrenIds.push(id);
    orderedIds.push(id);
    node.path = buildNodePath(nodes, id);
    if (detected.isDotStyle) {
      dotPointIds.add(id);
    }

    if (detected.nodeType !== 'абзац') {
      stack.push(node);
    }
  }

  // Bottom-up subtree hash calculation (punctuation-insensitive at clause boundaries)
  function computeSubtreeHash(nodeId: string): { structural: string; content: string } {
    const node = nodes[nodeId];
    const childResults = node.childrenIds.map((cid) => computeSubtreeHash(cid));
    const childStructHashes = childResults.map((r) => r.structural);
    const childContentHashes = childResults.map((r) => r.content);

    const payload = [node.nodeType, normalizeTextForHash(node.text), ...childStructHashes].join('\u0001');
    node.subtreeHash = sha256(payload);
    node.textHash = computeNodeTextHash(node.text);
    node.subtreeContentHash = computeSubtreeContentHash(node.text, childContentHashes);

    return { structural: node.subtreeHash, content: node.subtreeContentHash };
  }
  computeSubtreeHash(rootId);

  const parseTimeMs = Math.round((performance.now() - start) * 100) / 100;
  return {
    rootId,
    nodes,
    orderedIds,
    headerNotes,
    nodeCount: orderedIds.length - 1,
    parseTimeMs,
  };
}
