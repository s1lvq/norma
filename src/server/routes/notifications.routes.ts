import { createRouter } from '../http/asyncRouter.ts';
import { listNotifications, markNotificationSeen } from '../db/index.ts';
import { requirePlan, sessionViewer } from '../http/session.ts';

/** Сповіщення про нові редакції */
export const notificationsRouter = createRouter();
const router = notificationsRouter;

// 4. Notifications
router.get('/api/notifications', requirePlan('pro'), async (_req, res) => {
  return res.json({ notifications: await listNotifications(sessionViewer(res)) });
});

router.post('/api/notifications/:id/seen', requirePlan('pro'), async (req, res) => {
  await markNotificationSeen(Number(req.params.id), sessionViewer(res));
  return res.json({ ok: true, notifications: await listNotifications(sessionViewer(res)) });
});
