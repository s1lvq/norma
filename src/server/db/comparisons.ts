import type pg from 'pg';
import { CLASSIFIER_VERSION, classifyChanges } from '../../core/classifier.ts';
import { buildComplianceDigest } from '../../core/digest.ts';
import { matchActTrees, type MatchingResult } from '../../core/matcher.ts';
import { validateMethodParams } from '../../core/methodParams.ts';
import { parseActToTree } from '../../core/parser.ts';
import type {
  ActTree,
  ChangeRecord,
  ComparisonStats,
  ComparisonSummaryRecord,
  DictionaryConfig,
  DigestResult,
  DocumentRecord,
  EditionRecord,
  InternalDocumentRecord,
  MatchPair,
  MethodParams,
  NodeType,
  SignificanceLevel,
  StructType,
} from '../../core/types.ts';
import { getDocumentById, getEditionById } from './documents.ts';
import { inTransaction, query } from './pool.ts';
import { getMethodConfig } from './settings.ts';
import { formatTimestamp } from './time.ts';

export interface FullComparisonPayload {
  summary: ComparisonSummaryRecord;
  oldTree: ActTree;
  newTree: ActTree;
  pairs: MatchPair[];
  changes: ChangeRecord[];
  digest: DigestResult;
}

/** Результат роботи алгоритмів зіставлення й класифікації для однієї пари редакцій. */
interface ComputedComparison {
  oldTree: ActTree;
  newTree: ActTree;
  matching: MatchingResult;
  changes: ChangeRecord[];
  stats: ComparisonStats;
}

// ---------- Рядки БД ----------

interface ComparisonRow {
  id: number;
  document_id: number;
  old_edition_id: number;
  new_edition_id: number;
  wt: number;
  wl: number;
  wp: number;
  theta: number;
  theta_m: number;
  delta: number;
  dict_version: string;
  algo_version: number;
  created_at: Date;
  nodes_old: number;
  nodes_new: number;
  pass1_anchored: number;
  pass2_matched: number;
  pass3_moved: number;
  alpha_anchor_share: number;
  total_changes: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  structural_count: number;
  review_reduction_e: number;
  analysis_time_ms: number;
}

interface NodeMatchRow {
  old_node_id: string;
  new_node_id: string;
  similarity: number;
  pass_no: 1 | 2 | 3;
}

interface ChangeRow {
  id: number;
  seq: number;
  old_node_id: string | null;
  new_node_id: string | null;
  old_path: string;
  new_path: string;
  context_path: string | null;
  old_label: string | null;
  new_label: string | null;
  node_type: NodeType;
  struct_type: StructType;
  content_types: string[];
  significance: number;
  level: SignificanceLevel;
  headline: string | null;
  legal_effect: string | null;
  affected_actors: string[];
  explanation: string;
  triggered_rules: string[];
  old_full_text: string;
  new_full_text: string;
  old_service_notes: string[];
  new_service_notes: string[];
  pass_no: 1 | 2 | 3 | null;
  similarity: number | null;
}

interface FragmentRow {
  change_id: number;
  old_text: string;
  new_text: string;
  old_context: string;
  new_context: string;
}

const COMPARISON_COLUMNS = `
  c.*, s.nodes_old, s.nodes_new, s.pass1_anchored, s.pass2_matched, s.pass3_moved,
  s.alpha_anchor_share, s.total_changes, s.high_count, s.medium_count, s.low_count,
  s.structural_count, s.review_reduction_e, s.analysis_time_ms`;
const COMPARISON_FROM = `FROM comparisons c JOIN comparison_stats s ON s.comparison_id = c.id`;
const COMPARISON_SELECT = `SELECT ${COMPARISON_COLUMNS} ${COMPARISON_FROM}`;

// ---------- Відображення рядок ↔ доменна модель ----------

function paramsOf(row: ComparisonRow): MethodParams {
  return {
    wt: row.wt,
    wl: row.wl,
    wp: row.wp,
    theta: row.theta,
    theta_m: row.theta_m,
    delta: row.delta,
    dict_version: row.dict_version,
  };
}

