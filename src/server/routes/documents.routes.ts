import type { Response } from 'express';
import { createRouter } from '../http/asyncRouter.ts';
import { notifySubscribers, storeCurrentEdition } from '../services/editionSync.ts';
import { parseActToTree } from '../../core/parser.ts';
import { checkRadaEditionExists, discoverRadaEditions, fetchFromRadaOpenData, normalizeRadaDate, parseRadaIdentifier, parseRadaQuery, RadaPortalError, searchRadaActs, type RadaEditionCategory } from '../../core/radaFetcher.ts';
import { deleteDocument, getDocumentByRadaId, listComparisons, listDocuments, listEditions, listNotifications, listSubscribers, runAndSaveComparison, setDocumentSubscription, upsertDocument, upsertEdition } from '../db/index.ts';
import { formatUaDate } from '../../utils/dateFormat.ts';
import { planAtLeast } from '../../core/plans.ts';
import { requireAdmin, requirePlan, sessionUser, sessionViewer } from '../http/session.ts';

/** Нормативні акти та їх редакції */
export const documentsRouter = createRouter();
const router = documentsRouter;

// 1. Documents & Editions
/** Особиста підписка під час завантаження акта; доступна з тарифу Pro, інакше мовчки ігнорується. */
async function applyRequestedSubscription(res: Response, documentId: number, requested: boolean | undefined): Promise<void> {
  const user = sessionUser(res);
  if (requested !== true || !planAtLeast(user.subscription.plan, 'pro')) return;
  await setDocumentSubscription(documentId, { userId: user.id }, true, user.id);
}

router.get('/api/documents', async (req, res) => {
  const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
  const docs = await listDocuments(sessionViewer(res));
  if (!query) {
    return res.json({ documents: docs });
  }
  const qLower = query.toLowerCase();
  const matched = docs.filter(
    (d) =>
      d.radaId.toLowerCase().includes(qLower) ||
      d.title.toLowerCase().includes(qLower)
  );
  return res.json({ documents: matched });
});

router.get('/api/documents/:id/editions', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некоректний ідентифікатор акта' });
  return res.json({ editions: await listEditions(id) });
});

router.post('/api/documents/search', async (req, res) => {
  try {
    const { query } = req.body as { query?: string };
    const q = (query ?? '').trim();
    if (!q) {
      return res.status(400).json({ error: 'Введіть номер, назву або посилання на акт' });
    }
    const localDocs = (await listDocuments()).map((d) => ({
      radaId: d.radaId,
      title: d.title,
      kind: d.kind,
    }));
    const result = await searchRadaActs(q, localDocs);
    return res.json(result);
  } catch (err) {
    if (err instanceof RadaPortalError) {
      return res.status(err.statusCode).json({ error: err.message, recommendedAction: err.recommendedAction });
    }
    return res.status(500).json({ error: 'Не вдалося виконати пошук актів' });
  }
});

