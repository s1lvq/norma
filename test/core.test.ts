import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyChanges } from '../src/core/classifier.ts';
import { buildComplianceDigest } from '../src/core/digest.ts';
import { matchActTrees } from '../src/core/matcher.ts';
import { validateDictionaries } from '../src/core/methodParams.ts';
import { DEFAULT_DICTIONARIES, DEFAULT_METHOD_PARAMS } from '../src/core/morphology.ts';
import { parseActToTree } from '../src/core/parser.ts';
import type { InternalDocumentRecord } from '../src/core/types.ts';

function compare(oldText: string, newText: string) {
  const oldTree = parseActToTree(oldText, 'old');
  const newTree = parseActToTree(newText, 'new');
  const matching = matchActTrees(oldTree, newTree, DEFAULT_METHOD_PARAMS);
  const { changes } = classifyChanges(oldTree, newTree, matching, DEFAULT_METHOD_PARAMS, DEFAULT_DICTIONARIES);
  return { oldTree, newTree, matching, changes };
}

function internalDoc(actCode: string, nodePath: string): InternalDocumentRecord {
  return {
    id: 1,
    scope: 'personal',
    createdByName: null,
    title: 'Політика',
    version: '1',
    owner: 'Юридичний відділ',
    createdAt: '2026-01-01 00:00:00',
    provisions: [{ id: 1, documentId: 1, clauseNo: 'п. 1', summary: 'Пункт', refs: [{ id: 1, actCode, nodePath }] }],
  };
}

const BASE = `Стаття 1. Загальні положення
1. Особа подає звіт.

Стаття 2. Заборони
1. Забороняється займатися підприємницькою діяльністю.`;

describe('classifier: removed norms', () => {
  it('rates the repeal of a prohibition at least as high as the addition of one', () => {
    const withoutProhibition = BASE.split('\n\nСтаття 2.')[0];
    const removed = compare(BASE, withoutProhibition).changes.find((c) => c.structType === 'вилучення');
    const added = compare(withoutProhibition, BASE).changes.find((c) => c.structType === 'додавання');
    assert.ok(removed && added);
    assert.ok(removed.contentTypes.includes('Модальність'));
    assert.ok(removed.significance >= added.significance);
  });
});

describe('digest', () => {
  const edited = BASE.replace('Особа подає звіт.', 'Особа подає звіт протягом 5 днів.');

  it('matches act codes exactly, not by substring', () => {
    const { oldTree, newTree, matching, changes } = compare(BASE, edited);
    const hit = buildComplianceDigest('1700-18', oldTree, newTree, matching, changes, [internalDoc('1700-18', 'ст. 1')]);
    const miss = buildComplianceDigest('1700-18', oldTree, newTree, matching, changes, [internalDoc('17', 'ст. 1')]);
    assert.equal(hit.totalProvisions, 1);
    assert.equal(miss.totalProvisions, 0);
  });

  it('flags a provision that refers to an article added in the new edition', () => {
    const withNewArticle = `${BASE}\n\nСтаття 3. Нове\n1. Особа зобов’язана повідомляти про конфлікт інтересів.`;
    const { oldTree, newTree, matching, changes } = compare(BASE, withNewArticle);
    const digest = buildComplianceDigest('1-test', oldTree, newTree, matching, changes, [internalDoc('1-test', 'ст. 3')]);
    assert.equal(digest.flaggedCount, 1);
  });
});

describe('dictionary validation', () => {
  it('accepts the defaults and rejects malformed dictionaries', () => {
    assert.doesNotThrow(() => validateDictionaries(DEFAULT_DICTIONARIES));
    assert.throws(() => validateDictionaries({ ...DEFAULT_DICTIONARIES, units: 'день' as never }), /units/);
    assert.throws(() => validateDictionaries({ ...DEFAULT_DICTIONARIES, weights: { 'Модальність': 2 } }), /\[0, 1\]/);
    assert.throws(() => validateDictionaries({} as never), /modality/);
  });
});
