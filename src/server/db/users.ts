import crypto from 'node:crypto';
import { TRIAL_DAYS } from '../../core/plans.ts';
import type { AccessRole, GroupRole, PlanId, SubscriptionInfo, UserRecord } from '../../core/types.ts';
import { inTransaction, query } from './pool.ts';
import { formatTimestamp, sha256Text } from './time.ts';

export const PASSWORD_RESET_TTL_MINUTES = 30;
const SESSION_TTL_DAYS = 14;
const DEFAULT_ROLE = 'Юрист-комплаєнс';
const DUPLICATE_EMAIL_MESSAGE = 'Користувач із такою електронною поштою вже зареєстрований';
const TRIAL_USED_MESSAGE = 'Пробний період уже використано';
const ALREADY_IN_GROUP_MESSAGE = 'Ви вже входите до групи';
const GROUP_PLAN_MANAGED_BY_ADMIN_MESSAGE = 'Підпискою групи керує її адміністратор';
const DEVELOPER_PLAN_DAYS = 365;

export class PlanChangeError extends Error {
  constructor(
    message: string,
    readonly code: 'PaymentUnavailable' | 'Forbidden' | 'Invalid'
  ) {
    super(message);
  }
}

interface UserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  access_role: AccessRole;
  password_hash: string;
  created_at: Date;
  plan: PlanId;
  plan_paid_until: Date | null;
  trial_ends_at: Date | null;
  trial_used: boolean;
  group_id: number | null;
  group_name: string | null;
  member_role: GroupRole | null;
  group_paid_until: Date | null;
  group_trial_ends_at: Date | null;
}

const USER_SELECT = `
  SELECT u.*, gm.group_id, gm.member_role, g.name AS group_name,
         g.plan_paid_until AS group_paid_until, g.trial_ends_at AS group_trial_ends_at
  FROM users u
  LEFT JOIN group_members gm ON gm.user_id = u.id
  LEFT JOIN groups g ON g.id = gm.group_id`;

// ---------- Паролі ----------

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Хеш для невідомого email: невдалий вхід триває стільки ж, скільки вхід з хибним паролем.
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

// ---------- Відображення рядків ----------

interface PlanWindow {
  paidUntil: Date | null;
  trialEndsAt: Date | null;
}

function windowStatus(window: PlanWindow, now: number): 'active' | 'trial' | null {
  if (window.paidUntil && window.paidUntil.getTime() > now) return 'active';
  if (window.trialEndsAt && window.trialEndsAt.getTime() > now) return 'trial';
  return null;
}

/** Діючий тариф: тариф групи («Команда») має пріоритет над власним Pro. */
function toSubscription(row: UserRow): SubscriptionInfo {
  const now = Date.now();
  const groupStatus = row.group_id
    ? windowStatus({ paidUntil: row.group_paid_until, trialEndsAt: row.group_trial_ends_at }, now)
    : null;
  if (groupStatus) {
    const trialEndsAt = groupStatus === 'trial' ? row.group_trial_ends_at!.toISOString() : null;
    return { plan: 'team', status: groupStatus, trialEndsAt, trialUsed: row.trial_used };
  }
  const ownStatus = row.plan === 'pro' ? windowStatus({ paidUntil: row.plan_paid_until, trialEndsAt: row.trial_ends_at }, now) : null;
  if (ownStatus) {
    const trialEndsAt = ownStatus === 'trial' ? row.trial_ends_at!.toISOString() : null;
    return { plan: 'pro', status: ownStatus, trialEndsAt, trialUsed: row.trial_used };
  }
  return { plan: 'free', status: 'free', trialEndsAt: null, trialUsed: row.trial_used };
}

function toUserRecord(row: UserRow): UserRecord {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    accessRole: row.access_role,
    createdAt: formatTimestamp(row.created_at),
    group: row.group_id ? { id: row.group_id, name: row.group_name!, memberRole: row.member_role! } : null,
    subscription: toSubscription(row),
  };
}

// ---------- Облікові записи ----------

export async function countUsers(): Promise<number> {
  const [row] = await query<{ n: number }>('SELECT COUNT(*)::int AS n FROM users');
  return row.n;
}