function statsOf(row: ComparisonRow): ComparisonStats {
  return {
    totalNodesOld: row.nodes_old,
    totalNodesNew: row.nodes_new,
    pass1Anchored: row.pass1_anchored,
    pass2Matched: row.pass2_matched,
    pass3Moved: row.pass3_moved,
    alphaAnchorShare: row.alpha_anchor_share,
    totalChanges: row.total_changes,
    highCount: row.high_count,
    mediumCount: row.medium_count,
    lowCount: row.low_count,
    structuralCount: row.structural_count,
    reviewReductionE: row.review_reduction_e,
    analysisTimeMs: row.analysis_time_ms,
  };
}

function changeOf(row: ChangeRow, fragments: FragmentRow[]): ChangeRecord {
  return {
    id: row.seq,
    oldNodeId: row.old_node_id,
    newNodeId: row.new_node_id,
    oldPath: row.old_path,
    newPath: row.new_path,
    contextPath: row.context_path ?? undefined,
    oldLabel: row.old_label,
    newLabel: row.new_label,
    nodeType: row.node_type,
    structType: row.struct_type,
    contentTypes: row.content_types,
    significance: row.significance,
    level: row.level,
    headline: row.headline ?? undefined,
    legalEffect: row.legal_effect ?? undefined,
    affectedActors: row.affected_actors,
    explanation: row.explanation,
    triggeredRuleDetails: row.triggered_rules,
    fragments: fragments.map((f) => ({
      oldText: f.old_text,
      newText: f.new_text,
      oldContext: f.old_context,
      newContext: f.new_context,
    })),
    oldFullText: row.old_full_text,
    newFullText: row.new_full_text,
    oldServiceNotes: row.old_service_notes,
    newServiceNotes: row.new_service_notes,
    passNo: row.pass_no,
    similarity: row.similarity,
  };
}

function matchingFromPairs(pairs: MatchPair[], stats: ComparisonStats): MatchingResult {
  const oldToNew: Record<string, string> = {};
  const newToOld: Record<string, string> = {};
  for (const pair of pairs) {
    oldToNew[pair.oldNodeId] = pair.newNodeId;
    newToOld[pair.newNodeId] = pair.oldNodeId;
  }
  return {
    pairs,
    oldToNew,
    newToOld,
    unmatchedOldRoots: [],
    unmatchedNewRoots: [],
    pass1Count: stats.pass1Anchored,
    pass2Count: stats.pass2Matched,
    pass3Count: stats.pass3Moved,
    alphaAnchorShare: stats.alphaAnchorShare,
  };
}

// ---------- Обчислення ----------

function parseTrees(oldEd: EditionRecord, newEd: EditionRecord): { oldTree: ActTree; newTree: ActTree } {
  return {
    oldTree: parseActToTree(oldEd.rawText, `old_${oldEd.id}`),
    newTree: parseActToTree(newEd.rawText, `new_${newEd.id}`),
  };
}

function computeComparison(
  oldEd: EditionRecord,
  newEd: EditionRecord,
  params: MethodParams,
  dictionaries: DictionaryConfig
): ComputedComparison {
  const { oldTree, newTree } = parseTrees(oldEd, newEd);
  const startedAt = performance.now();
  const matching = matchActTrees(oldTree, newTree, params);
  const { changes, stats } = classifyChanges(oldTree, newTree, matching, params, dictionaries, startedAt);
  return { oldTree, newTree, matching, changes, stats };
}

/** Дайджест будується за внутрішніми документами організації, тому гостям він не віддається. */
export interface PayloadOptions {
  /** Внутрішні документи глядача; без них дайджест порожній. */
  internalDocs?: InternalDocumentRecord[];
}

async function assemblePayload(input: PayloadOptions & {
  comparisonId: number;
  createdAt: Date;
  doc: DocumentRecord;
  oldEd: EditionRecord;
  newEd: EditionRecord;
  params: MethodParams;
  stats: ComparisonStats;
  oldTree: ActTree;
  newTree: ActTree;
  matching: MatchingResult;
  changes: ChangeRecord[];
}): Promise<FullComparisonPayload> {
  const { doc, oldEd, newEd, matching, changes } = input;
  const digest = buildComplianceDigest(doc.radaId, input.oldTree, input.newTree, matching, changes, input.internalDocs ?? []);
  return {
    summary: {
      id: input.comparisonId,
      documentId: doc.id,
      radaId: doc.radaId,
      documentTitle: doc.title,
      oldEditionId: oldEd.id,
      newEditionId: newEd.id,
      oldEdDate: oldEd.edDate,
      newEdDate: newEd.edDate,
      params: input.params,
      stats: input.stats,
      createdAt: formatTimestamp(input.createdAt),
    },
    oldTree: input.oldTree,
    newTree: input.newTree,
    pairs: matching.pairs,
    changes,
    digest,
  };
}

