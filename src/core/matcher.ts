import { solveMaxWeightAssignment } from './hungarian.ts';
import {
  areNodeTypesMoveCompatible,
  computeNodeTextHash,
  computeSubtreeContentHash,
  lcsLength,
  lemmatizeUkWord,
  matchNodesByContentHashes,
  tokenizeWords,
  type HashMatchCandidate,
} from './morphology.ts';
import type { ActNode, ActTree, MatchPair, MethodParams, NodeType } from './types.ts';

export interface MatchingResult {
  pairs: MatchPair[];
  oldToNew: Record<string, string>;
  newToOld: Record<string, string>;
  unmatchedOldRoots: string[];
  unmatchedNewRoots: string[];
  pass1Count: number;
  pass2Count: number;
  pass3Count: number;
  alphaAnchorShare: number;
}

const TOP_DOWN_NODE_TYPES: NodeType[] = [
  'розділ',
  'глава',
  'стаття',
  'частина',
  'пункт',
  'підпункт',
  'абзац',
];

function collectSubtreeWords(tree: ActTree, nodeId: string, out: string[] = []): string[] {
  const node = tree.nodes[nodeId];
  if (!node) return out;
  if (node.normalizedText) {
    out.push(...tokenizeWords(node.normalizedText));
  }
  for (const cid of node.childrenIds) {
    collectSubtreeWords(tree, cid, out);
  }
  return out;
}

function buildFreqMap(words: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of words) {
    m.set(w, (m.get(w) ?? 0) + 1);
  }
  return m;
}

function multisetStats(
  freqA: Map<string, number>,
  lenA: number,
  freqB: Map<string, number>,
  lenB: number
): { dice: number; overlap: number } {
  if (lenA === 0 && lenB === 0) return { dice: 1, overlap: 1 };
  if (lenA === 0 || lenB === 0) return { dice: 0, overlap: 0 };

  let common = 0;
  const [smaller, larger] = freqA.size <= freqB.size ? [freqA, freqB] : [freqB, freqA];
  for (const [w, cA] of smaller) {
    const cB = larger.get(w);
    if (cB) common += Math.min(cA, cB);
  }

  return {
    dice: (2 * common) / (lenA + lenB),
    overlap: common / Math.min(lenA, lenB),
  };
}

function wordOverlapRatio(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let common = 0;
  for (const w of setA) {
    if (setB.has(w)) common++;
  }
  return (2 * common) / (setA.size + setB.size);
}

/**
 * Dice-LCS text similarity: s_text(u, v) = 2 * |LCS(a, b)| / (|a| + |b|)
 * Guarded against O(N^2) DP on massive chapters (> 450 words) using linear-time multiset Dice.
 */
export function computeTextSimilarity(wordsA: string[], wordsB: string[]): number {
  if (wordsA.length === 0 && wordsB.length === 0) return 1;
  if (wordsA.length === 0 || wordsB.length === 0) return 0;
  if (Math.max(wordsA.length, wordsB.length) > 450) {
    const stats = multisetStats(buildFreqMap(wordsA), wordsA.length, buildFreqMap(wordsB), wordsB.length);
    return stats.dice < 0.12 ? 0 : stats.dice;
  }
  if (wordOverlapRatio(wordsA, wordsB) < 0.12) return 0;
  const lcs = lcsLength(wordsA, wordsB);
  return (2 * lcs) / (wordsA.length + wordsB.length);
}

function getNodeTextHash(tree: ActTree, node: ActNode): string {
  if (node.textHash !== undefined) return node.textHash;
  node.textHash = computeNodeTextHash(node.text);
  return node.textHash;
}

function getNodeSubtreeContentHash(tree: ActTree, node: ActNode): string {
  if (node.subtreeContentHash !== undefined) return node.subtreeContentHash;
  const childHashes = node.childrenIds.map((cid) => getNodeSubtreeContentHash(tree, tree.nodes[cid]));
  node.subtreeContentHash = computeSubtreeContentHash(node.text, childHashes);
  return node.subtreeContentHash;
}

/**
 * Four-Stage Hierarchical Tree Matching Algorithm:
 * 1. Pass 1: Unique 1-to-1 subtree hash anchors (+ ordered descendants)
 * 2. Pass 2: Container-aware Hungarian BFS + bottom-up ancestor bridge
 * 3. Pass 3a: Morphology hash-based structural move matching (full node text + subtree content hashes)
 * 4. Pass 3b: Cross-parent & cross-clause-level similarity move search (exact/lemma LCS >= theta_m)
 */
