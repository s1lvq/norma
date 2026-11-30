import path from 'node:path';
import * as cheerio from 'cheerio';
import mammoth from 'mammoth';
import { extractText, getMeta, inspectPages } from 'unpdf';
import { parsePolicyDocument, type ParsedPolicyDocument } from '../core/policyParser.ts';

export class DocumentParseError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface FileParseResult {
  fileName: string;
  fileSizeBytes: number;
  format: 'docx' | 'pdf' | 'html' | 'rtf' | 'txt';
  pageCount?: number;
  parsed: ParsedPolicyDocument;
}

function htmlToStructuredText(html: string): string {
  const $ = cheerio.load(html);
  $('script, style, nav, footer, noscript').remove();

  const lines: string[] = [];

  function walkList($list: ReturnType<typeof $>, prefix: string): void {
    const isOrdered = $list.is('ol');
    let idx = 0;
    $list.children('li').each((_, li) => {
      idx++;
      const $li = $(li);
      const itemNum = isOrdered ? (prefix ? `${prefix}.${idx}` : `${idx}`) : '';
      // Extract own direct text / paragraphs before nested lists
      const $clone = $li.clone();
      $clone.children('ol, ul').remove();
      const ownText = $clone.text().replace(/\s+/g, ' ').trim();
      if (ownText) {
        if (isOrdered && !/^(?:п\.?\s*)?\d+(?:\.\d+)*[.)]\s/.test(ownText)) {
          lines.push(`${itemNum}. ${ownText}`);
        } else {
          lines.push(ownText);
        }
      }
      $li.children('ol, ul').each((__, sub) => {
        walkList($(sub), itemNum || prefix);
      });
    });
  }

  function walkContainer($el: ReturnType<typeof $>): void {
    $el.children().each((_, child) => {
      const $c = $(child);
      if ($c.is('ol, ul')) {
        walkList($c, '');
      } else if ($c.is('h1, h2, h3, h4, h5, h6, p, blockquote, li')) {
        const t = $c.text().replace(/\s+/g, ' ').trim();
        if (t) lines.push(t);
      } else if ($c.is('table')) {
        $c.find('tr').each((__, tr) => {
          const rowText = $(tr)
            .find('th, td')
            .map((___, cell) => $(cell).text().replace(/\s+/g, ' ').trim())
            .get()
            .filter(Boolean)
            .join(' — ');
          if (rowText) lines.push(rowText);
        });
      } else {
        walkContainer($c);
      }
    });
  }

  const $body = $('body');
  walkContainer($body.length > 0 ? $body : $.root());

  return lines.join('\n');
}

function decodeTextBuffer(buf: Buffer): string {
  // Strip UTF-8 BOM if present
  const cleanBuf = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.subarray(3) : buf;
  const utf8 = cleanBuf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('windows-1251').decode(cleanBuf);
  } catch {
    return utf8;
  }
}

function extractRtfText(buf: Buffer): string {
  const raw = buf.toString('latin1');
  // Decode \'hh bytes via windows-1251
  const win1251 = new TextDecoder('windows-1251');
  let out = raw
    .replace(/\{\\\*(?:[^{}]|\{[^{}]*\})*\}/g, ' ') // skip destination groups like fonttbl/colortbl/stylesheet
    .replace(/\\(?:par|line)\b\s?/g, '\n')
    .replace(/\\tab\b\s?/g, ' ')
    .replace(/\\u(-?\d+)\??/g, (_, code) => {
      const n = Number(code);
      const cp = n < 0 ? n + 65536 : n;
      return String.fromCharCode(cp);
    });

  // Convert runs of \'hh hex escapes
  out = out.replace(/(?:\\'[0-9a-fA-F]{2})+/g, (seq) => {
    const hexes = seq.match(/[0-9a-fA-F]{2}/g) ?? [];
    const bytes = new Uint8Array(hexes.map((h) => parseInt(h, 16)));
    return win1251.decode(bytes);
  });

  out = out
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\r\n?/g, '\n');

  return out;
}

