import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inTransaction, query } from './pool.ts';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations');
const MIGRATION_FILE_RE = /^(\d{3})_[a-z0-9_]+\.sql$/;
const ADVISORY_LOCK_KEY = 726_001;

interface Migration {
  version: string;
  name: string;
  sql: string;
}

async function loadMigrations(): Promise<Migration[]> {
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => MIGRATION_FILE_RE.test(f)).sort();
  return Promise.all(
    files.map(async (file) => ({
      version: file.match(MIGRATION_FILE_RE)![1],
      name: file,
      sql: await readFile(path.join(MIGRATIONS_DIR, file), 'utf8'),
    }))
  );
}

/**
 * Застосовує нові SQL-міграції у порядку номерів. Кожна міграція виконується в одній транзакції;
 * advisory lock не дає двом інстансам застосовувати їх одночасно.
 */
export async function runMigrations(): Promise<string[]> {
  const applied: string[] = [];
  await inTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    const done = new Set((await query<{ version: string }>('SELECT version FROM schema_migrations', [], client)).map((r) => r.version));

    for (const migration of await loadMigrations()) {
      if (done.has(migration.version)) continue;
      await client.query(migration.sql);
      await client.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [migration.version, migration.name]);
      applied.push(migration.name);
    }
  });
  return applied;
}
