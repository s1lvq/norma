import type { Response } from 'express';
import { createRouter } from '../http/asyncRouter.ts';
import { classifyChanges } from '../../core/classifier.ts';
import { buildComplianceDigest } from '../../core/digest.ts';
import { matchActTrees, type MatchingResult } from '../../core/matcher.ts';
import { parseActToTree } from '../../core/parser.ts';
import type { InternalDocumentRecord } from '../../core/types.ts';
import { fetchFromRadaOpenData, parseRadaIdentifier, RadaPortalError } from '../../core/radaFetcher.ts';
import { addInternalDocumentWithProvisions, addProvisionToDocument, deleteInternalDocument, deleteProvision, findInternalDocumentScope, findProvisionScope, getComparisonById, getDocumentByRadaId, getMethodConfig, listComparisons, listDocuments, listEditions, listInternalDocuments, type DataScope } from '../db/index.ts';
import { DocumentParseError, parseUploadedInternalDocument } from '../internalDocParser.ts';
import { parseCsvRows } from '../http/csv.ts';
import { requirePlan, sessionUser, sessionViewer } from '../http/session.ts';

/** Внутрішні документи організації та їх положення */
export const internalDocumentsRouter = createRouter();
const router = internalDocumentsRouter;

type RequestedScope = 'personal' | 'group' | undefined;

/** Куди писати новий документ: особистий реєстр або спільний (лише адміністратор групи). */
function resolveWriteScope(res: Response, requested: RequestedScope): DataScope | null {
  const user = sessionUser(res);
  if (requested !== 'group') return { userId: user.id };
  const isGroupAdmin = user.group?.memberRole === 'admin' && user.subscription.plan === 'team';
  return isGroupAdmin ? { groupId: user.group!.id } : null;
}

/** Чи може користувач змінювати документ із цим власником. */
function canModify(res: Response, owner: DataScope | null): boolean {
  if (!owner) return false;
  const user = sessionUser(res);
  if ('userId' in owner) return owner.userId === user.id;
  return user.group?.id === owner.groupId && user.group.memberRole === 'admin';
}

const GROUP_ADMIN_ONLY = { error: 'Спільний реєстр веде адміністратор групи на тарифі «Команда»' };
const FORBIDDEN = { error: 'Немає прав змінювати цей документ' };

// 3. Internal Documents Register, File Parsing & CSV Import
router.get('/api/internal-documents', requirePlan('pro'), async (_req, res) => {
  return res.json({ internalDocuments: await listInternalDocuments(sessionViewer(res)) });
});

router.post('/api/internal-documents/parse-file', requirePlan('pro'), async (req, res) => {
  try {
    const { fileName, fileBase64, defaultActCode } = req.body as {
      fileName?: string;
      fileBase64?: string;
      defaultActCode?: string;
    };
    if (!fileName?.trim() || !fileBase64?.trim()) {
      return res.status(400).json({ error: 'Передайте файл документа для аналізу' });
    }
    // Strip optional data URL prefix if present
    const cleanBase64 = fileBase64.includes(',') ? fileBase64.split(',').pop()! : fileBase64;
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length > 18 * 1024 * 1024) {
      return res.status(413).json({ error: 'Файл завеликий (максимум 18 МБ)' });
    }
    const docs = await listDocuments();
    const result = await parseUploadedInternalDocument({
      fileName: fileName.trim(),
      buffer,
      defaultActCode: defaultActCode?.trim() || undefined,
      knownDocs: docs.map((d) => ({ radaId: d.radaId, title: d.title })),
    });
    return res.json(result);
  } catch (err) {
    if (err instanceof DocumentParseError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Parse internal doc failed:', err);
    return res.status(500).json({ error: 'Не вдалося обробити завантажений файл' });
  }
});

