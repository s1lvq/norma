import type pg from 'pg';
import type { InternalDocumentRecord, InternalProvisionInput, Viewer } from '../../core/types.ts';
import { inTransaction, query } from './pool.ts';
import { scopeColumns, type DataScope } from './scope.ts';
import { formatTimestamp } from './time.ts';

interface InternalDocumentRow {
  id: number;
  created_by_name: string | null;
  owner_user_id: number | null;
  group_id: number | null;
  title: string;
  version: string;
  owner: string;
  created_at: Date;
}

interface ProvisionRow {
  id: number;
  document_id: number;
  clause_no: string;
  summary: string;
}

interface ProvisionRefRow {
  id: number;
  provision_id: number;
  act_code: string;
  node_path: string;
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = groups.get(k);
    if (bucket) bucket.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** Документи, видимі глядачу: його власні та спільний реєстр його групи. */
export async function listInternalDocuments(viewer: Viewer): Promise<InternalDocumentRecord[]> {
  const docs = await query<InternalDocumentRow>(
    `SELECT d.*, u.name AS created_by_name
     FROM internal_documents d LEFT JOIN users u ON u.id = d.created_by
     WHERE d.owner_user_id = $1 OR d.group_id = $2 ORDER BY d.id`,
    [viewer.userId, viewer.groupId]
  );
  const ids = docs.map((d) => d.id);
  const [provisions, refs] = await Promise.all([
    query<ProvisionRow>('SELECT * FROM provisions WHERE document_id = ANY($1::int[]) ORDER BY id', [ids]),
    query<ProvisionRefRow>(
      `SELECT r.* FROM provision_refs r JOIN provisions p ON p.id = r.provision_id
       WHERE p.document_id = ANY($1::int[]) ORDER BY r.id`,
      [ids]
    ),
  ]);
  const provisionsByDoc = groupBy(provisions, (p) => p.document_id);
  const refsByProvision = groupBy(refs, (r) => r.provision_id);

  return docs.map((doc) => ({
    id: doc.id,
    scope: doc.group_id === null ? 'personal' : 'group',
    createdByName: doc.created_by_name,
    title: doc.title,
    version: doc.version,
    owner: doc.owner,
    createdAt: formatTimestamp(doc.created_at),
    provisions: (provisionsByDoc.get(doc.id) ?? []).map((p) => ({
      id: p.id,
      documentId: p.document_id,
      clauseNo: p.clause_no,
      summary: p.summary,
      refs: (refsByProvision.get(p.id) ?? []).map((r) => ({ id: r.id, actCode: r.act_code, nodePath: r.node_path })),
    })),
  }));
}

/** Кому належить документ або положення; null, якщо такого немає. */
export async function findInternalDocumentScope(documentId: number): Promise<DataScope | null> {
  const [row] = await query<{ owner_user_id: number | null; group_id: number | null }>(
    'SELECT owner_user_id, group_id FROM internal_documents WHERE id = $1',
    [documentId]
  );
  return row ? toScope(row) : null;
}

export async function findProvisionScope(provisionId: number): Promise<DataScope | null> {
  const [row] = await query<{ owner_user_id: number | null; group_id: number | null }>(
    `SELECT d.owner_user_id, d.group_id FROM provisions p JOIN internal_documents d ON d.id = p.document_id WHERE p.id = $1`,
    [provisionId]
  );
  return row ? toScope(row) : null;
}

function toScope(row: { owner_user_id: number | null; group_id: number | null }): DataScope {
  return row.group_id !== null ? { groupId: row.group_id } : { userId: row.owner_user_id! };
}

async function getInternalDocument(documentId: number, viewer: Viewer): Promise<InternalDocumentRecord> {
  return (await listInternalDocuments(viewer)).find((d) => d.id === documentId)!;
}

async function insertProvision(client: pg.PoolClient, documentId: number, provision: InternalProvisionInput): Promise<void> {
  const [row] = await query<{ id: number }>(
    'INSERT INTO provisions (document_id, clause_no, summary) VALUES ($1, $2, $3) RETURNING id',
    [documentId, provision.clauseNo, provision.summary],
    client
  );
  if (provision.refs.length === 0) return;
  await query(
    `INSERT INTO provision_refs (provision_id, act_code, node_path)
     SELECT $1, * FROM unnest($2::text[], $3::text[])`,
    [row.id, provision.refs.map((r) => r.actCode), provision.refs.map((r) => r.nodePath)],
    client
  );
}

async function upsertInternalDocumentRow(
  client: pg.PoolClient,
  input: { scope: DataScope; authorId: number; documentId?: number; title: string; version: string; owner: string }
): Promise<number> {
  const [ownerUserId, groupId] = scopeColumns(input.scope);
  if (input.documentId) {
    const [updated] = await query<{ id: number }>(
      `UPDATE internal_documents SET title = $2, version = $3, owner = $4
       WHERE id = $1 AND owner_user_id IS NOT DISTINCT FROM $5 AND group_id IS NOT DISTINCT FROM $6 RETURNING id`,
      [input.documentId, input.title, input.version, input.owner, ownerUserId, groupId],
      client
    );
    if (!updated) throw new Error('Внутрішній документ не знайдено');
    return updated.id;
  }
  const [existing] = await query<{ id: number }>(
    `SELECT id FROM internal_documents
     WHERE title = $1 AND owner_user_id IS NOT DISTINCT FROM $2 AND group_id IS NOT DISTINCT FROM $3`,
    [input.title, ownerUserId, groupId],
    client
  );
  if (existing) {
    await query('UPDATE internal_documents SET version = $2, owner = $3 WHERE id = $1', [existing.id, input.version, input.owner], client);
    return existing.id;
  }
  const [created] = await query<{ id: number }>(
    'INSERT INTO internal_documents (title, version, owner, owner_user_id, group_id, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
    [input.title, input.version, input.owner, ownerUserId, groupId, input.authorId],
    client
  );
  return created.id;
}

export async function addInternalDocumentWithProvisions(input: {
  scope: DataScope;
  viewer: Viewer;
  documentId?: number;
  title: string;
  version: string;
  owner: string;
  replaceProvisions?: boolean;
  provisions: InternalProvisionInput[];
}): Promise<InternalDocumentRecord> {
  const documentId = await inTransaction(async (client) => {
    const id = await upsertInternalDocumentRow(client, { ...input, authorId: input.viewer.userId });
    if (input.replaceProvisions) {
      await query('DELETE FROM provisions WHERE document_id = $1', [id], client);
    }
    for (const provision of input.provisions) {
      await insertProvision(client, id, provision);
    }
    return id;
  });
  return getInternalDocument(documentId, input.viewer);
}

export async function addProvisionToDocument(
  documentId: number,
  provision: InternalProvisionInput,
  viewer: Viewer
): Promise<InternalDocumentRecord> {
  await inTransaction((client) => insertProvision(client, documentId, provision));
  return getInternalDocument(documentId, viewer);
}

export async function deleteProvision(provisionId: number): Promise<void> {
  await query('DELETE FROM provisions WHERE id = $1', [provisionId]);
}

export async function deleteInternalDocument(documentId: number): Promise<void> {
  await query('DELETE FROM internal_documents WHERE id = $1', [documentId]);
}
