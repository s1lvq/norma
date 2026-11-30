import { createRouter } from '../http/asyncRouter.ts';
import { classifyChanges } from '../../core/classifier.ts';
import { buildComplianceDigest } from '../../core/digest.ts';
import { matchActTrees } from '../../core/matcher.ts';
import { parseActToTree } from '../../core/parser.ts';
import { fetchFromRadaOpenData, parseRadaIdentifier } from '../../core/radaFetcher.ts';
import { countMonthlyComparisons, getComparisonById, getDocumentByRadaId, getMethodConfig, hasUsedEditionPairThisMonth, listComparisons, listEditions, listInternalDocuments, recordComparisonUse, runAndSaveComparison } from '../db/index.ts';
import { formatUaDate } from '../../utils/dateFormat.ts';
import { escapeHtml } from '../http/html.ts';
import { FREE_MONTHLY_COMPARISONS, planAtLeast } from '../../core/plans.ts';
import { requirePlan, sessionUser, sessionViewer } from '../http/session.ts';

/** Порівняння редакцій і експорт звітів */
export const comparisonsRouter = createRouter();
const router = comparisonsRouter;

const FREE_HISTORY_LENGTH = 5;

// 2. Comparisons
router.get('/api/comparisons', async (_req, res) => {
  const all = await listComparisons();
  const fullHistory = planAtLeast(sessionUser(res).subscription.plan, 'pro');
  return res.json({ comparisons: fullHistory ? all : all.slice(0, FREE_HISTORY_LENGTH) });
});

router.post('/api/comparisons', async (req, res) => {
  try {
    const { oldEditionId, newEditionId, params } = req.body as {
      oldEditionId: number;
      newEditionId: number;
      params?: Record<string, unknown>;
    };

    if (!oldEditionId || !newEditionId) {
      return res.status(400).json({ error: 'Оберіть стару та нову редакції для порівняння' });
    }
    if (oldEditionId === newEditionId) {
      return res.status(400).json({
        code: 'SameEditions',
        error: 'Обрано однакові редакції, змін немає',
        recommendedAction: 'Оберіть дві різні редакції акта',
      });
    }

    const user = sessionUser(res);
    if (!planAtLeast(user.subscription.plan, 'pro')) {
      const alreadyCounted = await hasUsedEditionPairThisMonth(user.id, Number(oldEditionId), Number(newEditionId));
      if (!alreadyCounted && (await countMonthlyComparisons(user.id)) >= FREE_MONTHLY_COMPARISONS) {
        return res.status(403).json({
          code: 'ComparisonLimit',
          error: `Ліміт тарифу «Базовий» — ${FREE_MONTHLY_COMPARISONS} порівнянь на місяць. Перейдіть на Pro, щоб зняти обмеження.`,
        });
      }
    }

    const payload = await runAndSaveComparison(Number(oldEditionId), Number(newEditionId), params, {
      internalDocs: await listInternalDocuments(sessionViewer(res)),
    });
    await recordComparisonUse(user.id, payload.summary.id);
    return res.json(payload);
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message || 'Помилка порівняння редакцій' });
  }
});

// Compare two editions straight from data.rada.gov.ua without saving anything.
// Each side is a dated edition (edDate) or a deferred one (edCode, e.g. ed30000101).
// Editions already in the library are read from it instead of the portal.
router.post('/api/comparisons/preview', async (req, res) => {
  try {
    const { query, old: oldRef, new: newRef } = req.body as {
      query?: string;
      old?: { edDate?: string; edCode?: string };
      new?: { edDate?: string; edCode?: string };
    };
    const radaId = parseRadaIdentifier(query ?? '');
    if (!radaId || !oldRef || !newRef) {
      return res.status(400).json({ error: 'Оберіть дві редакції для порівняння' });
    }
    const doc = await getDocumentByRadaId(radaId);
    const stored = doc ? await listEditions(doc.id) : [];
    let title = doc?.title ?? radaId;
    const load = async (ref: { edDate?: string; edCode?: string }) => {
      const inDb = ref.edDate ? stored.find((e) => e.edDate === ref.edDate) : undefined;
      if (inDb) return { text: inDb.rawText, label: ref.edDate as string };
      const fetched = await fetchFromRadaOpenData(radaId, ref.edCode ? { edCode: ref.edCode } : { edDate: ref.edDate });
      title = fetched.title || title;
      return { text: fetched.rawText, label: ref.edCode ? 'Відкладена редакція' : (fetched.edDate ?? ref.edDate ?? '') };
    };
    const [o, n] = [await load(oldRef), await load(newRef)];

    const { params, dictionaries } = await getMethodConfig();
    const start = performance.now();
    const oldTree = parseActToTree(o.text, 'p_old');
    const newTree = parseActToTree(n.text, 'p_new');
    const matching = matchActTrees(oldTree, newTree, params);
    const { changes, stats } = classifyChanges(oldTree, newTree, matching, params, dictionaries, start);
    const digest = buildComplianceDigest(radaId, oldTree, newTree, matching, changes, await listInternalDocuments(sessionViewer(res)));
    return res.json({
      summary: {
        id: 0,
        documentId: doc?.id ?? 0,
        radaId,
        documentTitle: title,
        oldEditionId: 0,
        newEditionId: 0,
        oldEdDate: o.label,
        newEdDate: n.label,
        params,
        stats,
        createdAt: new Date().toISOString(),
      },
      oldTree,
      newTree,
      pairs: matching.pairs,
      changes,
      digest,
    });
  } catch (err) {
    console.error('Preview comparison failed:', (err as Error).message);
    return res.status(502).json({ error: 'Не вдалося отримати редакції з data.rada.gov.ua. Спробуйте ще раз.' });
  }
});

