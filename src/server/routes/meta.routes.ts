import { createRouter } from '../http/asyncRouter.ts';
import { getMethodConfig, saveMethodConfig } from '../db/index.ts';
import { validateDictionaries, validateMethodParams } from '../../core/methodParams.ts';
import { getLegislationStats } from '../legislationStats.ts';
import { requireAdmin } from '../http/session.ts';

/** Статистика законодавства та налаштування методу */
export const metaRouter = createRouter();
const router = metaRouter;

// 5. Method Params & Dictionaries
router.get('/api/legislation-stats', async (_req, res) => {
  try {
    res.json(await getLegislationStats());
  } catch (err) {
    console.error('Legislation stats failed:', (err as Error).message);
    res.status(502).json({ error: 'Не вдалося отримати дані з data.rada.gov.ua' });
  }
});

router.get('/api/config', async (_req, res) => {
  return res.json(await getMethodConfig());
});

router.put('/api/config', requireAdmin, async (req, res) => {
  try {
    const { params, dictionaries } = req.body;
    validateMethodParams(params);
    await saveMethodConfig(params, dictionaries);
    return res.json({ ok: true, ...(await getMethodConfig()) });
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
});
