import 'dotenv/config';
import { closeDb, initDb } from '../src/server/db/index.ts';

await initDb();
await closeDb();
console.log('[db] schema is up to date');