// ---------- Запис результатів ----------

async function insertStats(client: pg.PoolClient, comparisonId: number, s: ComparisonStats): Promise<void> {
  await query(
    `INSERT INTO comparison_stats
       (comparison_id, nodes_old, nodes_new, pass1_anchored, pass2_matched, pass3_moved, alpha_anchor_share,
        total_changes, high_count, medium_count, low_count, structural_count, review_reduction_e, analysis_time_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (comparison_id) DO UPDATE SET
       nodes_old = EXCLUDED.nodes_old, nodes_new = EXCLUDED.nodes_new, pass1_anchored = EXCLUDED.pass1_anchored,
       pass2_matched = EXCLUDED.pass2_matched, pass3_moved = EXCLUDED.pass3_moved,
       alpha_anchor_share = EXCLUDED.alpha_anchor_share, total_changes = EXCLUDED.total_changes,
       high_count = EXCLUDED.high_count, medium_count = EXCLUDED.medium_count, low_count = EXCLUDED.low_count,
       structural_count = EXCLUDED.structural_count, review_reduction_e = EXCLUDED.review_reduction_e,
       analysis_time_ms = EXCLUDED.analysis_time_ms`,
    [
      comparisonId, s.totalNodesOld, s.totalNodesNew, s.pass1Anchored, s.pass2Matched, s.pass3Moved,
      s.alphaAnchorShare, s.totalChanges, s.highCount, s.mediumCount, s.lowCount, s.structuralCount,
      s.reviewReductionE, s.analysisTimeMs,
    ],
    client
  );
}

async function insertMatches(client: pg.PoolClient, comparisonId: number, pairs: MatchPair[]): Promise<void> {
  if (pairs.length === 0) return;
  await query(
    `INSERT INTO node_matches (comparison_id, ord, old_node_id, new_node_id, similarity, pass_no)
     SELECT $1, ord - 1, old_id, new_id, sim, pass
     FROM unnest($2::text[], $3::text[], $4::float8[], $5::int2[]) WITH ORDINALITY AS t(old_id, new_id, sim, pass, ord)`,
    [
      comparisonId,
      pairs.map((p) => p.oldNodeId),
      pairs.map((p) => p.newNodeId),
      pairs.map((p) => p.similarity),
      pairs.map((p) => p.passNo),
    ],
    client
  );
}

async function insertChange(client: pg.PoolClient, comparisonId: number, c: ChangeRecord): Promise<void> {
  const [row] = await query<{ id: number }>(
    `INSERT INTO changes
       (comparison_id, seq, old_node_id, new_node_id, old_path, new_path, context_path, old_label, new_label,
        node_type, struct_type, content_types, significance, level, headline, legal_effect, affected_actors,
        explanation, triggered_rules, old_full_text, new_full_text, old_service_notes, new_service_notes,
        pass_no, similarity)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)
     RETURNING id`,
    [
      comparisonId, c.id, c.oldNodeId, c.newNodeId, c.oldPath, c.newPath, c.contextPath ?? null, c.oldLabel, c.newLabel,
      c.nodeType, c.structType, c.contentTypes, c.significance, c.level, c.headline ?? null, c.legalEffect ?? null,
      c.affectedActors ?? [], c.explanation, c.triggeredRuleDetails, c.oldFullText, c.newFullText,
      c.oldServiceNotes, c.newServiceNotes, c.passNo, c.similarity,
    ],
    client
  );
  if (c.fragments.length === 0) return;
  await query(
    `INSERT INTO change_fragments (change_id, ord, old_text, new_text, old_context, new_context)
     SELECT $1, ord - 1, o, n, oc, nc
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS t(o, n, oc, nc, ord)`,
    [
      row.id,
      c.fragments.map((f) => f.oldText),
      c.fragments.map((f) => f.newText),
      c.fragments.map((f) => f.oldContext),
      c.fragments.map((f) => f.newContext),
    ],
    client
  );
}

