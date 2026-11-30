import { MAX_GROUP_MEMBERS } from '../../core/plans.ts';
import type { GroupMemberRecord, GroupRecord, GroupRole } from '../../core/types.ts';
import { inTransaction, query } from './pool.ts';
import { formatTimestamp } from './time.ts';

interface MemberRow {
  user_id: number;
  name: string;
  email: string;
  role: string;
  member_role: GroupRole;
  joined_at: Date;
}

export class GroupError extends Error {}

function toMember(row: MemberRow): GroupMemberRecord {
  return {
    userId: row.user_id,
    name: row.name,
    email: row.email,
    position: row.role,
    memberRole: row.member_role,
    joinedAt: formatTimestamp(row.joined_at),
  };
}

export async function getGroup(groupId: number): Promise<GroupRecord | null> {
  const [group] = await query<{ id: number; name: string }>('SELECT id, name FROM groups WHERE id = $1', [groupId]);
  if (!group) return null;
  const members = await query<MemberRow>(
    `SELECT gm.user_id, u.name, u.email, u.role, gm.member_role, gm.joined_at
     FROM group_members gm JOIN users u ON u.id = gm.user_id
     WHERE gm.group_id = $1
     ORDER BY gm.member_role, gm.joined_at`,
    [groupId]
  );
  return { id: group.id, name: group.name, maxMembers: MAX_GROUP_MEMBERS, members: members.map(toMember) };
}

export async function renameGroup(groupId: number, name: string): Promise<void> {
  await query('UPDATE groups SET name = $2 WHERE id = $1', [groupId, name.trim()]);
}

/** Додає зареєстрованого користувача до групи за поштою. */
export async function addGroupMember(groupId: number, email: string): Promise<void> {
  await inTransaction(async (client) => {
    await query('SELECT id FROM groups WHERE id = $1 FOR UPDATE', [groupId], client);
    const [{ n }] = await query<{ n: number }>('SELECT COUNT(*)::int AS n FROM group_members WHERE group_id = $1', [groupId], client);
    if (n >= MAX_GROUP_MEMBERS) throw new GroupError(`У групі може бути не більше ${MAX_GROUP_MEMBERS} учасників`);

    const [user] = await query<{ id: number }>('SELECT id FROM users WHERE email = $1', [email.trim().toLowerCase()], client);
    if (!user) throw new GroupError('Користувача з такою поштою не знайдено — він має спершу зареєструватися');

    const added = await query(
      `INSERT INTO group_members (group_id, user_id, member_role) VALUES ($1, $2, 'member')
       ON CONFLICT (user_id) DO NOTHING RETURNING user_id`,
      [groupId, user.id],
      client
    );
    if (added.length === 0) throw new GroupError('Цей користувач уже входить до групи');
  });
}

/** Видаляє учасника; остання адміністративна роль у групі залишається. */
export async function removeGroupMember(groupId: number, userId: number): Promise<void> {
  await inTransaction(async (client) => {
    const [member] = await query<{ member_role: GroupRole }>(
      'SELECT member_role FROM group_members WHERE group_id = $1 AND user_id = $2 FOR UPDATE',
      [groupId, userId],
      client
    );
    if (!member) throw new GroupError('Учасника не знайдено');
    if (member.member_role === 'admin') {
      const [{ n }] = await query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM group_members WHERE group_id = $1 AND member_role = 'admin'`,
        [groupId],
        client
      );
      if (n <= 1) throw new GroupError('Не можна видалити єдиного адміністратора групи');
    }
    await query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId], client);
  });
}

/** Призначає або знімає роль адміністратора групи; остання адміністративна роль лишається. */
export async function setMemberRole(groupId: number, userId: number, memberRole: GroupRole): Promise<void> {
  await inTransaction(async (client) => {
    const [member] = await query<{ member_role: GroupRole }>(
      'SELECT member_role FROM group_members WHERE group_id = $1 AND user_id = $2 FOR UPDATE',
      [groupId, userId],
      client
    );
    if (!member) throw new GroupError('Учасника не знайдено');
    if (member.member_role === memberRole) return;
    if (member.member_role === 'admin') {
      const [{ n }] = await query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM group_members WHERE group_id = $1 AND member_role = 'admin'`,
        [groupId],
        client
      );
      if (n <= 1) throw new GroupError('У групі має лишитися хоча б один адміністратор');
    }
    await query('UPDATE group_members SET member_role = $3 WHERE group_id = $1 AND user_id = $2', [groupId, userId, memberRole], client);
  });
}
