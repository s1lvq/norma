export interface InlineDiffSegment {
  type: 'equal' | 'delete' | 'insert';
  text: string;
}

function tokenizePreserveCase(text: string): string[] {
  const cleaned = text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  return cleaned.match(/[A-Za-zА-ЯІЇЄҐа-яіїєґ0-9’'-]+|[.,;:!?()«»—–/]+/g) ?? [];
}

function normalizeCmpToken(tok: string): string {
  return tok.toLowerCase().replace(/['`ʹ]/g, '’');
}

function isPunct(tok: string): boolean {
  return /^[.,;:!?()«»—–/]+$/.test(tok);
}

function joinTokensSmart(tokens: string[]): string {
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (i === 0) {
      out = t;
      continue;
    }
    if (/^[.,;:!?)]+$/.test(t)) {
      out += t;
    } else if (/^[(«]$/.test(tokens[i - 1])) {
      out += t;
    } else if (/^»$/.test(t)) {
      out += t;
    } else {
      out += ` ${t}`;
    }
  }
  return out;
}

/**
 * Compute clean, case-preserving word-level inline redline segments between oldText and newText.
 * Ignores isolated list-boundary punctuation swaps (e.g. '.' -> ';') unless surrounded by real word edits.
 */
export function computeInlineRedline(oldText: string, newText: string): InlineDiffSegment[] {
  const tokensA = tokenizePreserveCase(oldText);
  const tokensB = tokenizePreserveCase(newText);

  if (tokensA.length === 0 && tokensB.length === 0) return [];
  if (tokensA.length === 0) return [{ type: 'insert', text: newText }];
  if (tokensB.length === 0) return [{ type: 'delete', text: oldText }];

  // Guard huge paragraphs against slow quadratic DP
  if (tokensA.length * tokensB.length > 90000) {
    return [
      { type: 'delete', text: oldText },
      { type: 'insert', text: newText },
    ];
  }

  const n = tokensA.length;
  const m = tokensB.length;
  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));

  const normA = tokensA.map(normalizeCmpToken);
  const normB = tokensB.map(normalizeCmpToken);

  for (let i = 1; i <= n; i++) {
    const row = dp[i];
    const prevRow = dp[i - 1];
    const aTok = normA[i - 1];
    for (let j = 1; j <= m; j++) {
      if (aTok === normB[j - 1]) {
        row[j] = prevRow[j - 1] + 1;
      } else {
        row[j] = prevRow[j] >= row[j - 1] ? prevRow[j] : row[j - 1];
      }
    }
  }

  const rawOps: Array<{ type: 'equal' | 'delete' | 'insert'; token: string }> = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && normA[i - 1] === normB[j - 1]) {
      rawOps.push({ type: 'equal', token: tokensB[j - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      rawOps.push({ type: 'insert', token: tokensB[j - 1] });
      j--;
    } else if (i > 0) {
      rawOps.push({ type: 'delete', token: tokensA[i - 1] });
      i--;
    }
  }
  rawOps.reverse();

  // Merge adjacent ops of same type into crisp strings
  const merged: Array<{ type: 'equal' | 'delete' | 'insert'; tokens: string[] }> = [];
  for (const op of rawOps) {
    // Convert standalone trailing ';' vs '.' replacement noise to plain equal new token
    const prev = merged[merged.length - 1];
    if (prev && prev.type === op.type) {
      prev.tokens.push(op.token);
    } else {
      merged.push({ type: op.type, tokens: [op.token] });
    }
  }

  // Collapse pure punctuation delete+insert pairs (e.g. '.' -> ';') into clean equal
  const collapsed: InlineDiffSegment[] = [];
  for (let k = 0; k < merged.length; k++) {
    const cur = merged[k];
    const next = merged[k + 1];
    if (
      cur.type === 'delete' &&
      next?.type === 'insert' &&
      cur.tokens.every(isPunct) &&
      next.tokens.every(isPunct)
    ) {
      collapsed.push({ type: 'equal', text: joinTokensSmart(next.tokens) });
      k++;
      continue;
    }
    collapsed.push({ type: cur.type, text: joinTokensSmart(cur.tokens) });
  }

  return collapsed;
}
