import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { DEFAULT_DICTIONARIES, DEFAULT_METHOD_PARAMS } from '../src/core/morphology.ts';

const PORT = 54329;
const OLD_ACT = `ЗАКОН УКРАЇНИ
Про перевірку

Стаття 1. Строки
1. Суб’єкт зобов’язаний подати звіт протягом 10 робочих днів.
2. Звіт подається у письмовій формі.

Стаття 2. Відповідальність
1. За порушення настає відповідальність.`;
const NEW_ACT = OLD_ACT.replace('10 робочих днів', '5 робочих днів').replace('зобов’язаний', 'має право');

let db: PGlite;
let server: PGLiteSocketServer;
let repo: typeof import('../src/server/db/index.ts');

describe('PostgreSQL data layer', () => {
  before(async () => {
    db = await PGlite.create();
    server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1' });
    await server.start();
    process.env.DB_POOL_MAX = '1'; // PGlite обслуговує одне з'єднання; заодно перевіряємо, що в транзакціях не береться друге
    process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`;

    // «Стара» БД: базова схема з даними у JSON/TEXT-форматі.
    await db.exec(await readFile('db/migrations/001_baseline.sql', 'utf8'));
    await db.exec(`
      CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      INSERT INTO schema_migrations (version, name) VALUES ('001', '001_baseline.sql');
      INSERT INTO settings VALUES ('method_params', '${JSON.stringify(DEFAULT_METHOD_PARAMS)}');
      INSERT INTO settings VALUES ('dictionaries', '${JSON.stringify(DEFAULT_DICTIONARIES).replace(/'/g, "''")}');
      INSERT INTO documents (rada_id, title, kind, created_at) VALUES ('999-test', 'Тест', 'Закон України', '2026-01-02 03:04:05');
      INSERT INTO editions (document_id, ed_date, source_type, raw_text, content_hash, created_at)
        VALUES (1, '2026-01-01', 'seed', 'x', '${'a'.repeat(64)}', '2026-01-02 03:04:05');
      UPDATE documents SET subscribed = TRUE;
      INSERT INTO users (name, email, role, password_hash, created_at, plan, trial_ends_at)
        VALUES ('Олена', 'olena@example.com', 'Юрист', 'x:y', '2026-01-02 03:04:05', 'team', NOW() + INTERVAL '3 days');
      INSERT INTO internal_documents (title, version, owner, created_at) VALUES ('Політика', '1', 'DPO', '2026-01-02 03:04:05');
      INSERT INTO notifications (document_id, old_ed_date, new_ed_date, summary, high_count, total_count, created_at)
        VALUES (1, '2025-01-01', '2026-01-01', 'Нова редакція', 1, 2, '2026-01-02 03:04:05');`);

    repo = await import('../src/server/db/index.ts');
    await repo.initDb();
  });

  after(async () => {
    await repo.closeDb();
    await server.stop();
    await db.close();
  });

  it('upgrades legacy data: dates become typed, JSON settings become tables', async () => {
    const [doc] = await repo.listDocuments();
    assert.equal(doc.createdAt, '2026-01-02 03:04:05');
    const [ed] = await repo.listEditions(doc.id);
    assert.equal(ed.edDate, '2026-01-01');

    const config = await repo.getMethodConfig();
    assert.deepEqual(config.params, DEFAULT_METHOD_PARAMS);
    assert.deepEqual(config.dictionaries, DEFAULT_DICTIONARIES);
  });

  it('moves legacy ownership: team plan becomes a group, orphan data goes to the first user', async () => {
    const q = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows;
    assert.deepEqual(await q(`SELECT g.name, gm.member_role, u.plan FROM groups g
                               JOIN group_members gm ON gm.group_id = g.id JOIN users u ON u.id = gm.user_id`),
      [{ name: 'Команда Олена', member_role: 'admin', plan: 'free' }]);
    assert.deepEqual(await q('SELECT owner_user_id, group_id FROM internal_documents'), [{ owner_user_id: 1, group_id: null }]);
    assert.deepEqual(await q('SELECT owner_user_id FROM document_subscriptions'), [{ owner_user_id: 1 }]);
    assert.deepEqual(await q('SELECT owner_user_id FROM notifications'), [{ owner_user_id: 1 }]);
    const [user] = await q(`SELECT 1 FROM users WHERE email = 'olena@example.com'`);
    assert.ok(user);
  });

  it('is idempotent: a second run applies nothing', async () => {
    const { runMigrations } = await import('../src/server/db/migrate.ts');
    assert.deepEqual(await runMigrations(), []);
  });

  it('enforces integrity constraints in the database', async () => {
    await assert.rejects(db.query(`INSERT INTO editions (document_id, ed_date, source_type, raw_text, content_hash)
                                   VALUES (1, '2026-02-01', 'bogus', 't', '${'b'.repeat(64)}')`));
    await assert.rejects(db.query('UPDATE method_params SET wt = 1.5'));
  });

  it('round-trips method config', async () => {
    const dictionaries = { ...DEFAULT_DICTIONARIES, units: ['день', 'рік'] };
    await repo.saveMethodConfig({ ...DEFAULT_METHOD_PARAMS, theta: 0.55 }, dictionaries);
    const config = await repo.getMethodConfig();
    assert.equal(config.params.theta, 0.55);
    assert.deepEqual(config.dictionaries.units, ['день', 'рік']);
    await repo.saveMethodConfig(DEFAULT_METHOD_PARAMS, DEFAULT_DICTIONARIES);
  });

  it('stores a comparison as relational rows and restores it identically', async () => {
    const doc = await repo.upsertDocument({ radaId: '1-test', title: 'Про перевірку' });
    const { edition: oldEd } = await repo.upsertEdition({ documentId: doc.id, edDate: '2025-01-01', sourceType: 'text_paste', rawText: OLD_ACT });
    const { edition: newEd } = await repo.upsertEdition({ documentId: doc.id, edDate: '2025-06-01', sourceType: 'text_paste', rawText: NEW_ACT });

    const created = await repo.runAndSaveComparison(oldEd.id, newEd.id);
    assert.ok(created.changes.length > 0, 'expected at least one change');
    assert.ok(created.changes.some((c) => c.contentTypes.includes('Модальність')));
    assert.ok(created.changes.some((c) => c.contentTypes.includes('Число або строк')));

    const [{ n: storedChanges }] = (await db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM changes')).rows;
    const [{ n: storedMatches }] = (await db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM node_matches')).rows;
    assert.equal(storedChanges, created.changes.length);
    assert.equal(storedMatches, created.pairs.length);

    const loaded = await repo.getComparisonById(created.summary.id);
    assert.deepEqual(loaded?.changes, created.changes);
    assert.deepEqual(loaded?.pairs, created.pairs);
    assert.deepEqual(loaded?.summary.stats, created.summary.stats);

    const again = await repo.runAndSaveComparison(oldEd.id, newEd.id);
    assert.equal(again.summary.id, created.summary.id, 'same run must hit the cache');
    assert.equal((await repo.listComparisons()).length, 1);
  });

  it('rejects invalid method parameters', async () => {
    await assert.rejects(repo.runAndSaveComparison(1, 2, { wt: 0.9, wl: 0.5 }), /wt \+ wl \+ wp/);
  });

  it('cascades deletion of a document to its comparison results', async () => {
    const doc = (await repo.listDocuments()).find((d) => d.radaId === '1-test')!;
    assert.equal(await repo.deleteDocument(doc.id), true);
    for (const table of ['comparisons', 'comparison_stats', 'node_matches', 'changes', 'change_fragments']) {
      const [{ n }] = (await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows;
      assert.equal(n, 0, `${table} should be empty`);
    }
  });
});
