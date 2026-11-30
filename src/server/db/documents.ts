import type { DocumentRecord, EditionRecord, Viewer } from '../../core/types.ts';
import { query } from './pool.ts';
import { scopeColumns, type DataScope } from './scope.ts';
import { formatTimestamp, sha256Text } from './time.ts';

const DEFAULT_KIND = 'Закон України';

interface DocumentRow {
  id: number;
  rada_id: string;
  title: string;
  kind: string;
  subscribed: boolean;
  personal_subscribed: boolean;
  group_subscribed: boolean;
  group_subscribed_by: string | null;
  last_modified: string | null;
  created_at: Date;
  edition_count: number;
}

interface EditionRow {
  id: number;
  document_id: number;
  ed_date: string;
  source_type: EditionRecord['sourceType'];
  raw_text: string;
  content_hash: string;
  created_at: Date;
}

// $1 / $2 — користувач і група, для яких обчислюється ознака «підписаний».
const DOCUMENT_SELECT = `
  SELECT d.*,
         (SELECT COUNT(*)::int FROM editions e WHERE e.document_id = d.id) AS edition_count,
         EXISTS (SELECT 1 FROM document_subscriptions s
                 WHERE s.document_id = d.id AND (s.owner_user_id = $1 OR s.group_id = $2)) AS subscribed,
         EXISTS (SELECT 1 FROM document_subscriptions s
                 WHERE s.document_id = d.id AND s.owner_user_id = $1) AS personal_subscribed,
         EXISTS (SELECT 1 FROM document_subscriptions s
                 WHERE s.document_id = d.id AND s.group_id = $2) AS group_subscribed,
         (SELECT u.name FROM document_subscriptions s JOIN users u ON u.id = s.created_by
          WHERE s.document_id = d.id AND s.group_id = $2 LIMIT 1) AS group_subscribed_by
  FROM documents d`;

function viewerParams(viewer?: Viewer): [number | null, number | null] {
  return [viewer?.userId ?? null, viewer?.groupId ?? null];
}

function toDocumentRecord(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    radaId: row.rada_id,
    title: row.title,
    kind: row.kind,
    subscribed: row.subscribed,
    personalSubscribed: row.personal_subscribed,
    lastModified: row.last_modified,
    createdAt: formatTimestamp(row.created_at),
    editionCount: row.edition_count,
    groupSubscription: row.group_subscribed ? { byName: row.group_subscribed_by } : null,
  };
}

function toEditionRecord(row: EditionRow): EditionRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    edDate: row.ed_date,
    sourceType: row.source_type,
    rawText: row.raw_text,
    contentHash: row.content_hash,
    createdAt: formatTimestamp(row.created_at),
  };
}

// ---------- Документи ----------

export async function listDocuments(viewer?: Viewer): Promise<DocumentRecord[]> {
  return (await query<DocumentRow>(`${DOCUMENT_SELECT} ORDER BY d.id`, viewerParams(viewer))).map(toDocumentRecord);
}

export async function getDocumentByRadaId(radaId: string, viewer?: Viewer): Promise<DocumentRecord | null> {
  const [row] = await query<DocumentRow>(`${DOCUMENT_SELECT} WHERE d.rada_id = $3`, [...viewerParams(viewer), radaId]);
  return row ? toDocumentRecord(row) : null;
}

export async function getDocumentById(id: number, viewer?: Viewer): Promise<DocumentRecord | null> {
  const [row] = await query<DocumentRow>(`${DOCUMENT_SELECT} WHERE d.id = $3`, [...viewerParams(viewer), id]);
  return row ? toDocumentRecord(row) : null;
}

export async function upsertDocument(input: {
  radaId: string;
  title: string;
  kind?: string;
  lastModified?: string | null;
}): Promise<DocumentRecord> {
  const [row] = await query<{ id: number }>(
    `INSERT INTO documents (rada_id, title, kind, last_modified)
     VALUES ($1, $2, COALESCE($3, $5), $4)
     ON CONFLICT (rada_id) DO UPDATE SET
       title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE documents.title END,
       kind = COALESCE($3, documents.kind),
       last_modified = COALESCE($4, documents.last_modified)
     RETURNING id`,
    [input.radaId, input.title ?? '', input.kind || null, input.lastModified ?? null, DEFAULT_KIND]
  );
  return (await getDocumentById(row.id))!;
}

