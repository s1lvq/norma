import { normalizeText } from './morphology.ts';
import type { MatchingResult } from './matcher.ts';
import type {
  ActTree,
  ChangeRecord,
  DigestAffectedChange,
  DigestProvisionItem,
  DigestResult,
  InternalDocumentRecord,
} from './types.ts';

function collectSubtreeIds(tree: ActTree, rootId: string | null): Set<string> {
  const result = new Set<string>();
  if (!rootId || !tree.nodes[rootId]) return result;
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    result.add(id);
    const node = tree.nodes[id];
    if (node) {
      for (const cid of node.childrenIds) stack.push(cid);
    }
  }
  return result;
}

/**
 * Resolve human-entered reference path like "ст. 10, ч. 3" or "стаття 16" or "ст. 25-1"
 * to a node of the given edition tree.
 */
function resolveProvisionRefToNode(tree: ActTree, refPath: string): string | null {
  const normRef = normalizeText(refPath)
    .replace(/\bстаття\b/g, 'ст.')
    .replace(/\bчастина\b/g, 'ч.')
    .replace(/\bпункт\b/g, 'п.')
    .replace(/\bпідпункт\b/g, 'пп.')
    .replace(/\s+/g, ' ')
    .trim();

  // Extract explicit article / part / point numbers
  const artMatch = normRef.match(/ст\.\s*(\d+(?:-\d+)?)/);
  const partMatch = normRef.match(/ч\.\s*(\d+(?:-\d+)?)/);
  const pointMatch = normRef.match(/п\.\s*(\d+(?:\.\d+)*(?:-\d+)?)/);

  // Direct exact path match first
  for (const id of tree.orderedIds) {
    if (id === tree.rootId) continue;
    const nodePath = normalizeText(tree.nodes[id].path);
    if (nodePath === normRef) return id;
  }

  // Match by article + optional part + optional point
  if (artMatch) {
    const artLabel = artMatch[1];
    let artNodeId: string | null = null;
    for (const id of tree.orderedIds) {
      const n = tree.nodes[id];
      if (n.nodeType === 'стаття' && n.label === artLabel) {
        artNodeId = id;
        break;
      }
    }
    if (!artNodeId) return null;

    if (!partMatch && !pointMatch) return artNodeId;

    const sub = collectSubtreeIds(tree, artNodeId);
    let scopeIds = sub;
    if (partMatch) {
      let partId: string | null = null;
      for (const sid of sub) {
        const n = tree.nodes[sid];
        if (n.nodeType === 'частина' && n.label === partMatch[1]) {
          partId = sid;
          break;
        }
      }
      if (partId) {
        if (!pointMatch) return partId;
        scopeIds = collectSubtreeIds(tree, partId);
      }
    }

    if (pointMatch) {
      for (const sid of scopeIds) {
        const n = tree.nodes[sid];
        if (n.nodeType === 'пункт' && n.label === pointMatch[1]) return sid;
      }
    }

    return artNodeId;
  }

  return null;
}

/**
 * Correlate detected legal act changes against internal company compliance register provisions.
 */
const ANY_ACT = 'any';

/** Код акта без регістру й пробілів: «1700-18» і «1700-18 » — той самий акт, «17» — інший. */
function normalizeActCode(code: string): string {
  return normalizeText(code).replace(/\s+/g, '');
}

function isSameActCode(a: string, b: string): boolean {
  return normalizeActCode(a) === normalizeActCode(b);
}

