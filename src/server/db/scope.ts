import type { UserRecord, Viewer } from '../../core/types.ts';

/** Власник даних: окремий користувач або група. */
export type DataScope = { userId: number } | { groupId: number };

export function scopeColumns(scope: DataScope): [number | null, number | null] {
  return 'userId' in scope ? [scope.userId, null] : [null, scope.groupId];
}

export function viewerOf(user: UserRecord): Viewer {
  return { userId: user.id, groupId: user.group?.id ?? null };
}