router.post('/api/documents/discover-editions', async (req, res) => {
  try {
    const { query, edDate } = req.body as { query?: string; edDate?: string };
    const rawQuery = (query ?? '').trim();
    if (!rawQuery) {
      return res.status(400).json({ error: 'Введіть номер/код акта, назву або посилання на data.rada.gov.ua' });
    }

    const parsed = parseRadaQuery(rawQuery);
    let targetIdentifier = parsed.radaId;
    const requestedEdDate = normalizeRadaDate(edDate ?? '') ?? parsed.extractedEdDate ?? null;

    if (!targetIdentifier) {
      const localDocs = (await listDocuments()).map((d) => ({
        radaId: d.radaId,
        title: d.title,
        kind: d.kind,
      }));
      const searchRes = await searchRadaActs(rawQuery, localDocs);
      if (searchRes.matches.length === 0) {
        return res.status(404).json({
          code: 'DocumentNotFound',
          error: `Акт за запитом «${rawQuery}» не знайдено`,
          recommendedAction:
            'Спробуйте вказати коротшу ключову назву або точний реєстраційний номер / посилання з data.rada.gov.ua.',
        });
      }
      if (searchRes.matches.length > 1) {
        return res.json({
          needsSelection: true,
          matches: searchRes.matches,
          requestedEdDate,
        });
      }
      targetIdentifier = searchRes.matches[0].radaId;
    }

    const discovery = await discoverRadaEditions(targetIdentifier);
    const existingDoc = (await getDocumentByRadaId(discovery.radaId)) ?? (await getDocumentByRadaId(targetIdentifier));
    const localEditions = existingDoc ? await listEditions(existingDoc.id) : [];

    const today = new Date().toISOString().slice(0, 10);

    // Merge remote VRU editions + any real-date editions already stored locally
    const byDate = new Map<
      string,
      {
        edDate: string;
        edCode: string;
        label: string;
        isCurrent: boolean;
        isScheduled: boolean;
        category: RadaEditionCategory;
        sourceNote: string;
        inDb: boolean;
        editionId: number | null;
      }
    >();

    for (const remote of discovery.editions) {
      const isScheduled = Boolean(remote.isScheduled ?? remote.edDate > today);
      const category: RadaEditionCategory =
        remote.category ?? (remote.isCurrent ? 'active' : isScheduled ? 'scheduled' : 'historical');
      byDate.set(remote.edDate, {
        edDate: remote.edDate,
        edCode: remote.edCode,
        label: remote.label,
        isCurrent: remote.isCurrent,
        isScheduled,
        category,
        sourceNote: remote.sourceNote || 'data.rada.gov.ua',
        inDb: false,
        editionId: null,
      });
    }

    for (const local of localEditions) {
      const validIso = normalizeRadaDate(local.edDate);
      if (!validIso) continue;
      const existing = byDate.get(validIso);
      if (existing) {
        existing.inDb = true;
        existing.editionId = local.id;
      } else {
        const isScheduled = validIso > today;
        const isCurrent = !discovery.isNotInForce && discovery.currentEdDate === validIso;
        const category: RadaEditionCategory = isCurrent
          ? 'active'
          : isScheduled
          ? 'scheduled'
          : 'historical';
        const displayIso = formatUaDate(validIso);
        byDate.set(validIso, {
          edDate: validIso,
          edCode: `ed${validIso.replace(/-/g, '')}`,
          label: isCurrent
            ? `${displayIso} — Чинна редакція`
            : isScheduled
            ? `${displayIso} — Запланована редакція`
            : displayIso,
          isCurrent,
          isScheduled,
          category,
          sourceNote: 'Збережено в базі',
          inDb: true,
          editionId: local.id,
        });
      }
    }

    const merged = Array.from(byDate.values()).sort((a, b) => b.edDate.localeCompare(a.edDate));

    let requestedDateCheck: {
      edDate: string;
      exists: boolean;
      activeOnDate?: string | null;
      message: string;
    } | null = null;

    if (requestedEdDate) {
      if (byDate.has(requestedEdDate)) {
        requestedDateCheck = {
          edDate: requestedEdDate,
          exists: true,
          message: `Редакцію від ${formatUaDate(requestedEdDate)} знайдено та обрано.`,
        };
      } else {
        const check = await checkRadaEditionExists(discovery.radaId, requestedEdDate);
        if (check.exists) {
          const isScheduled = requestedEdDate > today;
          const displayReq = formatUaDate(requestedEdDate);
          byDate.set(requestedEdDate, {
            edDate: requestedEdDate,
            edCode: check.edCode || `ed${requestedEdDate.replace(/-/g, '')}`,
            label: isScheduled ? `${displayReq} — Запланована редакція` : displayReq,
            isCurrent: false,
            isScheduled,
            category: isScheduled ? 'scheduled' : 'historical',
            sourceNote: 'Підтверджено на data.rada.gov.ua',
            inDb: false,
            editionId: null,
          });
        }
        requestedDateCheck = {
          edDate: requestedEdDate,
          exists: check.exists,
          activeOnDate: check.activeOnDate ?? null,
          message: check.message,
        };
      }
    } else if (edDate && edDate.trim()) {
      requestedDateCheck = {
        edDate: edDate.trim(),
        exists: false,
        message: 'Вказано некоректну або умовну дату редакції (наприклад, 3000-...) — таку редакцію обрати не можна.',
      };
    }

    const finalMerged = Array.from(byDate.values()).sort((a, b) => b.edDate.localeCompare(a.edDate));

    return res.json({
      needsSelection: false,
      radaId: discovery.radaId,
      title: existingDoc?.title && !discovery.cardAvailable ? existingDoc.title : discovery.title,
      kind: existingDoc?.kind && !discovery.cardAvailable ? existingDoc.kind : discovery.kind,
      docStatus: discovery.docStatus ?? null,
      isNotInForce: Boolean(discovery.isNotInForce),
      documentId: existingDoc?.id ?? null,
      currentEdDate: discovery.currentEdDate,
      cardAvailable: discovery.cardAvailable,
      editions: finalMerged,
      conditionalEditions: discovery.conditionalEditions ?? [],
      requestedDateCheck,
    });
  } catch (err) {
    if (err instanceof RadaPortalError) {
      return res.status(err.statusCode).json({
        code: err.code,
        error: err.message,
        recommendedAction: err.recommendedAction,
        upstreamStatus: err.upstreamStatus,
      });
    }
    return res.status(500).json({ error: 'Непередбачена помилка при пошуку редакцій акта' });
  }
});