/**
 * True when one paragraph is the word-for-word start of the other, i.e. the norm was
 * extended ("третя особа;" → "третя особа, у тому числі суб’єкт …") or cut short.
 * Plain similarity scores such pairs low because the lengths differ a lot.
 */
function isWordPrefixExtension(a: string, b: string): boolean {
  const wa = tokenizeWords(a);
  const wb = tokenizeWords(b);
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (short.length < 2 || long.length === short.length) return false;
  for (let i = 0; i < short.length; i++) {
    if (short[i] !== long[i]) return false;
  }
  return true;
}

export function matchActTrees(
  oldTree: ActTree,
  newTree: ActTree,
  params: MethodParams
): MatchingResult {
  const oldToNew: Record<string, string> = {};
  const newToOld: Record<string, string> = {};
  const pairs: MatchPair[] = [];

  const ownWordsCacheOld = new Map<string, string[]>();
  const ownWordsCacheNew = new Map<string, string[]>();
  const subWordsCacheOld = new Map<string, string[]>();
  const subWordsCacheNew = new Map<string, string[]>();
  const freqCacheOld = new Map<string, Map<string, number>>();
  const freqCacheNew = new Map<string, Map<string, number>>();
  const lemmaCacheOld = new Map<string, string[]>();
  const lemmaCacheNew = new Map<string, string[]>();

  const getOldOwnWords = (id: string) => {
    let w = ownWordsCacheOld.get(id);
    if (!w) {
      const txt = oldTree.nodes[id]?.normalizedText ?? '';
      w = txt ? tokenizeWords(txt) : [];
      ownWordsCacheOld.set(id, w);
    }
    return w;
  };

  const getNewOwnWords = (id: string) => {
    let w = ownWordsCacheNew.get(id);
    if (!w) {
      const txt = newTree.nodes[id]?.normalizedText ?? '';
      w = txt ? tokenizeWords(txt) : [];
      ownWordsCacheNew.set(id, w);
    }
    return w;
  };

  const getOldSubWords = (id: string) => {
    let w = subWordsCacheOld.get(id);
    if (!w) {
      w = collectSubtreeWords(oldTree, id);
      subWordsCacheOld.set(id, w);
    }
    return w;
  };

  const getNewSubWords = (id: string) => {
    let w = subWordsCacheNew.get(id);
    if (!w) {
      w = collectSubtreeWords(newTree, id);
      subWordsCacheNew.set(id, w);
    }
    return w;
  };

  const getOldFreq = (id: string) => {
    let f = freqCacheOld.get(id);
    if (!f) {
      f = buildFreqMap(getOldSubWords(id));
      freqCacheOld.set(id, f);
    }
    return f;
  };

  const getNewFreq = (id: string) => {
    let f = freqCacheNew.get(id);
    if (!f) {
      f = buildFreqMap(getNewSubWords(id));
      freqCacheNew.set(id, f);
    }
    return f;
  };

  const getOldLemmas = (id: string) => {
    let l = lemmaCacheOld.get(id);
    if (!l) {
      l = getOldSubWords(id).map((w) => lemmatizeUkWord(w, true)).filter(Boolean);
      lemmaCacheOld.set(id, l);
    }
    return l;
  };

  const getNewLemmas = (id: string) => {
    let l = lemmaCacheNew.get(id);
    if (!l) {
      l = getNewSubWords(id).map((w) => lemmatizeUkWord(w, true)).filter(Boolean);
      lemmaCacheNew.set(id, l);
    }
    return l;
  };

  // Track how many matched descendants each ancestor pair shares
  const sharedMatched = new Map<string, Map<string, number>>();
  const matchedUnderOld = new Map<string, number>();

  function recordMatchedDescendantAncestors(uId: string, vId: string) {
    const oldAncs: string[] = [];
    let cu = oldTree.nodes[uId]?.parentId;
    while (cu && cu !== oldTree.rootId) {
      oldAncs.push(cu);
      cu = oldTree.nodes[cu]?.parentId ?? null;
    }

    const newAncs: string[] = [];
    let cv = newTree.nodes[vId]?.parentId;
    while (cv && cv !== newTree.rootId) {
      newAncs.push(cv);
      cv = newTree.nodes[cv]?.parentId ?? null;
    }

    for (const oa of oldAncs) {
      matchedUnderOld.set(oa, (matchedUnderOld.get(oa) ?? 0) + 1);
      let inner = sharedMatched.get(oa);
      if (!inner) {
        inner = new Map<string, number>();
        sharedMatched.set(oa, inner);
      }
      for (const na of newAncs) {
        inner.set(na, (inner.get(na) ?? 0) + 1);
      }
    }
  }

  let pass1Count = 0;
  let pass2Count = 0;
  let pass3Count = 0;

  function bindSubtreeRecursive(uId: string, vId: string, passNo: 1 | 3, sim: number) {
    if (oldToNew[uId] || newToOld[vId]) return;
    oldToNew[uId] = vId;
    newToOld[vId] = uId;
    pairs.push({ oldNodeId: uId, newNodeId: vId, similarity: sim, passNo });
    if (passNo === 1) pass1Count++;
    else pass3Count++;
    recordMatchedDescendantAncestors(uId, vId);

    const u = oldTree.nodes[uId];
    const v = newTree.nodes[vId];
    const count = Math.min(u.childrenIds.length, v.childrenIds.length);
    for (let i = 0; i < count; i++) {
      bindSubtreeRecursive(u.childrenIds[i], v.childrenIds[i], passNo, 1);
    }
  }

  // Pass 1: Build structural hash index and match 1-to-1 anchors top-down
  const oldByHash = new Map<string, string[]>();
  for (const id of oldTree.orderedIds) {
    if (id === oldTree.rootId) continue;
    const h = oldTree.nodes[id].subtreeHash;
    const list = oldByHash.get(h);
    if (list) list.push(id);
    else oldByHash.set(h, [id]);
  }

  const newByHash = new Map<string, string[]>();
  for (const id of newTree.orderedIds) {
    if (id === newTree.rootId) continue;
    const h = newTree.nodes[id].subtreeHash;
    const list = newByHash.get(h);
    if (list) list.push(id);
    else newByHash.set(h, [id]);
  }

  for (const uId of oldTree.orderedIds) {
    if (uId === oldTree.rootId || oldToNew[uId]) continue;
    const h = oldTree.nodes[uId].subtreeHash;
    const oldList = oldByHash.get(h);
    const newList = newByHash.get(h);
    if (oldList && newList && oldList.length === 1 && newList.length === 1) {
      const vId = newList[0];
      if (!newToOld[vId]) {
        bindSubtreeRecursive(uId, vId, 1, 1);
      }
    }
  }

  function computePairTextSimilarity(u: ActNode, v: ActNode): number {
    const isContainer = u.childrenIds.length > 0 || v.childrenIds.length > 0;
    const subU = getOldSubWords(u.id);
    const subV = getNewSubWords(v.id);

    if (!isContainer) {
      const stats = multisetStats(getOldFreq(u.id), subU.length, getNewFreq(v.id), subV.length);
      if (stats.dice < 0.12) return 0;
      const exactSim = computeTextSimilarity(subU, subV);
      if (exactSim >= 0.72) return exactSim;
      const lemmaSim = computeTextSimilarity(getOldLemmas(u.id), getNewLemmas(v.id));
      return Math.max(exactSim, 0.94 * lemmaSim);
    }

    const ownU = getOldOwnWords(u.id);
    const ownV = getNewOwnWords(v.id);
    let sOwn = ownU.length > 0 && ownV.length > 0 ? computeTextSimilarity(ownU, ownV) : 0;

    if (ownU.length > 0 && ownV.length > 0) {
      const ownLemmasU = ownU.map((w) => lemmatizeUkWord(w, true)).filter(Boolean);
      const ownLemmasV = ownV.map((w) => lemmatizeUkWord(w, true)).filter(Boolean);
      const sOwnLemma = computeTextSimilarity(ownLemmasU, ownLemmasV);
      sOwn = Math.max(sOwn, 0.96 * sOwnLemma);

      // Handle abbreviated vs titled headings (e.g. "Розділ IV" vs "Розділ IV. ЗАПОБІГАННЯ...")
      const shorter = ownU.length <= ownV.length ? ownU : ownV;
      const longer = ownU.length <= ownV.length ? ownV : ownU;
      if (shorter.length >= 2 && shorter.length < longer.length) {
        let j = 0;
        for (const w of longer) {
          if (w === shorter[j]) j++;
          if (j === shorter.length) break;
        }
        if (j === shorter.length) {
          sOwn = Math.max(sOwn, 0.88);
        }
      }
    }

    const stats = multisetStats(getOldFreq(u.id), subU.length, getNewFreq(v.id), subV.length);
    const sSub =
      Math.max(subU.length, subV.length) <= 450
        ? computeTextSimilarity(subU, subV)
        : 0.65 * stats.dice + 0.35 * stats.overlap;

    const sharedCount = sharedMatched.get(u.id)?.get(v.id) ?? 0;
    const totalMatchedU = matchedUnderOld.get(u.id) ?? 0;
    const sAnchor =
      sharedCount > 0
        ? Math.min(1, sharedCount / Math.max(1, Math.min(totalMatchedU || sharedCount, u.childrenIds.length || sharedCount)))
        : 0;

    const contentSupport = Math.max(
      sSub,
      0.55 * stats.dice + 0.45 * stats.overlap,
      sAnchor > 0 ? 0.35 * stats.overlap + 0.65 * sAnchor : 0
    );

    if (ownU.length > 0 && ownV.length > 0) {
      // Container with same nodeType & label (e.g. Розділ IV / Стаття 25) and matching title/descendants
      if (u.nodeType === v.nodeType && u.label && v.label && u.label === v.label && sOwn >= 0.72 && contentSupport >= 0.25) {
        return Math.max(sSub, 0.68 * sOwn + 0.32 * contentSupport, 0.76);
      }
      return Math.max(sSub, 0.56 * sOwn + 0.44 * contentSupport);
    }
    return contentSupport;
  }

  function computeWeightedSim(
    u: ActNode,
    v: ActNode,
    nSibOld: number,
    nSibNew: number,
    allowCompatibleTypes = false
  ): number {
    if (u.nodeType !== v.nodeType) {
      if (!allowCompatibleTypes || !areNodeTypesMoveCompatible(u.nodeType, v.nodeType)) {
        return 0;
      }
    }
    const sText = computePairTextSimilarity(u, v);
    const sLabel = u.label && v.label && u.label === v.label ? 1 : 0;
    const sPos = 1 - Math.abs(u.position / nSibOld - v.position / nSibNew);
    return params.wt * sText + params.wl * sLabel + params.wp * sPos;
  }

  // Pass 2: Hungarian assignment BFS starting at roots + Pass 1 anchors
  oldToNew[oldTree.rootId] = newTree.rootId;
  newToOld[newTree.rootId] = oldTree.rootId;

  const queue: Array<[string, string]> = [[oldTree.rootId, newTree.rootId]];
  for (const p of pairs) {
    queue.push([p.oldNodeId, p.newNodeId]);
  }

  function runLocalPass2Bfs(startPairs: Array<[string, string]>, assignPassNo: 2 | 3) {
    const q: Array<[string, string]> = [...startPairs];
    while (q.length > 0) {
      const [pId, qId] = q.shift()!;
      const pNode = oldTree.nodes[pId];
      const qNode = newTree.nodes[qId];
      if (!pNode || !qNode) continue;

      const U = pNode.childrenIds.filter((cid) => !oldToNew[cid]);
      const W = qNode.childrenIds.filter((cid) => !newToOld[cid]);
      if (U.length === 0 || W.length === 0) continue;

      const nSibOld = Math.max(1, pNode.childrenIds.length);
      const nSibNew = Math.max(1, qNode.childrenIds.length);

      const simMatrix: number[][] = Array.from({ length: U.length }, () =>
        new Array(W.length).fill(0)
      );

      for (let i = 0; i < U.length; i++) {
        const u = oldTree.nodes[U[i]];
        for (let j = 0; j < W.length; j++) {
          const v = newTree.nodes[W[j]];
          simMatrix[i][j] = computeWeightedSim(u, v, nSibOld, nSibNew, true);
          if (
            simMatrix[i][j] < params.theta &&
            u.nodeType === v.nodeType &&
            isWordPrefixExtension(u.text, v.text)
          ) {
            simMatrix[i][j] = params.theta;
          }
          // Слабкі збіги (sim < θ) обнуляються до розв'язання задачі призначення, щоб дві пари
          // з подібністю трохи нижче порога не витіснили одну надійну пару (див. п. 5.2).
          if (simMatrix[i][j] < params.theta) simMatrix[i][j] = 0;
        }
      }

      const assigned = solveMaxWeightAssignment(simMatrix);
      for (const [r, c] of assigned) {
        const sim = simMatrix[r][c];
        if (sim >= params.theta) {
          const uId = U[r];
          const vId = W[c];
          if (!oldToNew[uId] && !newToOld[vId]) {
            oldToNew[uId] = vId;
            newToOld[vId] = uId;
            pairs.push({
              oldNodeId: uId,
              newNodeId: vId,
              similarity: Math.round(sim * 1000) / 1000,
              passNo: assignPassNo,
            });
            recordMatchedDescendantAncestors(uId, vId);
            if (assignPassNo === 2) pass2Count++;
            else pass3Count++;
            q.push([uId, vId]);
          }
        }
      }
    }
  }

  function rescueMatchedAncestors(assignPassNo: 2 | 3) {
    const reverseLevels = [...TOP_DOWN_NODE_TYPES].slice(0, -1).reverse();
    for (const nType of reverseLevels) {
      const candidateOld = oldTree.orderedIds.filter(
        (id) =>
          id !== oldTree.rootId &&
          !oldToNew[id] &&
          oldTree.nodes[id].nodeType === nType &&
          ((matchedUnderOld.get(id) ?? 0) > 0 || Boolean(oldTree.nodes[id].label))
      );
      if (candidateOld.length === 0) continue;

      const candidateNewSet = new Set<string>();
      for (const uId of candidateOld) {
        const m = sharedMatched.get(uId);
        if (m) {
          for (const vId of m.keys()) {
            if (!newToOld[vId] && newTree.nodes[vId]?.nodeType === nType) {
              candidateNewSet.add(vId);
            }
          }
        }
        // Also allow matching section/chapter/article containers with identical label even if descendants weren't anchored yet
        const uLabel = oldTree.nodes[uId].label;
        if (uLabel && (nType === 'розділ' || nType === 'глава' || nType === 'стаття')) {
          for (const vId of newTree.orderedIds) {
            if (vId === newTree.rootId || newToOld[vId]) continue;
            const vn = newTree.nodes[vId];
            if (vn.nodeType === nType && vn.label === uLabel) {
              candidateNewSet.add(vId);
            }
          }
        }
      }
      const candidateNew = Array.from(candidateNewSet);
      if (candidateNew.length === 0) continue;

      const mat = candidateOld.map((uId) => {
        const u = oldTree.nodes[uId];
        return candidateNew.map((vId) => {
          const v = newTree.nodes[vId];
          const shared = sharedMatched.get(uId)?.get(vId) ?? 0;
          const sameLabel = Boolean(u.label && v.label && u.label === v.label);
          if (shared === 0 && !sameLabel) return 0;
          const sText = computePairTextSimilarity(u, v);
          const sLabel = sameLabel ? 1 : 0;
          const score = params.wt * sText + params.wl * sLabel + params.wp * 0.5;
          if (shared > 0 && sameLabel && score >= params.theta * 0.85) {
            return Math.max(score, params.theta);
          }
          return score;
        }).map((score) => (score < params.theta ? 0 : score));
      });

      const newlyPaired: Array<[string, string]> = [];
      for (const [r, c] of solveMaxWeightAssignment(mat)) {
        if (mat[r][c] >= params.theta) {
          const uId = candidateOld[r];
          const vId = candidateNew[c];
          if (!oldToNew[uId] && !newToOld[vId]) {
            oldToNew[uId] = vId;
            newToOld[vId] = uId;
            pairs.push({
              oldNodeId: uId,
              newNodeId: vId,
              similarity: Math.round(mat[r][c] * 1000) / 1000,
              passNo: assignPassNo,
            });
            recordMatchedDescendantAncestors(uId, vId);
            if (assignPassNo === 2) pass2Count++;
            else pass3Count++;
            newlyPaired.push([uId, vId]);
          }
        }
      }
      if (newlyPaired.length > 0) {
        runLocalPass2Bfs(newlyPaired, assignPassNo);
      }
    }
  }

  runLocalPass2Bfs(queue, 2);

  // Bottom-up Ancestor Bridge (round 1: right after Pass 2)
  rescueMatchedAncestors(2);

  // Pass 3a: Deterministic hash-based move resolution (via src/core/morphology.ts)
  // Catches moved paragraphs, clauses, duplicate boilerplate, & cross-format moves
  // (e.g. "абзац" -> "пункт" or ';' -> '.') via node textHash + full subtreeContentHash.
  const oldIndexMap = new Map<string, number>();
  oldTree.orderedIds.forEach((id, idx) => oldIndexMap.set(id, idx));
  const newIndexMap = new Map<string, number>();
  newTree.orderedIds.forEach((id, idx) => newIndexMap.set(id, idx));

  const totalOldLen = Math.max(1, oldTree.orderedIds.length);
  const totalNewLen = Math.max(1, newTree.orderedIds.length);

  const buildHashCandidates = (tree: ActTree, isOld: boolean): HashMatchCandidate[] => {
    const out: HashMatchCandidate[] = [];
    for (const id of tree.orderedIds) {
      if (id === tree.rootId) continue;
      if (isOld ? oldToNew[id] : newToOld[id]) continue;
      const node = tree.nodes[id];
      const idx = isOld ? (oldIndexMap.get(id) ?? 0) : (newIndexMap.get(id) ?? 0);
      out.push({
        id,
        nodeType: node.nodeType,
        normalizedText: node.normalizedText,
        textHash: getNodeTextHash(tree, node),
        subtreeContentHash: getNodeSubtreeContentHash(tree, node),
        relativeOrder: idx / (isOld ? totalOldLen : totalNewLen),
        childCount: node.childrenIds.length,
      });
    }
    return out;
  };

  const hashMoves = matchNodesByContentHashes(
    buildHashCandidates(oldTree, true),
    buildHashCandidates(newTree, false)
  );

  const hashMovedTextContainers: Array<[string, string]> = [];
  for (const hm of hashMoves) {
    if (oldToNew[hm.oldId] || newToOld[hm.newId]) continue;
    if (hm.mode === 'subtree_hash') {
      bindSubtreeRecursive(hm.oldId, hm.newId, 3, 1);
    } else {
      oldToNew[hm.oldId] = hm.newId;
      newToOld[hm.newId] = hm.oldId;
      pairs.push({
        oldNodeId: hm.oldId,
        newNodeId: hm.newId,
        similarity: 1,
        passNo: 3,
      });
      recordMatchedDescendantAncestors(hm.oldId, hm.newId);
      pass3Count++;
      hashMovedTextContainers.push([hm.oldId, hm.newId]);
    }
  }
  if (hashMovedTextContainers.length > 0) {
    runLocalPass2Bfs(hashMovedTextContainers, 3);
  }

  // Pass 3b: Similarity-based cross-parent move search ordered top-down
  for (const nodeType of TOP_DOWN_NODE_TYPES) {
    const uBucket = oldTree.orderedIds.filter(
      (id) => id !== oldTree.rootId && !oldToNew[id] && oldTree.nodes[id].nodeType === nodeType
    );
    const wBucket = newTree.orderedIds.filter(
      (id) => id !== newTree.rootId && !newToOld[id] && newTree.nodes[id].nodeType === nodeType
    );
    if (uBucket.length === 0 || wBucket.length === 0) continue;

    const matrix: number[][] = Array.from({ length: uBucket.length }, () =>
      new Array(wBucket.length).fill(0)
    );

    const minOverlapFilter = Math.max(0.25, params.theta_m * 0.65);

    for (let i = 0; i < uBucket.length; i++) {
      const u = oldTree.nodes[uBucket[i]];
      const subU = getOldSubWords(u.id);
      const freqU = getOldFreq(u.id);
      for (let j = 0; j < wBucket.length; j++) {
        const v = newTree.nodes[wBucket[j]];
        const subV = getNewSubWords(v.id);
        const stats = multisetStats(freqU, subU.length, getNewFreq(v.id), subV.length);
        const shared = sharedMatched.get(u.id)?.get(v.id) ?? 0;

        if (stats.dice < minOverlapFilter && shared === 0) {
          const ownU = getOldOwnWords(u.id);
          const ownV = getNewOwnWords(v.id);
          if (ownU.length === 0 || ownV.length === 0 || wordOverlapRatio(ownU, ownV) < 0.5) {
            continue;
          }
        }

        const sim = computePairTextSimilarity(u, v);
        if (sim >= params.theta_m) {
          matrix[i][j] = sim;
        }
      }
    }

    const assigned = solveMaxWeightAssignment(matrix);
    const movedRoots: Array<[string, string]> = [];

    for (const [r, c] of assigned) {
      const sim = matrix[r][c];
      if (sim >= params.theta_m) {
        const uId = uBucket[r];
        const vId = wBucket[c];
        if (!oldToNew[uId] && !newToOld[vId]) {
          oldToNew[uId] = vId;
          newToOld[vId] = uId;
          pairs.push({
            oldNodeId: uId,
            newNodeId: vId,
            similarity: Math.round(sim * 1000) / 1000,
            passNo: 3,
          });
          recordMatchedDescendantAncestors(uId, vId);
          pass3Count++;
          movedRoots.push([uId, vId]);
        }
      }
    }

    if (movedRoots.length > 0) {
      runLocalPass2Bfs(movedRoots, 3);
    }
  }

  // Pass 3c: Cross-level clause moves with edits (e.g. edited "абзац" reformatted as "пункт" or vice versa)
  const clauseRemainingOld = oldTree.orderedIds.filter(
    (id) =>
      id !== oldTree.rootId &&
      !oldToNew[id] &&
      areNodeTypesMoveCompatible(oldTree.nodes[id].nodeType, 'абзац')
  );
  const clauseRemainingNew = newTree.orderedIds.filter(
    (id) =>
      id !== newTree.rootId &&
      !newToOld[id] &&
      areNodeTypesMoveCompatible(newTree.nodes[id].nodeType, 'абзац')
  );

  if (clauseRemainingOld.length > 0 && clauseRemainingNew.length > 0 && clauseRemainingOld.length * clauseRemainingNew.length <= 40000) {
    const crossMat: number[][] = Array.from({ length: clauseRemainingOld.length }, () =>
      new Array(clauseRemainingNew.length).fill(0)
    );
    const minFilter = Math.max(0.25, params.theta_m * 0.65);

    for (let i = 0; i < clauseRemainingOld.length; i++) {
      const u = oldTree.nodes[clauseRemainingOld[i]];
      const subU = getOldSubWords(u.id);
      const freqU = getOldFreq(u.id);
      for (let j = 0; j < clauseRemainingNew.length; j++) {
        const v = newTree.nodes[clauseRemainingNew[j]];
        const subV = getNewSubWords(v.id);
        const stats = multisetStats(freqU, subU.length, getNewFreq(v.id), subV.length);
        if (stats.dice < minFilter) continue;
        const sim = computePairTextSimilarity(u, v);
        if (sim >= params.theta_m) {
          crossMat[i][j] = sim;
        }
      }
    }

    const crossAssigned = solveMaxWeightAssignment(crossMat);
    const crossRoots: Array<[string, string]> = [];
    for (const [r, c] of crossAssigned) {
      const sim = crossMat[r][c];
      if (sim >= params.theta_m) {
        const uId = clauseRemainingOld[r];
        const vId = clauseRemainingNew[c];
        if (!oldToNew[uId] && !newToOld[vId]) {
          oldToNew[uId] = vId;
          newToOld[vId] = uId;
          pairs.push({
            oldNodeId: uId,
            newNodeId: vId,
            similarity: Math.round(sim * 1000) / 1000,
            passNo: 3,
          });
          recordMatchedDescendantAncestors(uId, vId);
          pass3Count++;
          crossRoots.push([uId, vId]);
        }
      }
    }
    if (crossRoots.length > 0) {
      runLocalPass2Bfs(crossRoots, 3);
    }
  }

  // Final Bottom-up Ancestor Rescue: now that Pass 3a/3b/3c matched moved descendants,
  // pair their parent Розділ/Глава/Стаття containers so they never false-delete!
  rescueMatchedAncestors(2);

  // Collapse deleted/added subtrees to highest unmatched ancestor
  const unmatchedOldRoots = oldTree.orderedIds.filter((id) => {
    if (id === oldTree.rootId || oldToNew[id]) return false;
    const parentId = oldTree.nodes[id].parentId;
    return !parentId || parentId === oldTree.rootId || Boolean(oldToNew[parentId]);
  });

  const unmatchedNewRoots = newTree.orderedIds.filter((id) => {
    if (id === newTree.rootId || newToOld[id]) return false;
    const parentId = newTree.nodes[id].parentId;
    return !parentId || parentId === newTree.rootId || Boolean(newToOld[parentId]);
  });

  const totalNodes = Math.max(1, oldTree.nodeCount);
  const alphaAnchorShare = Math.round((pass1Count / totalNodes) * 1000) / 1000;

  return {
    pairs,
    oldToNew,
    newToOld,
    unmatchedOldRoots,
    unmatchedNewRoots,
    pass1Count,
    pass2Count,
    pass3Count,
    alphaAnchorShare,
  };
}