// ---------- Підписки (моніторинг) ----------

/** `actorId` — хто змінює підписку; зберігається як автор для прозорості в команді. */
export async function setDocumentSubscription(documentId: number, scope: DataScope, subscribed: boolean, actorId: number): Promise<void> {
  const [ownerUserId, groupId] = scopeColumns(scope);
  if (subscribed) {
    await query(
      `INSERT INTO document_subscriptions (document_id, owner_user_id, group_id, created_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [documentId, ownerUserId, groupId, actorId]
    );
    return;
  }
  await query(
    `DELETE FROM document_subscriptions
     WHERE document_id = $1 AND owner_user_id IS NOT DISTINCT FROM $2 AND group_id IS NOT DISTINCT FROM $3`,
    [documentId, ownerUserId, groupId]
  );
}

export async function listSubscribers(documentId: number): Promise<DataScope[]> {
  const rows = await query<{ owner_user_id: number | null; group_id: number | null }>(
    'SELECT owner_user_id, group_id FROM document_subscriptions WHERE document_id = $1',
    [documentId]
  );
  return rows.map((r) => (r.group_id !== null ? { groupId: r.group_id } : { userId: r.owner_user_id! }));
}

/** Акти, на які є хоча б одна підписка: саме їх опитує планувальник. */
export async function listMonitoredDocuments(): Promise<DocumentRecord[]> {
  const rows = await query<DocumentRow>(
    `SELECT d.*, (SELECT COUNT(*)::int FROM editions e WHERE e.document_id = d.id) AS edition_count, TRUE AS subscribed, FALSE AS personal_subscribed, FALSE AS group_subscribed, NULL AS group_subscribed_by
     FROM documents d WHERE EXISTS (SELECT 1 FROM document_subscriptions s WHERE s.document_id = d.id) ORDER BY d.id`
  );
  return rows.map(toDocumentRecord);
}

export async function deleteDocument(documentId: number): Promise<boolean> {
  const rows = await query('DELETE FROM documents WHERE id = $1 RETURNING id', [documentId]);
  return rows.length > 0;
}

// ---------- Редакції ----------

export async function listEditions(documentId: number): Promise<EditionRecord[]> {
  const rows = await query<EditionRow>('SELECT * FROM editions WHERE document_id = $1 ORDER BY ed_date, id', [documentId]);
  return rows.map(toEditionRecord);
}

export async function getEditionById(id: number): Promise<EditionRecord | null> {
  const [row] = await query<EditionRow>('SELECT * FROM editions WHERE id = $1', [id]);
  return row ? toEditionRecord(row) : null;
}

/** Inserts the edition, or refreshes its text when the same (document, date) arrives with different content. */
export async function upsertEdition(input: {
  documentId: number;
  edDate: string;
  sourceType: EditionRecord['sourceType'];
  rawText: string;
}): Promise<{ edition: EditionRecord; isNew: boolean }> {
  const contentHash = sha256Text(input.rawText);
  const [inserted] = await query<EditionRow>(
    `INSERT INTO editions (document_id, ed_date, source_type, raw_text, content_hash)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (document_id, ed_date) DO NOTHING
     RETURNING *`,
    [input.documentId, input.edDate, input.sourceType, input.rawText, contentHash]
  );
  if (inserted) return { edition: toEditionRecord(inserted), isNew: true };

  const [updated] = await query<EditionRow>(
    `UPDATE editions SET raw_text = $3, content_hash = $4, source_type = $5
     WHERE document_id = $1 AND ed_date = $2 AND content_hash <> $4
     RETURNING *`,
    [input.documentId, input.edDate, input.rawText, contentHash, input.sourceType]
  );
  if (updated) return { edition: toEditionRecord(updated), isNew: false };

  const [existing] = await query<EditionRow>('SELECT * FROM editions WHERE document_id = $1 AND ed_date = $2', [
    input.documentId,
    input.edDate,
  ]);
  return { edition: toEditionRecord(existing), isNew: false };
}