router.post('/api/documents/check-edition', async (req, res) => {
  try {
    const { query, edDate } = req.body as { query?: string; edDate?: string };
    const radaId = parseRadaIdentifier(query ?? '');
    const normDate = normalizeRadaDate(edDate ?? '');
    if (!normDate) {
      return res.status(400).json({
        exists: false,
        error: 'Вкажіть коректну дату редакції (YYYY-MM-DD).',
      });
    }

    const existingDoc = await getDocumentByRadaId(radaId);
    const localMatch = existingDoc
      ? (await listEditions(existingDoc.id)).find((e) => e.edDate === normDate)
      : undefined;
    if (localMatch) {
      return res.json({
        exists: true,
        inDb: true,
        editionId: localMatch.id,
        edDate: normDate,
        edCode: `ed${normDate.replace(/-/g, '')}`,
        message: `Редакція від ${formatUaDate(normDate)} вже збережена в бібліотеці.`,
      });
    }

    const check = await checkRadaEditionExists(radaId, normDate);
    return res.json({
      ...check,
      inDb: false,
      editionId: null,
    });
  } catch (err) {
    if (err instanceof RadaPortalError) {
      return res.status(err.statusCode).json({
        exists: false,
        error: err.message,
      });
    }
    return res.status(500).json({
      exists: false,
      error: 'Не вдалося перевірити дату редакції на порталі',
    });
  }
});

router.post('/api/documents/fetch-open-data', async (req, res) => {
  try {
    const { query, subscribe, edDate, edDates, edCode } = req.body as {
      query?: string;
      subscribe?: boolean;
      edDate?: string;
      edDates?: string[];
      edCode?: string;
    };
    const radaId = parseRadaIdentifier(query ?? '');
    const existingDoc = await getDocumentByRadaId(radaId);

    // Multi-edition batch fetch support when user selects multiple discovered editions
    if (Array.isArray(edDates) && edDates.length > 0) {
      let doc = existingDoc;
      const importedEditions: unknown[] = [];
      const failedEditions: Array<{ edDate: string; error: string }> = [];

      for (const targetDate of edDates) {
        try {
          const fetched = await fetchFromRadaOpenData(radaId, { edDate: targetDate });
          doc = await upsertDocument({
            radaId: fetched.radaId,
            title: fetched.title,
            kind: fetched.kind,
              lastModified: fetched.lastModified ?? doc?.lastModified ?? null,
          });
          const { edition } = await upsertEdition({
            documentId: doc.id,
            edDate: fetched.edDate,
            sourceType: 'open_data',
            rawText: fetched.rawText,
          });
          importedEditions.push(edition);
        } catch (e) {
          failedEditions.push({
            edDate: targetDate,
            error: e instanceof Error ? e.message : 'Помилка завантаження редакції',
          });
        }
      }

      if (doc) await applyRequestedSubscription(res, doc.id, subscribe);

      if (importedEditions.length === 0 && failedEditions.length > 0) {
        return res.status(502).json({
          code: 'PortalUnavailable',
          error: failedEditions[0].error,
          recommendedAction:
            'Не всі ретроспективні редакції віддаються через Open Data API. Завантажте старішу версію вручну або з файла (.html / .txt).',
          failedEditions,
        });
      }

      return res.json({
        notModified: false,
        document: doc,
        importedEditions,
        failedEditions,
        editions: doc ? await listEditions(doc.id) : [],
      });
    }

    const fetched = await fetchFromRadaOpenData(radaId, {
      ifModifiedSince: edDate || edCode ? null : existingDoc?.lastModified ?? null,
      edDate: edDate ?? null,
      edCode: edCode ?? null,
    });

    if (fetched.notModified && existingDoc) {
      return res.json({
        notModified: true,
        document: existingDoc,
        editions: await listEditions(existingDoc.id),
        message: 'Чинна редакція на порталі відкритих даних не змінилася з моменту останнього запиту',
      });
    }

    const { document: doc, edition, isNew, autoComparisonId } = await storeCurrentEdition({
      fetched,
      existingDoc,
      autoCompare: !edDate,
    });
    await applyRequestedSubscription(res, doc.id, subscribe);

    return res.json({
      notModified: false,
      isNewEdition: isNew,
      document: doc,
      edition,
      editions: await listEditions(doc.id),
      autoComparisonId,
    });
  } catch (err) {
    if (err instanceof RadaPortalError) {
      return res.status(err.statusCode).json({
        code: err.code,
        error: err.message,
        recommendedAction: err.recommendedAction,
        upstreamStatus: err.upstreamStatus,
      });
    }
    return res.status(500).json({ error: 'Непередбачена помилка при зверненні до порталу' });
  }
});