/** Замінює зіставлення, зміни та статистику порівняння (дочірні рядки видаляються каскадом). */
async function replaceResults(client: pg.PoolClient, comparisonId: number, result: ComputedComparison): Promise<void> {
  await query('DELETE FROM node_matches WHERE comparison_id = $1', [comparisonId], client);
  await query('DELETE FROM changes WHERE comparison_id = $1', [comparisonId], client);
  await insertStats(client, comparisonId, result.stats);
  await insertMatches(client, comparisonId, result.matching.pairs);
  for (const change of result.changes) {
    await insertChange(client, comparisonId, change);
  }
  await query('UPDATE comparisons SET algo_version = $2 WHERE id = $1', [comparisonId, CLASSIFIER_VERSION], client);
}

// ---------- Читання ----------

async function loadComparisonRow(comparisonId: number): Promise<ComparisonRow | null> {
  const [row] = await query<ComparisonRow>(`${COMPARISON_SELECT} WHERE c.id = $1`, [comparisonId]);
  return row ?? null;
}

async function loadPairs(comparisonId: number): Promise<MatchPair[]> {
  const rows = await query<NodeMatchRow>(
    'SELECT old_node_id, new_node_id, similarity, pass_no FROM node_matches WHERE comparison_id = $1 ORDER BY ord',
    [comparisonId]
  );
  return rows.map((r) => ({ oldNodeId: r.old_node_id, newNodeId: r.new_node_id, similarity: r.similarity, passNo: r.pass_no }));
}

async function loadChanges(comparisonId: number): Promise<ChangeRecord[]> {
  const [changeRows, fragmentRows] = await Promise.all([
    query<ChangeRow>('SELECT * FROM changes WHERE comparison_id = $1 ORDER BY seq', [comparisonId]),
    query<FragmentRow>(
      `SELECT f.* FROM change_fragments f JOIN changes c ON c.id = f.change_id
       WHERE c.comparison_id = $1 ORDER BY f.change_id, f.ord`,
      [comparisonId]
    ),
  ]);
  const fragmentsByChange = new Map<number, FragmentRow[]>();
  for (const f of fragmentRows) {
    const bucket = fragmentsByChange.get(f.change_id);
    if (bucket) bucket.push(f);
    else fragmentsByChange.set(f.change_id, [f]);
  }
  return changeRows.map((row) => changeOf(row, fragmentsByChange.get(row.id) ?? []));
}

async function buildStoredPayload(row: ComparisonRow, options: PayloadOptions = {}): Promise<FullComparisonPayload | null> {
  const [doc, oldEd, newEd] = await Promise.all([
    getDocumentById(row.document_id),
    getEditionById(row.old_edition_id),
    getEditionById(row.new_edition_id),
  ]);
  if (!doc || !oldEd || !newEd) return null;

  const [pairs, changes] = await Promise.all([loadPairs(row.id), loadChanges(row.id)]);
  const stats = statsOf(row);
  return assemblePayload({
    ...options,
    comparisonId: row.id,
    createdAt: row.created_at,
    doc,
    oldEd,
    newEd,
    params: paramsOf(row),
    stats,
    ...parseTrees(oldEd, newEd),
    matching: matchingFromPairs(pairs, stats),
    changes,
  });
}

// ---------- Актуалізація кешу ----------

/** Re-runs matching and classification for a comparison saved by an older classifier. */
async function refreshIfStale(row: ComparisonRow): Promise<ComparisonRow> {
  if (row.algo_version === CLASSIFIER_VERSION) return row;
  const [oldEd, newEd] = await Promise.all([getEditionById(row.old_edition_id), getEditionById(row.new_edition_id)]);
  if (!oldEd || !newEd) return row;
  const { dictionaries } = await getMethodConfig();
  const result = computeComparison(oldEd, newEd, paramsOf(row), dictionaries);
  await inTransaction((client) => replaceResults(client, row.id, result));
  return (await loadComparisonRow(row.id)) ?? row;
}

/** Brings every saved comparison up to the current classifier (run in the background on start). */
export async function refreshStaleComparisons(): Promise<number> {
  const rows = await query<ComparisonRow>(`${COMPARISON_SELECT} WHERE c.algo_version <> $1 ORDER BY c.id`, [CLASSIFIER_VERSION]);
  for (const row of rows) await refreshIfStale(row);
  return rows.length;
}

