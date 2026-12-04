import crypto from 'node:crypto';
import type { PlanId, UserRecord } from '../../core/types.ts';
import {
  addGroupMember,
  applyDeveloperPlan,
  createUserAccount,
  getUserById,
  getUserIdByEmail,
  promoteToAdmin,
} from '../db/index.ts';

export type DevRole = 'user' | 'admin';

export interface DevProfile {
  role: DevRole;
  plan: PlanId;
  resetTrial?: boolean;
}

const DEV_ACCOUNT = { email: 'dev@dev.norma', name: 'Dev Mode', position: 'Розробник' };
const DEV_GROUP_OWNER = { email: 'dev-group-admin@dev.norma', name: 'Адміністратор групи', position: 'Начальник юридичного відділу' };

export class DevProfileError extends Error {}

/** TEMP: ключ dev mode не вимагається, у тому числі на production. Поставити false, щоб повернути перевірку. */
const TEMP_SKIP_DEV_KEY = true;

function devModeKey(): string | null {
  return process.env.DEV_MODE_KEY?.trim() || null;
}

/** Режим розробника вмикається явно (DEV_MODE=1); у production — лише разом із ключем DEV_MODE_KEY. */
export function isDevModeEnabled(): boolean {
  if (process.env.DEV_MODE !== '1') return false;
  return process.env.NODE_ENV !== 'production' || devModeKey() !== null;
}

/** Чи потрібно вводити ключ: завжди, коли DEV_MODE_KEY задано. */
export function isDevKeyRequired(): boolean {
  if (TEMP_SKIP_DEV_KEY) return false;
  return devModeKey() !== null;
}

export function isDevKeyValid(provided: unknown): boolean {
  const expected = devModeKey();
  if (!expected || TEMP_SKIP_DEV_KEY) return true;
  if (typeof provided !== 'string') return false;
  const digest = (value: string) => crypto.createHash('sha256').update(value).digest();
  return crypto.timingSafeEqual(digest(provided), digest(expected));
}

async function ensureAccount(account: { email: string; name: string; position: string }): Promise<number> {
  const existing = await getUserIdByEmail(account.email);
  if (existing) return existing;
  const created = await createUserAccount({
    name: account.name,
    email: account.email,
    password: crypto.randomBytes(24).toString('hex'),
    role: account.position,
  });
  return created.id;
}

/** Ідентифікатор dev-користувача: оператор платформи, тож бачить панель перемикання профілю. */
export async function ensureDevUser(): Promise<number> {
  const id = await ensureAccount(DEV_ACCOUNT);
  await promoteToAdmin(DEV_ACCOUNT.email);
  return id;
}

/**
 * Виставляє профіль без оплати. Роль і тариф незалежні: адміністратор групи можливий лише
 * на тарифі «Команда»; користувач на цьому тарифі — учасник групи, якою керує інший акаунт.
 */
export async function applyDevProfile(userId: number, profile: DevProfile): Promise<UserRecord> {
  if (profile.role === 'admin' && profile.plan !== 'team') {
    throw new DevProfileError('Адміністратор групи можливий лише на тарифі «Команда»');
  }
  if (profile.plan === 'team' && profile.role === 'user') {
    const ownerId = await ensureAccount(DEV_GROUP_OWNER);
    const owner = await applyDeveloperPlan(ownerId, { plan: 'team', groupRole: 'admin' });
    await applyDeveloperPlan(userId, { plan: 'free', resetTrial: profile.resetTrial });
    await addGroupMember(owner.group!.id, (await getUserById(userId))!.email);
    return (await getUserById(userId))!;
  }
  // Спершу виходимо з чужої групи (якщо була), щоб адміністратор керував власною.
  await applyDeveloperPlan(userId, { plan: 'free' });
  return applyDeveloperPlan(userId, { plan: profile.plan, groupRole: 'admin', resetTrial: profile.resetTrial });
}
