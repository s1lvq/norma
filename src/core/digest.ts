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
 * to a node in oldTree.
 */
function resolveProvisionRefToOldNode(tree: ActTree, refPath: string): string | null {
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
export function buildComplianceDigest(
  actCode: string,
  oldTree: ActTree,
  newTree: ActTree,
  matching: MatchingResult,
  changes: ChangeRecord[],
  internalDocs: InternalDocumentRecord[]
): DigestResult {
  const actCodeNorm = normalizeText(actCode);
  const reviewItems: DigestProvisionItem[] = [];
  const renumberOnlyItems: DigestProvisionItem[] = [];
  let totalProvisions = 0;

  for (const doc of internalDocs) {
    for (const prov of doc.provisions) {
      const relevantRefs = prov.refs.filter((r) => {
        const rc = normalizeText(r.actCode);
        return rc === actCodeNorm || rc === 'any' || actCodeNorm.includes(rc) || rc.includes(actCodeNorm);
      });

      if (relevantRefs.length === 0) continue;
      totalProvisions++;

      const hitChangesMap = new Map<number, DigestAffectedChange>();

      for (const ref of relevantRefs) {
        const aId = resolveProvisionRefToOldNode(oldTree, ref.nodePath);
        if (!aId) continue;

        const mappedAId = matching.oldToNew[aId] ?? null;
        const subOldA = collectSubtreeIds(oldTree, aId);
        const subNewMA = collectSubtreeIds(newTree, mappedAId);

        for (const c of changes) {
          let isHit = false;
          // Match change if it sits within Sub(a) ∪ Sub(M(a)) or encloses node a
          if (c.oldNodeId && subOldA.has(c.oldNodeId)) {
            isHit = true;
          } else if (c.newNodeId && subNewMA.has(c.newNodeId)) {
            isHit = true;
          } else if (c.oldNodeId) {
            const subChangeOld = collectSubtreeIds(oldTree, c.oldNodeId);
            if (subChangeOld.has(aId)) isHit = true;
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