router.post('/api/comparisons/quick', async (req, res) => {
  try {
    const { oldText, newText, actCode } = req.body as {
      oldText: string;
      newText: string;
      actCode?: string;
    };
    if (!oldText?.trim() || !newText?.trim()) {
      return res.status(400).json({ error: 'Вставте тексти або HTML обох редакцій' });
    }
    const { params, dictionaries } = await getMethodConfig();
    const start = performance.now();
    const oldTree = parseActToTree(oldText, 'q_old');
    const newTree = parseActToTree(newText, 'q_new');
    const matching = matchActTrees(oldTree, newTree, params);
    const { changes, stats } = classifyChanges(
      oldTree,
      newTree,
      matching,
      params,
      dictionaries,
      start
    );
    const digest = buildComplianceDigest(
      actCode || 'quick',
      oldTree,
      newTree,
      matching,
      changes,
      await listInternalDocuments(sessionViewer(res))
    );
    return res.json({
      summary: {
        id: 0,
        documentId: 0,
        radaId: actCode || 'quick',
        documentTitle: 'Швидке порівняння без збереження в БД',
        oldEditionId: 0,
        newEditionId: 0,
        oldEdDate: 'Стара редакція',
        newEdDate: 'Нова редакція',
        params,
        stats,
        createdAt: new Date().toISOString(),
      },
      oldTree,
      newTree,
      pairs: matching.pairs,
      changes,
      digest,
    });
  } catch (err) {
    return res.status(500).json({ error: (err as Error).message });
  }
});

router.get('/api/comparisons/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некоректний ID порівняння' });
  const payload = await getComparisonById(id, { internalDocs: await listInternalDocuments(sessionViewer(res)) });
  if (!payload) return res.status(404).json({ error: 'Порівняння не знайдено' });
  return res.json(payload);
});