export async function createUserAccount(input: {
  name: string;
  email: string;
  password: string;
  role?: string;
}): Promise<UserRecord> {
  const rows = await query<{ id: number }>(
    `INSERT INTO users (name, email, role, password_hash) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [input.name.trim(), input.email.trim().toLowerCase(), input.role?.trim() || DEFAULT_ROLE, hashPassword(input.password)]
  );
  if (!rows[0]) throw new Error(DUPLICATE_EMAIL_MESSAGE);
  return (await getUserById(rows[0].id))!;
}

export async function authenticateUserAccount(email: string, password: string): Promise<UserRecord | null> {
  const [row] = await query<UserRow>(`${USER_SELECT} WHERE u.email = $1`, [email.trim().toLowerCase()]);
  if (!row) {
    verifyPassword(password, DUMMY_PASSWORD_HASH);
    return null;
  }
  return verifyPassword(password, row.password_hash) ? toUserRecord(row) : null;
}

export async function getUserIdByEmail(email: string): Promise<number | null> {
  const [row] = await query<{ id: number }>('SELECT id FROM users WHERE email = $1', [email.trim().toLowerCase()]);
  return row?.id ?? null;
}

export async function getUserById(userId: number): Promise<UserRecord | null> {
  const [row] = await query<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [userId]);
  return row ? toUserRecord(row) : null;
}

export async function updateUserProfile(userId: number, input: { name: string; role: string }): Promise<UserRecord> {
  const rows = await query('UPDATE users SET name = $2, role = $3 WHERE id = $1 RETURNING id', [
    userId,
    input.name.trim(),
    input.role.trim() || DEFAULT_ROLE,
  ]);
  if (rows.length === 0) throw new Error('Користувача не знайдено');
  return (await getUserById(userId))!;
}

/**
 * Вмикає одноразовий пробний період без картки. Pro належить користувачеві,
 * «Команда» — новій групі, в якій він стає адміністратором.
 */
export async function startTrial(userId: number, plan: Exclude<PlanId, 'free'>): Promise<UserRecord> {
  await inTransaction(async (client) => {
    const [user] = await query<{ name: string; group_id: number | null }>(
      `SELECT u.name, gm.group_id FROM users u LEFT JOIN group_members gm ON gm.user_id = u.id
       WHERE u.id = $1 AND u.trial_used = FALSE FOR UPDATE OF u`,
      [userId],
      client
    );
    if (!user) throw new Error(TRIAL_USED_MESSAGE);

    if (plan === 'pro') {
      await query(
        `UPDATE users SET plan = 'pro', trial_used = TRUE, trial_ends_at = NOW() + make_interval(days => $2) WHERE id = $1`,
        [userId, TRIAL_DAYS],
        client
      );
      return;
    }
    if (user.group_id) throw new Error(ALREADY_IN_GROUP_MESSAGE);
    const [group] = await query<{ id: number }>(
      `INSERT INTO groups (name, trial_ends_at) VALUES ($1, NOW() + make_interval(days => $2)) RETURNING id`,
      [`Команда ${user.name}`.slice(0, 120), TRIAL_DAYS],
      client
    );
    await query(`INSERT INTO group_members (group_id, user_id, member_role) VALUES ($1, $2, 'admin')`, [group.id, userId], client);
    await query('UPDATE users SET trial_used = TRUE WHERE id = $1', [userId], client);
  });
  return (await getUserById(userId))!;
}

/**
 * Скасовує платний тариф. Власний Pro завершується одразу; тариф групи скасовує її адміністратор
 * (група й дані лишаються, учасники повертаються на «Базовий»).
 */
export async function cancelSubscription(userId: number): Promise<UserRecord> {
  const user = await getUserById(userId);
  if (!user) throw new PlanChangeError('Користувача не знайдено', 'Invalid');
  if (user.subscription.plan === 'free') throw new PlanChangeError('У вас уже Базовий план', 'Invalid');

  if (user.subscription.plan === 'team') {
    if (user.group?.memberRole !== 'admin') throw new PlanChangeError(GROUP_PLAN_MANAGED_BY_ADMIN_MESSAGE, 'Forbidden');
    await query('UPDATE groups SET plan_paid_until = NULL, trial_ends_at = NULL WHERE id = $1', [user.group.id]);
  } else {
    await query('UPDATE users SET plan = \'free\', plan_paid_until = NULL, trial_ends_at = NULL WHERE id = $1', [userId]);
  }
  return (await getUserById(userId))!;
}

export type DeveloperGroupRole = GroupRole;

/**
 * Режим розробника: миттєво виставляє тариф і роль у групі без оплати та пробного періоду,
 * щоб переглянути інтерфейс кожного рівня доступу. Викликається лише для оператора платформи.
 */
export async function applyDeveloperPlan(
  userId: number,
  input: { plan: PlanId; groupRole?: DeveloperGroupRole; resetTrial?: boolean }
): Promise<UserRecord> {
  await inTransaction(async (client) => {
    const [membership] = await query<{ group_id: number }>('SELECT group_id FROM group_members WHERE user_id = $1', [userId], client);

    if (input.plan === 'team') {
      let groupId = membership?.group_id;
      if (!groupId) {
        const [user] = await query<{ name: string }>('SELECT name FROM users WHERE id = $1', [userId], client);
        const [group] = await query<{ id: number }>('INSERT INTO groups (name) VALUES ($1) RETURNING id', [`Команда ${user.name}`.slice(0, 120)], client);
        groupId = group.id;
        await query('INSERT INTO group_members (group_id, user_id, member_role) VALUES ($1, $2, \'admin\')', [groupId, userId], client);
      }
      await query('UPDATE groups SET plan_paid_until = NOW() + make_interval(days => $2), trial_ends_at = NULL WHERE id = $1', [groupId, DEVELOPER_PLAN_DAYS], client);
      await query('UPDATE group_members SET member_role = $2 WHERE user_id = $1', [userId, input.groupRole ?? 'admin'], client);
      await query('UPDATE users SET plan = \'free\', plan_paid_until = NULL, trial_ends_at = NULL WHERE id = $1', [userId], client);
    } else {
      await query('DELETE FROM group_members WHERE user_id = $1', [userId], client);
      const paidUntil = input.plan === 'pro' ? `NOW() + make_interval(days => ${DEVELOPER_PLAN_DAYS})` : 'NULL';
      await query(`UPDATE users SET plan = $2, plan_paid_until = ${paidUntil}, trial_ends_at = NULL WHERE id = $1`, [userId, input.plan], client);
    }
    if (input.resetTrial) await query('UPDATE users SET trial_used = FALSE WHERE id = $1', [userId], client);
  });
  return (await getUserById(userId))!;
}

/** Changes the password and signs out every other session. */
export async function changeUserPassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
  keepSessionToken: string
): Promise<boolean> {
  const [row] = await query<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [userId]);
  if (!row || !verifyPassword(currentPassword, row.password_hash)) return false;
  await inTransaction(async (client) => {
    await query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, hashPassword(newPassword)], client);
    await query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, sha256Text(keepSessionToken)], client);
  });
  return true;
}

// ---------- Сесії (у БД лежить лише SHA-256 токена) ----------

export async function createUserSession(userId: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, NOW() + make_interval(days => $3))`,
    [sha256Text(token), userId, SESSION_TTL_DAYS]
  );
  return token;
}