function cleanPdfExtractedText(pagesText: string[]): string {
  const cleanedPages = pagesText.map((page) =>
    page
      .replace(/\r\n?/g, '\n')
      // Rejoin hyphenated Ukrainian/Latin line wraps in PDFs
      .replace(/([А-Яа-яІіЇїЄєҐґA-Za-z])-\n([А-Яа-яІіЇїЄєҐґA-Za-z])/g, '$1$2')
  );
  return cleanedPages.join('\n');
}

export async function parseUploadedInternalDocument(input: {
  fileName: string;
  buffer: Buffer;
  defaultActCode?: string;
  knownDocs?: Array<{ radaId: string; title: string }>;
}): Promise<FileParseResult> {
  const { fileName, buffer, defaultActCode, knownDocs } = input;
  const ext = path.extname(fileName).toLowerCase();

  if (buffer.length === 0) {
    throw new DocumentParseError('Завантажений файл порожній.');
  }

  let format: FileParseResult['format'];
  let extractedText = '';
  let pageCount: number | undefined;
  let pdfTitle: string | undefined;

  if (ext === '.doc') {
    throw new DocumentParseError(
      'Застарілий бінарний формат .doc (Word 97–2003) не підтримується напряму. Збережіть документ у форматі .docx або .pdf.',
      415
    );
  }

  if (ext === '.docx') {
    format = 'docx';
    try {
      const htmlRes = await mammoth.convertToHtml({ buffer });
      extractedText = htmlToStructuredText(htmlRes.value);
      if (!extractedText.trim()) {
        const rawRes = await mammoth.extractRawText({ buffer });
        extractedText = rawRes.value;
      }
    } catch {
      throw new DocumentParseError('Не вдалося прочитати .docx-файл. Переконайтеся, що файл не пошкоджений і не зашифрований паролем.');
    }
  } else if (ext === '.pdf') {
    format = 'pdf';
    try {
      const data = new Uint8Array(buffer);
      const [textRes, metaRes, pagesInspection] = await Promise.all([
        extractText(data, { mergePages: false }),
        getMeta(data).catch(() => null),
        inspectPages(data).catch(() => null),
      ]);
      pageCount = textRes.totalPages;
      pdfTitle = typeof metaRes?.info?.Title === 'string' ? metaRes.info.Title.trim() : undefined;
      const pagesArr = Array.isArray(textRes.text) ? textRes.text : [String(textRes.text ?? '')];
      extractedText = cleanPdfExtractedText(pagesArr);

      if (extractedText.replace(/\s+/g, '').length < 25) {
        const hasImages = pagesInspection?.pages.some((p: { imageCount: number }) => p.imageCount > 0);
        throw new DocumentParseError(
          hasImages
            ? 'Цей PDF-файл схожий на скан без текстового шару. Розпізнайте текст (OCR) або завантажте .docx-версію документа.'
            : 'У PDF-файлі не знайдено текстового вмісту.'
        );
      }
    } catch (err) {
      if (err instanceof DocumentParseError) throw err;
      throw new DocumentParseError('Не вдалося прочитати PDF-файл. Переконайтеся, що файл не пошкоджений і не захищений паролем.');
    }
  } else if (ext === '.html' || ext === '.htm') {
    format = 'html';
    extractedText = htmlToStructuredText(decodeTextBuffer(buffer));
  } else if (ext === '.rtf') {
    format = 'rtf';
    extractedText = extractRtfText(buffer);
  } else if (ext === '.txt' || ext === '.md') {
    format = 'txt';
    extractedText = decodeTextBuffer(buffer);
  } else {
    throw new DocumentParseError(
      `Непідтримуваний формат файлу (${ext || 'невідомий'}). Підтримуються: .docx, .pdf, .html, .rtf, .txt, .md.`,
      415
    );
  }

  if (!extractedText.trim()) {
    throw new DocumentParseError('У документі не виявлено тексту для аналізу.');
  }

  const parsed = parsePolicyDocument(extractedText, {
    fileName,
    defaultActCode,
    knownDocs,
    overrideTitle: pdfTitle && pdfTitle.length >= 6 && !/microsoft word|untitled/i.test(pdfTitle) ? pdfTitle : undefined,
  });

  return {
    fileName,
    fileSizeBytes: buffer.length,
    format,
    pageCount,
    parsed,
  };
}