router.get('/api/comparisons/:id/export', requirePlan('pro'), async (req, res) => {
  const id = Number(req.params.id);
  const format = String(req.query.format || 'html');
  const levelFilter = String(req.query.level || 'all');
  const payload = await getComparisonById(id, { internalDocs: await listInternalDocuments(sessionViewer(res)) });
  if (!payload) return res.status(404).json({ error: 'Порівняння не знайдено' });

  const filteredChanges = payload.changes.filter((c) => {
    if (levelFilter === 'significant') return c.level !== 'низька';
    if (levelFilter === 'high') return c.level === 'висока';
    return true;
  });

  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="norma-report-${payload.summary.radaId}.json"`);
    return res.json({
      summary: payload.summary,
      digest: payload.digest,
      changes: filteredChanges,
    });
  }

  if (format === 'csv') {
    const header = ['Документ', 'Положення', 'Прив’язка', 'Пріоритет', 'Статус', 'Зміна', 'Пояснення'];
    const lines = [header.join(';')];
    for (const grp of payload.digest.reviewGroups) {
      for (const item of grp.items) {
        const ch = item.changes[0];
        lines.push(
          [
            grp.documentTitle,
            item.clauseNo,
            item.refs.map((r) => r.nodePath).join(', '),
            `${item.priorityLevel} (${item.priorityScore})`,
            'Переглянути зміст',
            ch ? ch.contentTypes.join(' + ') : '',
            ch ? ch.explanation : '',
          ]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(';')
        );
      }
    }
    for (const item of payload.digest.renumberOnlyItems) {
      lines.push(
        [
          item.documentTitle,
          item.clauseNo,
          item.refs.map((r) => r.nodePath).join(', '),
          `низька (${item.priorityScore})`,
          'Оновити номер посилання',
          'Перенумерація',
          item.changes[0]?.explanation ?? '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(';')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="norma-report-${payload.summary.radaId}.csv"`);
    return res.send('\uFEFF' + lines.join('\n'));
  }

  // Printable HTML compliance report
  const html = `<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8" />
<title>Звіт впливу змін: ${escapeHtml(payload.summary.documentTitle)}</title>
<style>
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; max-width: 960px; margin: 32px auto; padding: 0 20px; line-height: 1.5; }
h1 { font-size: 22px; margin-bottom: 4px; }
.meta { color: #475569; font-size: 13px; margin-bottom: 24px; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 28px; }
.kpi { border: 1px solid #cbd5e1; padding: 12px; border-radius: 6px; }
.kpi-label { font-size: 12px; color: #64748b; }
.kpi-val { font-size: 20px; font-weight: 700; margin-top: 4px; }
h2 { font-size: 16px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-top: 28px; }
table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; vertical-align: top; }
th { background: #f8fafc; font-weight: 600; }
.high { color: #b91c1c; font-weight: 600; }
.med { color: #b45309; font-weight: 600; }
.print-btn { float: right; padding: 8px 14px; border: 1px solid #94a3b8; background: #f8fafc; border-radius: 6px; cursor: pointer; font-size: 13px; }
@media print { .print-btn { display: none; } body { margin: 0; max-width: none; } tr { page-break-inside: avoid; } }
</style>
</head>
<body>
<button class="print-btn" onclick="window.print()">Друк / зберегти як PDF</button>
<h1>Звіт впливу змін: ${escapeHtml(payload.summary.documentTitle)}</h1>
<div class="meta">Код акта: ${escapeHtml(payload.summary.radaId)} · Редакції: ${escapeHtml(formatUaDate(payload.summary.oldEdDate))} → ${escapeHtml(formatUaDate(payload.summary.newEdDate))} · Згенеровано: ${new Date().toLocaleDateString('uk-UA')}</div>
<div class="kpis">
  <div class="kpi"><div class="kpi-label">Положень для перегляду</div><div class="kpi-val">${payload.digest.flaggedCount} з ${payload.digest.totalProvisions}</div></div>
  <div class="kpi"><div class="kpi-label">Оновити лише посилання</div><div class="kpi-val">${payload.digest.renumberOnlyCount}</div></div>
  <div class="kpi"><div class="kpi-label">Суттєвих змін у законі</div><div class="kpi-val">${payload.summary.stats.highCount + payload.summary.stats.mediumCount} з ${payload.summary.stats.totalChanges}</div></div>
  <div class="kpi"><div class="kpi-label">Відсіяно технічних правок</div><div class="kpi-val">${Math.round(payload.summary.stats.reviewReductionE * 100)}%</div></div>
</div>
<h2>1. Внутрішні положення, що потребують перегляду</h2>
<table>
  <thead><tr><th>Документ</th><th>Положення</th><th>Прив’язка</th><th>Пріоритет</th><th>Суть змін</th></tr></thead>
  <tbody>
    ${payload.digest.reviewGroups
      .flatMap((g) =>
        g.items.map(
          (it) =>
            `<tr><td>${escapeHtml(g.documentTitle)} (${escapeHtml(g.documentVersion)})</td><td><strong>${escapeHtml(it.clauseNo)}</strong><br/>${escapeHtml(it.summary)}</td><td>${escapeHtml(it.refs.map((r) => r.nodePath).join(', '))}</td><td class="${it.priorityLevel === 'висока' ? 'high' : 'med'}">${escapeHtml(it.priorityLevel)} (${it.priorityScore})</td><td>${it.changes.map((c) => `<div><strong>${escapeHtml(c.contentTypes.join(', '))}:</strong> ${escapeHtml(c.explanation)}</div>`).join('')}</td></tr>`
        )
      )
      .join('')}
  </tbody>
</table>
<h2>2. Положення з технічним оновленням посилань (перенумерація)</h2>
<table>
  <thead><tr><th>Документ</th><th>Положення</th><th>Старе посилання</th><th>Що змінилося</th></tr></thead>
  <tbody>
    ${
      payload.digest.renumberOnlyItems.length > 0
        ? payload.digest.renumberOnlyItems
            .map(
              (it) =>
                `<tr><td>${escapeHtml(it.documentTitle)}</td><td>${escapeHtml(it.clauseNo)} — ${escapeHtml(it.summary)}</td><td>${escapeHtml(it.refs.map((r) => r.nodePath).join(', '))}</td><td>${escapeHtml(it.changes.map((c) => c.explanation).join('; '))}</td></tr>`
            )
            .join('')
        : '<tr><td colspan="4">Технічних перенумерацій для посилань реєстру не виявлено.</td></tr>'
    }
  </tbody>
</table>
<h2>3. Перелік змін акта (${filteredChanges.length})</h2>
<table>
  <thead><tr><th>Елемент</th><th>Структура</th><th>Типи змін</th><th>Значущість</th><th>Пояснення</th></tr></thead>
  <tbody>
    ${filteredChanges
      .map(
        (c) =>
          `<tr><td>${escapeHtml(c.oldPath)} → ${escapeHtml(c.newPath)}</td><td>${escapeHtml(c.structType)}</td><td>${escapeHtml(c.contentTypes.join(', '))}</td><td>${escapeHtml(c.level)} (${c.significance})</td><td>${escapeHtml(c.explanation)}</td></tr>`
      )
      .join('')}
  </tbody>
</table>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="norma-report-${payload.summary.radaId}.html"`);
  return res.send(html);
});