export async function getUserBySessionToken(token: string): Promise<UserRecord | null> {
  if (!token) return null;
  const [row] = await query<UserRow>(
    `${USER_SELECT} JOIN sessions s ON s.user_id = u.id
     WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
    [sha256Text(token)]
  );
  return row ? toUserRecord(row) : null;
}

export async function deleteUserSession(token: string): Promise<void> {
  if (!token) return;
  await query('DELETE FROM sessions WHERE token_hash = $1', [sha256Text(token)]);
}

export async function purgeExpiredAuthTokens(): Promise<void> {
  await query('DELETE FROM sessions WHERE expires_at < NOW()');
  await query("DELETE FROM password_resets WHERE expires_at < NOW() - INTERVAL '1 day'");
}

// ---------- Скидання пароля ----------

/**
 * Creates a single-use reset token for the account with this email.
 * Returns null when no such account exists (callers must not reveal that).
 */
export async function createPasswordResetToken(email: string): Promise<{ token: string; user: UserRecord } | null> {
  const [row] = await query<UserRow>(`${USER_SELECT} WHERE u.email = $1`, [email.trim().toLowerCase()]);
  if (!row) return null;

  const token = crypto.randomBytes(32).toString('base64url');
  await inTransaction(async (client) => {
    await query('DELETE FROM password_resets WHERE user_id = $1', [row.id], client);
    await query(
      `INSERT INTO password_resets (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + make_interval(mins => $3))`,
      [sha256Text(token), row.id, PASSWORD_RESET_TTL_MINUTES],
      client
    );
  });
  return { token, user: toUserRecord(row) };
}

/** Sets a new password if the token is valid, unused and not expired; consumes it and signs the user out everywhere. */
export async function resetPasswordWithToken(token: string, newPassword: string): Promise<boolean> {
  if (!token) return false;
  return inTransaction(async (client) => {
    const [reset] = await query<{ user_id: number }>(
      `SELECT user_id FROM password_resets
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       FOR UPDATE`,
      [sha256Text(token)],
      client
    );
    if (!reset) return false;

    await query('UPDATE users SET password_hash = $2 WHERE id = $1', [reset.user_id, hashPassword(newPassword)], client);
    await query('UPDATE password_resets SET used_at = NOW() WHERE token_hash = $1', [sha256Text(token)], client);
    await query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [reset.user_id], client);
    await query('DELETE FROM sessions WHERE user_id = $1', [reset.user_id], client);
    return true;
  });
}

// ---------- Адміністратори ----------

/** Призначає адміністратором акаунт із вказаною поштою. Єдиний шлях до ролі admin — не API реєстрації. */
export async function promoteToAdmin(email: string): Promise<boolean> {
  const rows = await query('UPDATE users SET access_role = \'admin\' WHERE email = $1 RETURNING id', [email.trim().toLowerCase()]);
  return rows.length > 0;
}
