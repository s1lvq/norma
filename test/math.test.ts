import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { solveMaxWeightAssignment } from '../src/core/hungarian.ts';
import { computeTextSimilarity, matchActTrees } from '../src/core/matcher.ts';
import { validateMethodParams } from '../src/core/methodParams.ts';
import { DEFAULT_METHOD_PARAMS, lcsLength, tokenizeWords } from '../src/core/morphology.ts';
import { parseActToTree } from '../src/core/parser.ts';

/** Детермінований ГПСЧ (mulberry32), щоб тести були відтворюваними. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bruteForceMaxAssignment(w: number[][]): number {
  const n = w.length;
  const m = w[0].length;
  let best = 0;
  const used = new Array(m).fill(false);
  const go = (row: number, sum: number) => {
    if (row === n) return void (best = Math.max(best, sum));
    go(row + 1, sum); // рядок може лишитися без пари
    for (let j = 0; j < m; j++) {
      if (used[j]) continue;
      used[j] = true;
      go(row + 1, sum + w[row][j]);
      used[j] = false;
    }
  };
  go(0, 0);
  return best;
}

describe('Hungarian algorithm (maximum-weight bipartite assignment)', () => {
  it('is optimal: equals brute force on random rectangular matrices', () => {
    const rand = rng(42);
    for (let trial = 0; trial < 200; trial++) {
      const n = 1 + Math.floor(rand() * 5);
      const m = 1 + Math.floor(rand() * 5);
      const w = Array.from({ length: n }, () => Array.from({ length: m }, () => rand()));
      const assignment = solveMaxWeightAssignment(w);
      const total = assignment.reduce((s, [i, j]) => s + w[i][j], 0);
      assert.ok(Math.abs(total - bruteForceMaxAssignment(w)) < 1e-9, `trial ${trial}`);
    }
  });

  it('returns a one-to-one assignment', () => {
    const rand = rng(7);
    const w = Array.from({ length: 6 }, () => Array.from({ length: 4 }, () => rand()));
    const pairs = solveMaxWeightAssignment(w);
    assert.equal(new Set(pairs.map(([i]) => i)).size, pairs.length);
    assert.equal(new Set(pairs.map(([, j]) => j)).size, pairs.length);
    assert.equal(pairs.length, 4);
  });

  it('handles empty input', () => {
    assert.deepEqual(solveMaxWeightAssignment([]), []);
    assert.deepEqual(solveMaxWeightAssignment([[]]), []);
  });
});

describe('Dice–LCS text similarity s(a, b) = 2·|LCS| / (|a| + |b|)', () => {
  const words = (s: string) => tokenizeWords(s);

  it('lies in [0, 1], is symmetric and equals 1 on identical texts', () => {
    const rand = rng(3);
    const vocab = ['особа', 'має', 'право', 'подати', 'звіт', 'строк', 'днів', 'закон', 'стаття', 'норма'];
    const sample = () => Array.from({ length: 1 + Math.floor(rand() * 12) }, () => vocab[Math.floor(rand() * vocab.length)]);
    for (let i = 0; i < 200; i++) {
      const a = sample();
      const b = sample();
      const sab = computeTextSimilarity(a, b);
      assert.ok(sab >= 0 && sab <= 1);
      assert.ok(Math.abs(sab - computeTextSimilarity(b, a)) < 1e-12);
      assert.equal(computeTextSimilarity(a, a), 1);
    }
  });

  it('LCS length satisfies |LCS| ≤ min(|a|, |b|)', () => {
    const a = words('особа зобов’язана подати звіт');
    const b = words('особа подати звіт у строк');
    assert.ok(lcsLength(a, b) <= Math.min(a.length, b.length));
    assert.equal(lcsLength(a, b), 3);
  });
});

describe('Method parameters', () => {
  it('accepts the defaults', () => {
    assert.doesNotThrow(() => validateMethodParams(DEFAULT_METHOD_PARAMS));
  });
  it('rejects weights that do not sum to 1 and values outside [0, 1]', () => {
    assert.throws(() => validateMethodParams({ ...DEFAULT_METHOD_PARAMS, wt: 0.9 }), /wt \+ wl \+ wp/);
    assert.throws(() => validateMethodParams({ ...DEFAULT_METHOD_PARAMS, theta: 1.2 }), /theta/);
    assert.throws(() => validateMethodParams({ ...DEFAULT_METHOD_PARAMS, delta: Number.NaN }), /delta/);
  });
});

describe('Tree matching invariants', () => {
  const act = `ЗАКОН УКРАЇНИ
Про тест

Стаття 1. Перша
1. Особа має право подати заяву.
2. Заява розглядається протягом 10 днів.

Стаття 2. Друга
1. Орган зобов’язаний видати довідку.`;

  it('matches an act with itself completely (identity)', () => {
    const a = parseActToTree(act, 'a');
    const b = parseActToTree(act, 'b');
    const result = matchActTrees(a, b, DEFAULT_METHOD_PARAMS);
    for (const id of a.orderedIds) {
      if (id === a.rootId) continue;
      assert.ok(result.oldToNew[id], `node ${id} must be matched`);
    }
    assert.ok(result.pairs.every((p) => p.similarity === 1));
  });

  it('produces a one-to-one mapping and similarities within [0, 1] after an edit', () => {
    const a = parseActToTree(act, 'a');
    const b = parseActToTree(act.replace('10 днів', '5 днів').replace('Друга', 'Інша назва'), 'b');
    const { pairs } = matchActTrees(a, b, DEFAULT_METHOD_PARAMS);
    assert.equal(new Set(pairs.map((p) => p.oldNodeId)).size, pairs.length);
    assert.equal(new Set(pairs.map((p) => p.newNodeId)).size, pairs.length);
    assert.ok(pairs.every((p) => p.similarity >= 0 && p.similarity <= 1 && [1, 2, 3].includes(p.passNo)));
  });
});