router.post('/api/internal-documents/check-impact', requirePlan('pro'), async (req, res) => {
  try {
    const {
      comparisonId,
      radaId: rawRadaId,
      oldRef,
      newRef,
      internalDocumentId,
      documentTitle,
      documentVersion,
      documentOwner,
      provisions,
    } = req.body as {
      comparisonId?: number;
      radaId?: string;
      oldRef?: { editionId?: number; edDate?: string; edCode?: string };
      newRef?: { editionId?: number; edDate?: string; edCode?: string };
      internalDocumentId?: number;
      documentTitle?: string;
      documentVersion?: string;
      documentOwner?: string;
      provisions?: Array<{
        clauseNo: string;
        summary: string;
        refs: Array<{ actCode: string; nodePath: string }>;
      }>;
    };

    let targetDoc: InternalDocumentRecord | undefined;
    if (internalDocumentId && Number.isFinite(Number(internalDocumentId))) {
      const allDocs = await listInternalDocuments(sessionViewer(res));
      targetDoc = allDocs.find((d) => d.id === Number(internalDocumentId));
      if (!targetDoc) {
        return res.status(404).json({ error: 'Внутрішній документ не знайдено' });
      }
    } else if (Array.isArray(provisions)) {
      targetDoc = {
        id: -1,
        scope: 'personal',
        createdByName: null,
        title: (documentTitle ?? '').trim() || 'Завантажений документ',
        version: (documentVersion ?? '').trim() || `ред. ${new Date().getFullYear()}`,
        owner: (documentOwner ?? '').trim() || 'Юридичний відділ',
        createdAt: new Date().toISOString(),
        provisions: provisions.map((p, idx) => ({
          id: idx + 1,
          documentId: -1,
          clauseNo: String(p.clauseNo ?? `п. ${idx + 1}`).trim(),
          summary: String(p.summary ?? '').trim(),
          refs: Array.isArray(p.refs)
            ? p.refs
                .map((r) => ({
                  id: idx * 100 + 1,
                  actCode: String(r.actCode ?? '').trim(),
                  nodePath: String(r.nodePath ?? '').trim(),
                }))
                .filter((r) => r.actCode && r.nodePath)
            : [],
        })),
      };
    } else {
      return res.status(400).json({ error: 'Оберіть документ або завантажте файл для перевірки' });
    }

    if (comparisonId && Number(comparisonId) > 0) {
      const payload = await getComparisonById(Number(comparisonId), { internalDocs: await listInternalDocuments(sessionViewer(res)) });
      if (!payload) {
        return res.status(404).json({ error: 'Порівняння редакцій не знайдено' });
      }
      const oldToNew: Record<string, string> = {};
      const newToOld: Record<string, string> = {};
      for (const pair of payload.pairs) {
        oldToNew[pair.oldNodeId] = pair.newNodeId;
        newToOld[pair.newNodeId] = pair.oldNodeId;
      }
      const matching: MatchingResult = {
        pairs: payload.pairs,
        oldToNew,
        newToOld,
        unmatchedOldRoots: [],
        unmatchedNewRoots: [],
        pass1Count: payload.summary.stats.pass1Anchored,
        pass2Count: payload.summary.stats.pass2Matched,
        pass3Count: payload.summary.stats.pass3Moved,
        alphaAnchorShare: payload.summary.stats.alphaAnchorShare,
      };
      const digest = buildComplianceDigest(
        payload.summary.radaId,
        payload.oldTree,
        payload.newTree,
        matching,
        payload.changes,
        [targetDoc]
      );
      return res.json({
        summary: payload.summary,
        digest,
        changes: payload.changes,
      });
    }

    const radaId = parseRadaIdentifier(rawRadaId ?? '');
    if (!radaId || !oldRef || !newRef) {
      return res.status(400).json({ error: 'Оберіть закон та дві редакції для порівняння' });
    }

    const doc = await getDocumentByRadaId(radaId);
    const stored = doc ? await listEditions(doc.id) : [];

    // Check if an identical comparison is already saved in DB
    const resolveStoredId = (ref: { editionId?: number; edDate?: string }) =>
      ref.editionId
        ? stored.find((e) => e.id === Number(ref.editionId))
        : ref.edDate
          ? stored.find((e) => e.edDate === ref.edDate)
          : undefined;
    const oldStored = resolveStoredId(oldRef);
    const newStored = resolveStoredId(newRef);

    if (oldStored && newStored && oldStored.id === newStored.id) {
      return res.status(400).json({ error: 'Оберіть дві різні редакції закону' });
    }
    if (oldRef.edDate && newRef.edDate && oldRef.edDate === newRef.edDate && !oldRef.edCode && !newRef.edCode) {
      return res.status(400).json({ error: 'Оберіть дві різні редакції закону' });
    }

    if (oldStored && newStored) {
      const existingComparisons = await listComparisons();
      const existing = existingComparisons.find(
        (c) => c.oldEditionId === oldStored.id && c.newEditionId === newStored.id
      );
      if (existing) {
        const payload = await getComparisonById(existing.id, { internalDocs: await listInternalDocuments(sessionViewer(res)) });
        if (payload) {
          const oldToNew: Record<string, string> = {};
          const newToOld: Record<string, string> = {};
          for (const pair of payload.pairs) {
            oldToNew[pair.oldNodeId] = pair.newNodeId;
            newToOld[pair.newNodeId] = pair.oldNodeId;
          }
          const matching: MatchingResult = {
            pairs: payload.pairs,
            oldToNew,
            newToOld,
            unmatchedOldRoots: [],
            unmatchedNewRoots: [],
            pass1Count: payload.summary.stats.pass1Anchored,
            pass2Count: payload.summary.stats.pass2Matched,
            pass3Count: payload.summary.stats.pass3Moved,
            alphaAnchorShare: payload.summary.stats.alphaAnchorShare,
          };
          const digest = buildComplianceDigest(
            payload.summary.radaId,
            payload.oldTree,
            payload.newTree,
            matching,
            payload.changes,
            [targetDoc]
          );
          return res.json({
            summary: payload.summary,
            digest,
            changes: payload.changes,
          });
        }
      }
    }

    let title = doc?.title ?? radaId;
    const loadEdition = async (
      ref: { editionId?: number; edDate?: string; edCode?: string },
      storedMatch: typeof oldStored
    ) => {
      if (storedMatch) {
        return { text: storedMatch.rawText, label: storedMatch.edDate };
      }
      const fetched = await fetchFromRadaOpenData(
        radaId,
        ref.edCode ? { edCode: ref.edCode } : { edDate: ref.edDate }
      );
      title = fetched.title || title;
      return {
        text: fetched.rawText,
        label: ref.edCode ? 'Відкладена редакція' : (fetched.edDate ?? ref.edDate ?? ''),
      };
    };

    const [o, n] = await Promise.all([loadEdition(oldRef, oldStored), loadEdition(newRef, newStored)]);
    const { params, dictionaries } = await getMethodConfig();
    const start = performance.now();
    const oldTree = parseActToTree(o.text, 'chk_old');
    const newTree = parseActToTree(n.text, 'chk_new');
    const matching = matchActTrees(oldTree, newTree, params);
    const { changes, stats } = classifyChanges(oldTree, newTree, matching, params, dictionaries, start);
    const digest = buildComplianceDigest(radaId, oldTree, newTree, matching, changes, [targetDoc]);

    return res.json({
      summary: {
        id: 0,
        documentId: doc?.id ?? 0,
        radaId,
        documentTitle: title,
        oldEditionId: oldStored?.id ?? 0,
        newEditionId: newStored?.id ?? 0,
        oldEdDate: o.label,
        newEdDate: n.label,
        params,
        stats,
        createdAt: new Date().toISOString(),
      },
      digest,
      changes,
    });
  } catch (err) {
    if (err instanceof RadaPortalError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Check policy impact failed:', err);
    return res.status(502).json({ error: 'Не вдалося перевірити вплив змін для обраних редакцій' });
  }
});

router.post('/api/internal-documents/batch', requirePlan('pro'), async (req, res) => {
  const { documentId, title, version, owner, replaceProvisions, provisions, scope } = req.body as {
    scope?: RequestedScope;
    documentId?: number;
    title?: string;
    version?: string;
    owner?: string;
    replaceProvisions?: boolean;
    provisions?: Array<{
      clauseNo: string;
      summary: string;
      refs: Array<{ actCode: string; nodePath: string }>;
    }>;
  };

  if (!title?.trim() && !documentId) {
    return res.status(400).json({ error: 'Вкажіть назву внутрішнього документа' });
  }
  if (!Array.isArray(provisions) || provisions.length === 0) {
    return res.status(400).json({ error: 'Оберіть хоча б один пункт із посиланням на нормативний акт' });
  }
  const validProvisions = provisions
    .map((p) => ({
      clauseNo: String(p.clauseNo ?? '').trim(),
      summary: String(p.summary ?? '').trim(),
      refs: Array.isArray(p.refs)
        ? p.refs
            .map((r) => ({ actCode: String(r.actCode ?? '').trim(), nodePath: String(r.nodePath ?? '').trim() }))
            .filter((r) => r.actCode && r.nodePath)
        : [],
    }))
    .filter((p) => p.clauseNo && p.summary && p.refs.length > 0);

  if (validProvisions.length === 0) {
    return res.status(400).json({ error: 'У вибраних пунктах відсутні посилання на статті законів' });
  }

  const target = documentId ? await findInternalDocumentScope(Number(documentId)) : resolveWriteScope(res, scope);
  if (documentId ? !canModify(res, target) : !target) {
    return res.status(403).json(documentId ? FORBIDDEN : GROUP_ADMIN_ONLY);
  }

  const doc = await addInternalDocumentWithProvisions({
    scope: target!,
    viewer: sessionViewer(res),
    documentId: documentId ? Number(documentId) : undefined,
    title: (title ?? '').trim() || 'Внутрішній документ',
    version: version?.trim() || `ред. ${new Date().getFullYear()}`,
    owner: owner?.trim() || 'Юридичний відділ',
    replaceProvisions: Boolean(replaceProvisions),
    provisions: validProvisions,
  });

  return res.json({
    document: doc,
    savedCount: validProvisions.length,
    internalDocuments: await listInternalDocuments(sessionViewer(res)),
  });
});

router.post('/api/internal-documents', requirePlan('pro'), async (req, res) => {
  const { documentId, title, version, owner, clauseNo, summary, refs, scope } = req.body as {
    scope?: RequestedScope;
    documentId?: number;
    title?: string;
    version?: string;
    owner?: string;
    clauseNo: string;
    summary: string;
    refs: Array<{ actCode: string; nodePath: string }>;
  };

  if (!clauseNo?.trim() || !summary?.trim() || !Array.isArray(refs) || refs.length === 0) {
    return res.status(400).json({ error: 'Заповніть номер пункту, короткий зміст і хоча б одне посилання на статтю' });
  }

  if (documentId) {
    if (!canModify(res, await findInternalDocumentScope(Number(documentId)))) return res.status(403).json(FORBIDDEN);
    const updated = await addProvisionToDocument(documentId, { clauseNo, summary, refs }, sessionViewer(res));
    return res.json({ document: updated, internalDocuments: await listInternalDocuments(sessionViewer(res)) });
  }

  if (!title?.trim()) {
    return res.status(400).json({ error: 'Вкажіть назву внутрішнього документа' });
  }

  const target = resolveWriteScope(res, scope);
  if (!target) return res.status(403).json(GROUP_ADMIN_ONLY);

  const created = await addInternalDocumentWithProvisions({
    scope: target,
    viewer: sessionViewer(res),
    title: title.trim(),
    version: version?.trim() || '1.0',
    owner: owner?.trim() || 'Комплаєнс-підрозділ',
    provisions: [{ clauseNo, summary, refs }],
  });

  return res.json({ document: created, internalDocuments: await listInternalDocuments(sessionViewer(res)) });
});

router.post('/api/internal-documents/import-csv', requirePlan('pro'), async (req, res) => {
  const { csvText, defaultActCode, scope } = req.body as { csvText: string; defaultActCode?: string; scope?: RequestedScope };
  const target = resolveWriteScope(res, scope);
  if (!target) return res.status(403).json(GROUP_ADMIN_ONLY);
  if (!csvText?.trim()) {
    return res.status(400).json({ error: 'CSV-файл порожній' });
  }

  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    return res.status(400).json({ error: 'Не вдалося розібрати рядки CSV' });
  }

  // Skip header row if first cell looks like "документ" / "document"
  const startIdx = /^(?:документ|document|назва)/i.test(rows[0][0] ?? '') ? 1 : 0;
  const grouped = new Map<
    string,
    {
      title: string;
      version: string;
      owner: string;
      provisions: Array<{ clauseNo: string; summary: string; refs: Array<{ actCode: string; nodePath: string }> }>;
    }
  >();

  let importedCount = 0;
  for (let i = startIdx; i < rows.length; i++) {
    const cols = rows[i];
    if (cols.length < 3) continue;
    // Supported formats:
    // 3 cols: документ, положення (пункт + зміст або пункт), посилання на статті
    // 4+ cols: документ, пункт, короткий зміст, посилання, [код акта], [версія], [відповідальний]
    const docTitle = cols[0];
    let clauseNo = cols[1];
    let summary = cols[1];
    let refsRaw = cols[2];
    let actCode = defaultActCode?.trim() || '1700-18';
    let version = 'ред. 2026.1';
    let owner = 'Комплаєнс-підрозділ';

    if (cols.length >= 4) {
      clauseNo = cols[1];
      summary = cols[2];
      refsRaw = cols[3];
      if (cols[4]) actCode = cols[4];
      if (cols[5]) version = cols[5];
      if (cols[6]) owner = cols[6];
    }

    const refs = refsRaw
      .split(/[|]/)
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => {
        const codeMatch = r.match(/^([0-9]+-[a-zа-яіїєґ0-9]+)\s*:\s*(.+)$/i);
        if (codeMatch) {
          return { actCode: codeMatch[1], nodePath: codeMatch[2].trim() };
        }
        return { actCode, nodePath: r };
      });

    if (refs.length === 0) continue;

    let entry = grouped.get(docTitle);
    if (!entry) {
      entry = { title: docTitle, version, owner, provisions: [] };
      grouped.set(docTitle, entry);
    }
    entry.provisions.push({ clauseNo, summary, refs });
    importedCount++;
  }

  for (const entry of grouped.values()) {
    await addInternalDocumentWithProvisions({ ...entry, scope: target, viewer: sessionViewer(res) });
  }

  return res.json({
    importedCount,
    internalDocuments: await listInternalDocuments(sessionViewer(res)),
  });
});

router.delete('/api/internal-documents/:id', requirePlan('pro'), async (req, res) => {
  const id = Number(req.params.id);
  if (!canModify(res, await findInternalDocumentScope(id))) return res.status(403).json(FORBIDDEN);
  await deleteInternalDocument(id);
  return res.json({ ok: true, internalDocuments: await listInternalDocuments(sessionViewer(res)) });
});

router.delete('/api/provisions/:id', requirePlan('pro'), async (req, res) => {
  const id = Number(req.params.id);
  if (!canModify(res, await findProvisionScope(id))) return res.status(403).json(FORBIDDEN);
  await deleteProvision(id);
  return res.json({ ok: true, internalDocuments: await listInternalDocuments(sessionViewer(res)) });
});
