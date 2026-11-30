import { createUserSession } from '../db/index.ts';
import { createRouter } from '../http/asyncRouter.ts';
import { DevProfileError, applyDevProfile, ensureDevUser, isDevKeyRequired, isDevKeyValid, isDevModeEnabled, type DevRole } from '../services/devMode.ts';

/** Вхід у режимі розробника: без пароля, лише коли DEV_MODE=1. */
export const devRouter = createRouter();

devRouter.get('/api/dev/status', (_req, res) => {
  res.json({ enabled: isDevModeEnabled(), keyRequired: isDevKeyRequired() });
});

devRouter.post('/api/dev/login', async (req, res) => {
  if (!isDevModeEnabled()) return res.status(404).json({ error: 'Not found' });
  const { role, plan, key } = req.body as { role?: string; plan?: string; key?: string };
  if (!isDevKeyValid(key)) return res.status(401).json({ error: 'Невірний ключ dev mode' });
  if ((role !== 'user' && role !== 'admin') || (plan !== 'free' && plan !== 'pro' && plan !== 'team')) {
    return res.status(400).json({ error: 'Вкажіть роль і тариф' });
  }
  try {
    const userId = await ensureDevUser();
    const user = await applyDevProfile(userId, { role: role as DevRole, plan, resetTrial: true });
    return res.json({ user, token: await createUserSession(userId) });
  } catch (err) {
    if (err instanceof DevProfileError) return res.status(400).json({ error: err.message });
    throw err;
  }
});
