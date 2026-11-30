import type { Response } from 'express';
import { GroupError, addGroupMember, getGroup, removeGroupMember, renameGroup, setMemberRole } from '../db/index.ts';
import { createRouter } from '../http/asyncRouter.ts';
import { requireGroupAdmin, sessionUser } from '../http/session.ts';

/** Група (тариф «Команда»): склад учасників і їх ролі. */
export const groupRouter = createRouter();

const MAX_NAME_LENGTH = 120;

function groupIdOf(res: Response): number {
  return sessionUser(res).group!.id;
}

function respondWithError(res: Response, err: unknown) {
  if (err instanceof GroupError) return res.status(400).json({ error: err.message });
  throw err;
}

groupRouter.get('/api/group', async (_req, res) => {
  const membership = sessionUser(res).group;
  res.json({ group: membership ? await getGroup(membership.id) : null });
});

groupRouter.patch('/api/group', requireGroupAdmin, async (req, res) => {
  const { name } = req.body as { name?: string };
  if (!name?.trim() || name.trim().length > MAX_NAME_LENGTH) {
    return res.status(400).json({ error: `Вкажіть назву групи (до ${MAX_NAME_LENGTH} символів)` });
  }
  await renameGroup(groupIdOf(res), name);
  return res.json({ group: await getGroup(groupIdOf(res)) });
});

groupRouter.post('/api/group/members', requireGroupAdmin, async (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email?.trim()) return res.status(400).json({ error: 'Вкажіть пошту учасника' });
  try {
    await addGroupMember(groupIdOf(res), email);
  } catch (err) {
    return respondWithError(res, err);
  }
  return res.json({ group: await getGroup(groupIdOf(res)) });
});

groupRouter.delete('/api/group/members/:userId', requireGroupAdmin, async (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId)) return res.status(400).json({ error: 'Некоректний ID учасника' });
  try {
    await removeGroupMember(groupIdOf(res), userId);
  } catch (err) {
    return respondWithError(res, err);
  }
  return res.json({ group: await getGroup(groupIdOf(res)) });
});

groupRouter.patch('/api/group/members/:userId', requireGroupAdmin, async (req, res) => {
  const userId = Number(req.params.userId);
  const { memberRole } = req.body as { memberRole?: string };
  if (!Number.isInteger(userId) || (memberRole !== 'admin' && memberRole !== 'member')) {
    return res.status(400).json({ error: 'Вкажіть учасника та роль' });
  }
  try {
    await setMemberRole(groupIdOf(res), userId, memberRole);
  } catch (err) {
    return respondWithError(res, err);
  }
  return res.json({ group: await getGroup(groupIdOf(res)) });
});

/** Учасник сам залишає групу. */
groupRouter.delete('/api/group/membership', async (_req, res) => {
  const user = sessionUser(res);
  if (!user.group) return res.status(400).json({ error: 'Ви не входите до жодної групи' });
  try {
    await removeGroupMember(user.group.id, user.id);
  } catch (err) {
    return respondWithError(res, err);
  }
  return res.json({ ok: true });
});
