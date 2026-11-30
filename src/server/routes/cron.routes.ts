import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import { createRouter } from '../http/asyncRouter.ts';
import { extractSessionToken, requireAdmin } from '../http/session.ts';
import { checkSubscribedDocuments } from '../services/editionSync.ts';

/** Планові задачі. Викликаються зовнішнім cron-сервісом із секретом або адміністратором. */
export const cronRouter = createRouter();

function secretsMatch(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Пропускає запит із `Authorization: Bearer $CRON_SECRET`, інакше вимагає роль admin. */
const requireCronSecretOrAdmin: RequestHandler = (req, res, next) => {
  const expected = process.env.CRON_SECRET?.trim();
  const provided = extractSessionToken(req);
  if (expected && provided && secretsMatch(provided, expected)) {
    next();
    return;
  }
  requireAdmin(req, res, next);
};

cronRouter.post('/api/cron/check-subscriptions', requireCronSecretOrAdmin, async (_req, res) => {
  const results = await checkSubscribedDocuments();
  res.json({
    checked: results.length,
    newEditions: results.filter((r) => r.status === 'new_edition').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
  });
});