router.post('/api/documents/editions', async (req, res) => {
  try {
    const { radaId, title, kind, edDate, rawText, sourceType } = req.body as {
      radaId: string;
      title?: string;
      kind?: string;
      edDate: string;
      rawText: string;
      sourceType?: 'open_data' | 'html_upload' | 'text_paste';
    };

    if (!radaId?.trim() || !edDate?.trim() || !rawText?.trim()) {
      return res.status(400).json({
        error: 'Вкажіть код акта, дату редакції та текст або HTML-файл',
      });
    }

    const cleanCode = radaId.trim();
    const doc = await upsertDocument({
      radaId: cleanCode,
      title: title?.trim() || `Нормативно-правовий акт № ${cleanCode}`,
      kind: kind?.trim() || 'Закон України',
    });

    const prevEditions = await listEditions(doc.id);
    const { edition, isNew } = await upsertEdition({
      documentId: doc.id,
      edDate: edDate.trim(),
      sourceType: sourceType ?? 'text_paste',
      rawText,
    });

    const tree = parseActToTree(rawText, `preview_${edition.id}`);
    if (tree.nodeCount === 0) {
      return res.status(422).json({
        code: 'ParseError',
        error: 'Структуру цього акта не вдалося розпізнати',
        recommendedAction: 'Перевірте, чи містить текст заголовки статей або абзаци',
      });
    }

    // If subscribed and newer edition added, auto-compare with previous edition
    let autoComparisonId: number | null = null;
    if (isNew && (await listSubscribers(doc.id)).length > 0 && prevEditions.length > 0) {
      const sortedPrev = [...prevEditions].sort((a, b) => a.edDate.localeCompare(b.edDate));
      const latestPrev = sortedPrev[sortedPrev.length - 1];
      if (latestPrev.edDate < edition.edDate) {
        const cmp = await runAndSaveComparison(latestPrev.id, edition.id);
        autoComparisonId = cmp.summary.id;
        await notifySubscribers({
          documentId: doc.id,
          oldEdDate: latestPrev.edDate,
          newEdDate: edition.edDate,
          comparisonId: cmp.summary.id,
          summary: `Додано нову редакцію ${formatUaDate(edition.edDate)}: виявлено ${cmp.summary.stats.totalChanges} змін (${cmp.summary.stats.highCount} високих)`,
          highCount: cmp.summary.stats.highCount,
          totalCount: cmp.summary.stats.totalChanges,
        });
      }
    }

    return res.json({
      document: doc,
      edition,
      editions: await listEditions(doc.id),
      parsedNodeCount: tree.nodeCount,
      autoComparisonId,
    });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message || 'Помилка збереження редакції' });
  }
});

router.post('/api/documents/:id/subscribe', requirePlan('pro'), async (req, res) => {
  const id = Number(req.params.id);
  const { subscribed, scope } = req.body as { subscribed: boolean; scope?: 'personal' | 'group' };
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некоректний ID' });

  const user = sessionUser(res);
  if (scope === 'group') {
    if (user.group?.memberRole !== 'admin' || user.subscription.plan !== 'team') {
      return res.status(403).json({ error: 'Спільний моніторинг налаштовує адміністратор групи на тарифі «Команда»' });
    }
    await setDocumentSubscription(id, { groupId: user.group.id }, Boolean(subscribed), user.id);
  } else {
    await setDocumentSubscription(id, { userId: user.id }, Boolean(subscribed), user.id);
  }
  return res.json({ ok: true, documents: await listDocuments(sessionViewer(res)) });
});

router.delete('/api/documents/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некоректний ID акта' });
  const deleted = await deleteDocument(id);
  if (!deleted) return res.status(404).json({ error: 'Акт у базі не знайдено' });
  return res.json({
    ok: true,
    documents: await listDocuments(sessionViewer(res)),
    comparisons: await listComparisons(),
    notifications: await listNotifications(sessionViewer(res)),
  });
});