export function buildComplianceDigest(
  actCode: string,
  oldTree: ActTree,
  newTree: ActTree,
  matching: MatchingResult,
  changes: ChangeRecord[],
  internalDocs: InternalDocumentRecord[]
): DigestResult {
  const reviewItems: DigestProvisionItem[] = [];
  const renumberOnlyItems: DigestProvisionItem[] = [];
  let totalProvisions = 0;

  for (const doc of internalDocs) {
    for (const prov of doc.provisions) {
      const relevantRefs = prov.refs.filter((r) => isSameActCode(r.actCode, actCode) || normalizeActCode(r.actCode) === ANY_ACT);

      if (relevantRefs.length === 0) continue;
      totalProvisions++;

      const hitChangesMap = new Map<number, DigestAffectedChange>();

      for (const ref of relevantRefs) {
        // Пункт може посилатися на норму, що є лише в новій редакції.
        const oldAnchorId = resolveProvisionRefToNode(oldTree, ref.nodePath);
        const newAnchorId = oldAnchorId
          ? (matching.oldToNew[oldAnchorId] ?? null)
          : resolveProvisionRefToNode(newTree, ref.nodePath);
        const matchedOldId = oldAnchorId ?? (newAnchorId ? (matching.newToOld[newAnchorId] ?? null) : null);
        if (!oldAnchorId && !newAnchorId) continue;

        const subOld = collectSubtreeIds(oldTree, matchedOldId);
        const subNew = collectSubtreeIds(newTree, newAnchorId);

        for (const c of changes) {
          let isHit = false;
          // Зміна потрапляє в Sub(a) ∪ Sub(M(a)) або охоплює вузол a в одній із редакцій
          if (c.oldNodeId && subOld.has(c.oldNodeId)) {
            isHit = true;
          } else if (c.newNodeId && subNew.has(c.newNodeId)) {
            isHit = true;
          } else if (c.oldNodeId && matchedOldId && collectSubtreeIds(oldTree, c.oldNodeId).has(matchedOldId)) {
            isHit = true;
          } else if (c.newNodeId && newAnchorId && collectSubtreeIds(newTree, c.newNodeId).has(newAnchorId)) {
            isHit = true;
          }

          if (isHit && !hitChangesMap.has(c.id)) {
            hitChangesMap.set(c.id, {
              changeId: c.id,
              oldPath: c.oldPath,
              newPath: c.newPath,
              contextPath: c.contextPath,
              structType: c.structType,
              contentTypes: c.contentTypes,
              significance: c.significance,
              level: c.level,
              headline: c.headline,
              legalEffect: c.legalEffect,
              explanation: c.explanation,
              fragments: c.fragments,
              matchedByRef: ref.nodePath,
            });
          }
        }
      }

      const affected = Array.from(hitChangesMap.values());
      if (affected.length === 0) continue;

      affected.sort((a, b) => b.significance - a.significance);
      // Priority score S_p = max significance of matched changes
      const sp = Math.max(...affected.map((c) => c.significance));
      const priorityLevel = sp >= 0.7 ? 'висока' : sp >= 0.3 ? 'середня' : 'низька';

      const onlyRenumberOrTechRef =
        sp < 0.3 &&
        affected.every(
          (c) =>
            c.structType === 'перенумерація' ||
            c.structType === 'переміщення' ||
            c.contentTypes.includes('Зміна посилання внаслідок перенумерації')
        );

      const item: DigestProvisionItem = {
        provisionId: prov.id,
        documentId: doc.id,
        documentTitle: doc.title,
        documentVersion: doc.version,
        clauseNo: prov.clauseNo,
        summary: prov.summary,
        owner: doc.owner,
        refs: relevantRefs.map((r) => ({ actCode: r.actCode, nodePath: r.nodePath })),
        priorityScore: sp,
        priorityLevel,
        kind: sp >= 0.3 ? 'review' : 'renumber_only',
        changes: affected,
      };

      if (sp >= 0.3) {
        reviewItems.push(item);
      } else if (onlyRenumberOrTechRef) {
        renumberOnlyItems.push(item);
      }
    }
  }

  // Group reviewItems by internal document
  const groupMap = new Map<
    number,
    {
      documentId: number;
      documentTitle: string;
      documentVersion: string;
      owner: string;
      maxPriority: number;
      items: DigestProvisionItem[];
    }
  >();

  for (const item of reviewItems) {
    let grp = groupMap.get(item.documentId);
    if (!grp) {
      grp = {
        documentId: item.documentId,
        documentTitle: item.documentTitle,
        documentVersion: item.documentVersion,
        owner: item.owner,
        maxPriority: item.priorityScore,
        items: [],
      };
      groupMap.set(item.documentId, grp);
    }
    grp.items.push(item);
    if (item.priorityScore > grp.maxPriority) grp.maxPriority = item.priorityScore;
  }

  const reviewGroups = Array.from(groupMap.values()).sort((a, b) => b.maxPriority - a.maxPriority);
  for (const grp of reviewGroups) {
    grp.items.sort((a, b) => b.priorityScore - a.priorityScore);
  }

  const flaggedCount = reviewItems.length;
  const renumberOnlyCount = renumberOnlyItems.length;
  const unaffectedCount = Math.max(0, totalProvisions - flaggedCount - renumberOnlyCount);
  const usefulnessEp =
    totalProvisions > 0 ? Math.round((1 - flaggedCount / totalProvisions) * 1000) / 1000 : 1;

  return {
    reviewGroups,
    renumberOnlyItems,
    totalProvisions,
    flaggedCount,
    renumberOnlyCount,
    unaffectedCount,
    usefulnessEp,
  };
}
