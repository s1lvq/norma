import pg from 'pg';

// DATE повертаємо як 'YYYY-MM-DD', а не як Date: дата редакції — календарний день без часового поясу.
const PG_DATE_OID = 1082;
pg.types.setTypeParser(PG_DATE_OID, (value) => value);

export type Queryable = Pick<pg.Pool, 'query'> | pg.PoolClient;

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Norma requires a PostgreSQL database.');
  }
  pool = new pg.Pool({ connectionString, max: Number(process.env.DB_POOL_MAX) || 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 4_000 });
  pool.on('error', (err) => console.error('Postgres pool error:', err.message));
  return pool;
}

export async function closePool(): Promise<void> {
  if (!pool) return;
  await pool.end();
  pool = null;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  client: Queryable = getPool()
): Promise<T[]> {
  const res = await client.query<T>(sql, params);
  return res.rows;
}

export async function inTransaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
