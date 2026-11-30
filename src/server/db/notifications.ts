import type { NotificationRecord, Viewer } from '../../core/types.ts';
import { query } from './pool.ts';
import { scopeColumns, type DataScope } from './scope.ts';
import { formatTimestamp } from './time.ts';

interface NotificationRow {
  id: number;
  document_id: number;
  rada_id: string;
  title: string;
  old_ed_date: string;
  new_ed_date: string;
  comparison_id: number | null;
  summary: string;
  high_count: number;
  total_count: number;
  seen: boolean;
  created_at: Date;
}

export async function createNotification(input: {
  scope: DataScope;
  documentId: number;
  oldEdDate: string;
  newEdDate: string;
  comparisonId: number | null;
  summary: string;
  highCount: number;
  totalCount: number;
}): Promise<void> {
  const [ownerUserId, groupId] = scopeColumns(input.scope);
  await query(
    `INSERT INTO notifications
       (owner_user_id, group_id, document_id, old_ed_date, new_ed_date, comparison_id, summary, high_count, total_count)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [ownerUserId, groupId, input.documentId, input.oldEdDate, input.newEdDate, input.comparisonId, input.summary, input.highCount, input.totalCount]
  );
}

export async function listNotifications(viewer: Viewer): Promise<NotificationRecord[]> {
  const rows = await query<NotificationRow>(
    `SELECT n.*, d.rada_id, d.title
     FROM notifications n JOIN documents d ON d.id = n.document_id
     WHERE n.owner_user_id = $1 OR n.group_id = $2
     ORDER BY n.seen ASC, n.id DESC`,
    [viewer.userId, viewer.groupId]
  );
  return rows.map((n) => ({
    id: n.id,
    documentId: n.document_id,
    radaId: n.rada_id,
    documentTitle: n.title,
    oldEdDate: n.old_ed_date,
    newEdDate: n.new_ed_date,
    comparisonId: n.comparison_id,
    summary: n.summary,
    highCount: n.high_count,
    totalCount: n.total_count,
    seen: n.seen,
    createdAt: formatTimestamp(n.created_at),
  }));
}

export async function markNotificationSeen(id: number, viewer: Viewer): Promise<void> {
  await query('UPDATE notifications SET seen = TRUE WHERE id = $1 AND (owner_user_id = $2 OR group_id = $3)', [
    id,
    viewer.userId,
    viewer.groupId,
  ]);
}
