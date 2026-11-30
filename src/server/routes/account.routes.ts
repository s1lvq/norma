import type { Response } from 'express';
import { PlanChangeError, cancelSubscription, changeUserPassword, startTrial, updateUserProfile } from '../db/index.ts';
import { createRouter } from '../http/asyncRouter.ts';
import { DevProfileError, applyDevProfile } from '../services/devMode.ts';
import { validateNewPassword } from '../http/passwords.ts';
import { extractSessionToken, requireAdmin, sessionUser } from '../http/session.ts';

/** Особистий кабінет: профіль, пароль, тариф. */
export const accountRouter = createRouter();
accountRouter.get('/api/account', (_req, res) => {
  res.json({ user: sessionUser(res) });
});

accountRouter.post('/api/account/trial', async (req, res) => {
  const { plan } = req.body as { plan?: string };
  if (plan !== 'pro' && plan !== 'team') {
    return res.status(400).json({ error: 'Невідомий план' });
  }
  try {
    return res.json({ user: await startTrial(sessionUser(res).id, plan) });
  } catch (err) {
    return res.status(409).json({ error: (err as Error).message });
  }
});

accountRouter.patch('/api/account/profile', async (req, res) => {
  const { name, role } = req.body as { name?: string; role?: string };
  if (!name?.trim() || name.trim().length > 120 || (role ?? '').length > 120) {
    return res.status(400).json({ error: 'Вкажіть ім’я (до 120 символів)' });
  }
  return res.json({ user: await updateUserProfile(sessionUser(res).id, { name, role: role ?? '' }) });
});

accountRouter.post('/api/account/password', async (req, res) => {
  const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
  const passwordError = validateNewPassword(newPassword);
  if (passwordError) return res.status(400).json({ error: passwordError });
  const ok = await changeUserPassword(sessionUser(res).id, currentPassword ?? '', newPassword!, extractSessionToken(req));
  if (!ok) return res.status(400).json({ error: 'Поточний пароль неправильний' });
  return res.json({ ok: true });
});

function respondWithPlanError(res: Response, err: unknown) {
  if (!(err instanceof PlanChangeError)) throw err;
  const status = err.code === 'PaymentUnavailable' ? 402 : err.code === 'Forbidden' ? 403 : 400;
  return res.status(status).json({ code: err.code, error: err.message });
}

/**
 * Зміна тарифу. «Базовий» — скасування підписки. Pro і «Команда» вмикаються пробним періодом;
 * коли його вже використано, потрібна оплата, а онлайн-оплату ще не підключено.
 */
accountRouter.post('/api/account/plan', async (req, res) => {
  const { plan } = req.body as { plan?: string };
  const user = sessionUser(res);
  if (plan !== 'free' && plan !== 'pro' && plan !== 'team') {
    return res.status(400).json({ error: 'Невідомий тариф' });
  }
  if (plan === user.subscription.plan) {
    return res.status(400).json({ error: 'Цей тариф уже активний' });
  }
  try {
    if (plan === 'free') return res.json({ user: await cancelSubscription(user.id) });
    if (user.subscription.trialUsed) {
      throw new PlanChangeError('Пробний період уже використано, а онлайн-оплату ще підключаємо.', 'PaymentUnavailable');
    }
    return res.json({ user: await startTrial(user.id, plan) });
  } catch (err) {
    return respondWithPlanError(res, err);
  }
});

/** Перемикання профілю для оператора платформи (dev mode): роль і тариф без оплати. */
accountRouter.post('/api/account/developer-plan', requireAdmin, async (req, res) => {
  const { role, plan, resetTrial } = req.body as { role?: string; plan?: string; resetTrial?: boolean };
  if ((role !== 'user' && role !== 'admin') || (plan !== 'free' && plan !== 'pro' && plan !== 'team')) {
    return res.status(400).json({ error: 'Вкажіть роль і тариф' });
  }
  try {
    return res.json({ user: await applyDevProfile(sessionUser(res).id, { role, plan, resetTrial: Boolean(resetTrial) }) });
  } catch (err) {
    if (err instanceof DevProfileError) return res.status(400).json({ error: err.message });
    throw err;
  }
});