// ---------- Публічне API ----------

async function findCachedComparison(oldEditionId: number, newEditionId: number, p: MethodParams): Promise<ComparisonRow | null> {
  const [row] = await query<ComparisonRow>(
    `${COMPARISON_SELECT}
     WHERE c.old_edition_id = $1 AND c.new_edition_id = $2
       AND c.wt = $3 AND c.wl = $4 AND c.wp = $5 AND c.theta = $6 AND c.theta_m = $7 AND c.delta = $8
       AND c.dict_version = $9`,
    [oldEditionId, newEditionId, p.wt, p.wl, p.wp, p.theta, p.theta_m, p.delta, p.dict_version]
  );
  return row ?? null;
}

export async function runAndSaveComparison(
  oldEditionId: number,
  newEditionId: number,
  customParams?: Partial<MethodParams>,
  options: PayloadOptions = {}
): Promise<FullComparisonPayload> {
  const { params: baseParams, dictionaries } = await getMethodConfig();
  const params: MethodParams = { ...baseParams, ...customParams };
  validateMethodParams(params);

  const [oldEd, newEd] = await Promise.all([getEditionById(oldEditionId), getEditionById(newEditionId)]);
  if (!oldEd || !newEd) throw new Error('Одну з вибраних редакцій не знайдено');
  const doc = await getDocumentById(oldEd.documentId);
  if (!doc) throw new Error('Документ для редакції не знайдено');

  const cached = await findCachedComparison(oldEditionId, newEditionId, params);
  if (cached) {
    const payload = await buildStoredPayload(await refreshIfStale(cached), options);
    if (payload) return payload;
  }

  const result = computeComparison(oldEd, newEd, params, dictionaries);
  const created = await inTransaction(async (client) => {
    const [row] = await query<{ id: number; created_at: Date }>(
      `INSERT INTO comparisons
         (document_id, old_edition_id, new_edition_id, wt, wl, wp, theta, theta_m, delta, dict_version, status, algo_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'completed', $11)
       ON CONFLICT ON CONSTRAINT comparisons_run_uq DO NOTHING
       RETURNING id, created_at`,
      [doc.id, oldEditionId, newEditionId, params.wt, params.wl, params.wp, params.theta, params.theta_m, params.delta, params.dict_version, CLASSIFIER_VERSION],
      client
    );
    if (!row) return null; // паралельний запит уже зберіг цей запуск
    await replaceResults(client, row.id, result);
    return row;
  });

  if (!created) {
    const winner = await findCachedComparison(oldEditionId, newEditionId, params);
    const payload = winner ? await buildStoredPayload(winner, options) : null;
    if (payload) return payload;
    throw new Error('Не вдалося зберегти результат порівняння');
  }
  return assemblePayload({
    ...options,
    comparisonId: created.id,
    createdAt: created.created_at,
    doc,
    oldEd,
    newEd,
    params,
    ...result,
  });
}

export async function getComparisonById(comparisonId: number, options: PayloadOptions = {}): Promise<FullComparisonPayload | null> {
  const row = await loadComparisonRow(comparisonId);
  if (!row) return null;
  return buildStoredPayload(await refreshIfStale(row), options);
}

export async function listComparisons(): Promise<ComparisonSummaryRecord[]> {
  const rows = await query<ComparisonRow & { rada_id: string; title: string; old_ed_date: string; new_ed_date: string }>(
    `SELECT ${COMPARISON_COLUMNS}, d.rada_id, d.title, oe.ed_date AS old_ed_date, ne.ed_date AS new_ed_date
     ${COMPARISON_FROM}
     JOIN documents d ON d.id = c.document_id
     JOIN editions oe ON oe.id = c.old_edition_id
     JOIN editions ne ON ne.id = c.new_edition_id
     ORDER BY c.id DESC`
  );
  return rows.map((r) => ({
    id: r.id,
    documentId: r.document_id,
    radaId: r.rada_id,
    documentTitle: r.title,
    oldEditionId: r.old_edition_id,
    newEditionId: r.new_edition_id,
    oldEdDate: r.old_ed_date,
    newEdDate: r.new_ed_date,
    params: paramsOf(r),
    stats: statsOf(r),
    createdAt: formatTimestamp(r.created_at),
  }));
}
