import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from './demoAccounts.ts';

const DB_PORT = 54340;
const APP_PORT = 3001;

const db = await PGlite.create();
await new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1' }).start();

process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`;
process.env.DB_POOL_MAX = '1'; // PGlite обслуговує одне з'єднання
process.env.PORT = String(APP_PORT);
process.env.ADMIN_EMAIL = DEMO_ACCOUNTS.operator.email;
process.env.DEV_MODE = '1';

const repo = await import('../src/server/db/index.ts');
const { ensureSeeded } = await import('../src/server/seed.ts');
await repo.initDb();
await ensureSeeded();

async function createAccount(account: (typeof DEMO_ACCOUNTS)[keyof typeof DEMO_ACCOUNTS]) {
  return repo.createUserAccount({ name: account.name, email: account.email, password: DEMO_PASSWORD, role: account.position });
}

await createAccount(DEMO_ACCOUNTS.soloBasic);
const pro = await createAccount(DEMO_ACCOUNTS.soloPro);
const teamAdmin = await createAccount(DEMO_ACCOUNTS.groupAdmin);
await createAccount(DEMO_ACCOUNTS.groupMember);
await createAccount(DEMO_ACCOUNTS.operator);

await repo.applyDeveloperPlan(pro.id, { plan: 'pro' });
const adminWithGroup = await repo.applyDeveloperPlan(teamAdmin.id, { plan: 'team', groupRole: 'admin' });
await repo.addGroupMember(adminWithGroup.group!.id, DEMO_ACCOUNTS.groupMember.email);
await repo.promoteToAdmin(DEMO_ACCOUNTS.operator.email);

const provision = (clauseNo: string, summary: string, nodePath: string) => ({ clauseNo, summary, refs: [{ actCode: '1700-18', nodePath }] });
await repo.addInternalDocumentWithProvisions({
  scope: { userId: pro.id },
  viewer: { userId: pro.id, groupId: null },
  title: 'Антикорупційна програма (особиста)',
  version: 'ред. 2026.1',
  owner: 'Комплаєнс-підрозділ',
  provisions: [provision('п. 2.1', 'Обмеження щодо сумісництва', 'ст. 25, ч. 2')],
});
await repo.addInternalDocumentWithProvisions({
  scope: { groupId: adminWithGroup.group!.id },
  viewer: { userId: teamAdmin.id, groupId: adminWithGroup.group!.id },
  title: 'Положення про конфлікт інтересів (спільне)',
  version: 'ред. 2026.2',
  owner: 'Юридичний відділ',
  provisions: [provision('п. 3.4', 'Повідомлення про конфлікт інтересів', 'ст. 28, ч. 1')],
});

console.log(`[demo] app: http://localhost:${APP_PORT} — accounts: scripts/demoAccounts.ts`);
await import('../server.ts');
