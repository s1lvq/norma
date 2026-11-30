import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import express from 'express';

const PORT = 54330;
const ADMIN_EMAIL = 'admin@example.com';
const PASSWORD = 'Passw0rdOK';

let db: PGlite;
let pgServer: PGLiteSocketServer;
let http: ReturnType<express.Express['listen']>;
let base: string;
let repo: typeof import('../src/server/db/index.ts');

async function call(method: string, path: string, opts: { token?: string; body?: unknown } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

async function register(email: string, extra: Record<string, unknown> = {}) {
  const res = await call('POST', '/api/auth/register', { body: { name: 'Тест', email, password: PASSWORD, ...extra } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json as { user: { accessRole: string; role: string; subscription: { plan: string } }; token: string };
}

describe('Role-based access control', () => {
  before(async () => {
    db = await PGlite.create();
    pgServer = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1' });
    await pgServer.start();
    process.env.DB_POOL_MAX = '1';
    process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`;
    process.env.ADMIN_EMAIL = ADMIN_EMAIL;
    process.env.CRON_SECRET = 'cron-secret-value';

    repo = await import('../src/server/db/index.ts');
    await repo.initDb();

    const { wrapAsyncRoutes } = await import('../src/server/http/asyncRouter.ts');
    const { requireSessionForApi } = await import('../src/server/http/session.ts');
    const routes = await Promise.all(
      ['account', 'auth', 'comparisons', 'cron', 'dev', 'documents', 'group', 'internalDocuments', 'meta', 'notifications'].map(
        async (name) => Object.values(await import(`../src/server/routes/${name}.routes.ts`))[0] as express.Router
      )
    );
    const app = wrapAsyncRoutes(express());
    app.use(express.json());
    app.use('/api', requireSessionForApi);
    app.use(...routes);
    http = app.listen(0, '127.0.0.1');
    await new Promise((r) => http.once('listening', r));
    base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });

  after(async () => {
    http.close();
    await repo.closeDb();
    await pgServer.stop();
    await db.close();
  });

  it('there is no guest: every API route except authentication requires a session', async () => {
    for (const [method, path] of [
      ['GET', '/api/documents'],
      ['GET', '/api/comparisons'],
      ['GET', '/api/config'],
      ['POST', '/api/comparisons/quick'],
      ['GET', '/api/internal-documents'],
      ['GET', '/api/notifications'],
      ['GET', '/api/account'],
      ['GET', '/api/group'],
    ]) {
      assert.equal((await call(method, path)).status, 401, `${method} ${path}`);
    }
    assert.equal((await call('GET', '/api/auth/me')).status, 200);
  });

  it('a free user is blocked from paid features and from operator routes', async () => {
    const { user, token } = await register('user@example.com');
    assert.equal(user.accessRole, 'user');
    assert.equal(user.subscription.plan, 'free');
    for (const path of ['/api/internal-documents', '/api/notifications']) {
      const res = await call('GET', path, { token });
      assert.equal(res.status, 403, path);
      assert.equal(res.json.code, 'PlanRequired');
    }
    assert.equal((await call('GET', '/api/comparisons/1/export', { token })).status, 403);
    assert.equal((await call('PUT', '/api/config', { token, body: {} })).status, 403);
    assert.equal((await call('DELETE', '/api/documents/1', { token })).status, 403);
    assert.equal((await call('POST', '/api/cron/check-subscriptions', { token })).status, 403);
    assert.equal((await call('POST', '/api/group/members', { token, body: { email: 'x@example.com' } })).status, 403);
    assert.equal((await call('GET', '/api/documents', { token })).status, 200);
  });

  it('a free user may run only five comparisons per month', async () => {
    const { token } = await register('limited@example.com');
    const doc = await repo.upsertDocument({ radaId: '77-limit', title: 'Ліміт' });
    const ids: number[] = [];
    for (let day = 1; day <= 7; day++) {
      const text = `Стаття 1. Строки\n1. Особа подає звіт протягом ${day} днів.`;
      const { edition } = await repo.upsertEdition({ documentId: doc.id, edDate: `2025-01-0${day}`, sourceType: 'text_paste', rawText: text });
      ids.push(edition.id);
    }
    const run = (i: number) => call('POST', '/api/comparisons', { token, body: { oldEditionId: ids[i], newEditionId: ids[i + 1] } });
    for (let i = 0; i < 5; i++) assert.equal((await run(i)).status, 200, `comparison ${i + 1}`);
    const blocked = await run(5);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.code, 'ComparisonLimit');
    assert.equal((await run(0)).status, 200, 'repeating a counted comparison is free');
  });

  it('a Pro trial unlocks the personal registry; registry data stays private', async () => {
    const { token } = await register('pro@example.com');
    const trial = await call('POST', '/api/account/trial', { token, body: { plan: 'pro' } });
    assert.equal(trial.json.user.subscription.plan, 'pro');
    const created = await call('POST', '/api/internal-documents', {
      token,
      body: { title: 'Політика', clauseNo: 'п. 1', summary: 'Строк', refs: [{ actCode: '1-test', nodePath: 'ст. 1' }] },
    });
    assert.equal(created.status, 200);
    const mine = await call('GET', '/api/internal-documents', { token });
    assert.equal(mine.json.internalDocuments.length, 1);

    const other = await register('pro2@example.com');
    await call('POST', '/api/account/trial', { token: other.token, body: { plan: 'pro' } });
    const theirs = await call('GET', '/api/internal-documents', { token: other.token });
    assert.deepEqual(theirs.json.internalDocuments, []);
    const hijack = await call('DELETE', `/api/internal-documents/${created.json.document.id}`, { token: other.token });
    assert.equal(hijack.status, 403);
  });

  it('a group admin manages members and the shared registry; members only read', async () => {
    const admin = await register('lead@example.com');
    const member = await register('colleague@example.com');
    const trial = await call('POST', '/api/account/trial', { token: admin.token, body: { plan: 'team' } });
    assert.equal(trial.json.user.group.memberRole, 'admin');
    assert.equal(trial.json.user.subscription.plan, 'team');

    const added = await call('POST', '/api/group/members', { token: admin.token, body: { email: 'colleague@example.com' } });
    assert.equal(added.status, 200);
    assert.equal(added.json.group.members.length, 2);
    assert.equal((await call('POST', '/api/group/members', { token: admin.token, body: { email: 'nobody@example.com' } })).status, 400);

    const asMember = await call('GET', '/api/account', { token: member.token });
    assert.equal(asMember.json.user.group.memberRole, 'member');
    assert.equal(asMember.json.user.subscription.plan, 'team', 'a member inherits the group plan');
    assert.equal((await call('POST', '/api/group/members', { token: member.token, body: { email: 'x@example.com' } })).status, 403);

    const shared = await call('POST', '/api/internal-documents', {
      token: admin.token,
      body: { scope: 'group', title: 'Спільна політика', clauseNo: 'п. 2', summary: 'Спільне', refs: [{ actCode: '1-test', nodePath: 'ст. 2' }] },
    });
    assert.equal(shared.status, 200);
    const seen = await call('GET', '/api/internal-documents', { token: member.token });
    assert.deepEqual(seen.json.internalDocuments.map((d: any) => [d.title, d.scope]), [['Спільна політика', 'group']]);
    const memberWrite = await call('POST', '/api/internal-documents', {
      token: member.token,
      body: { scope: 'group', title: 'Чужа', clauseNo: 'п. 3', summary: 'x', refs: [{ actCode: '1-test', nodePath: 'ст. 3' }] },
    });
    assert.equal(memberWrite.status, 403);
    const memberDelete = await call('DELETE', `/api/internal-documents/${shared.json.document.id}`, { token: member.token });
    assert.equal(memberDelete.status, 403);

    const removed = await call('DELETE', `/api/group/members/${asMember.json.user.id}`, { token: admin.token });
    assert.equal(removed.json.group.members.length, 1);
    const lastAdmin = await call('DELETE', `/api/group/members/${trial.json.user.id}`, { token: admin.token });
    assert.equal(lastAdmin.status, 400);
    const afterRemoval = await call('GET', '/api/account', { token: member.token });
    assert.equal(afterRemoval.json.user.subscription.plan, 'free');
  });

  it('shared items show who added them; admins can promote and demote members', async () => {
    const lead = await register('boss@example.com');
    const colleague = await register('teammate@example.com');
    const trial = await call('POST', '/api/account/plan', { token: lead.token, body: { plan: 'team' } });
    await call('POST', '/api/group/members', { token: lead.token, body: { email: 'teammate@example.com' } });
    const colleagueId = (await call('GET', '/api/account', { token: colleague.token })).json.user.id;

    await call('POST', '/api/internal-documents', {
      token: lead.token,
      body: { scope: 'group', title: 'Регламент', clauseNo: 'п. 1', summary: 'Строк', refs: [{ actCode: '1-test', nodePath: 'ст. 1' }] },
    });
    const seen = await call('GET', '/api/internal-documents', { token: colleague.token });
    assert.equal(seen.json.internalDocuments[0].createdByName, 'Тест');

    const deniedWrite = await call('POST', '/api/internal-documents', {
      token: colleague.token,
      body: { scope: 'group', title: 'Ще', clauseNo: 'п. 1', summary: 'x', refs: [{ actCode: '1-test', nodePath: 'ст. 1' }] },
    });
    assert.equal(deniedWrite.status, 403);

    const promoted = await call('PATCH', `/api/group/members/${colleagueId}`, { token: lead.token, body: { memberRole: 'admin' } });
    assert.equal(promoted.status, 200);
    const nowAllowed = await call('POST', '/api/internal-documents', {
      token: colleague.token,
      body: { scope: 'group', title: 'Ще', clauseNo: 'п. 1', summary: 'x', refs: [{ actCode: '1-test', nodePath: 'ст. 1' }] },
    });
    assert.equal(nowAllowed.status, 200);

    assert.equal((await call('PATCH', `/api/group/members/${colleagueId}`, { token: lead.token, body: { memberRole: 'member' } })).status, 200);
    const leadId = trial.json.user.id;
    assert.equal((await call('PATCH', `/api/group/members/${leadId}`, { token: lead.token, body: { memberRole: 'member' } })).status, 400, 'the last admin stays');
  });

  it('monitoring has separate personal and team switches', async () => {
    const lead = await register('watch-lead@example.com');
    const colleague = await register('watch-mate@example.com');
    await call('POST', '/api/account/plan', { token: lead.token, body: { plan: 'team' } });
    await call('POST', '/api/group/members', { token: lead.token, body: { email: 'watch-mate@example.com' } });
    const doc = await repo.upsertDocument({ radaId: '88-watch', title: 'Моніторинг' });

    await call('POST', `/api/documents/${doc.id}/subscribe`, { token: lead.token, body: { subscribed: true, scope: 'group' } });
    const find = async (token: string) => (await call('GET', '/api/documents', { token })).json.documents.find((d: any) => d.id === doc.id);

    const asLead = await find(lead.token);
    assert.equal(asLead.personalSubscribed, false);
    assert.equal(asLead.groupSubscription.byName, 'Тест');
    const asMember = await find(colleague.token);
    assert.equal(asMember.subscribed, true, 'the member is covered by the team subscription');
    assert.equal(asMember.personalSubscribed, false);
    const memberTeamSwitch = await call('POST', `/api/documents/${doc.id}/subscribe`, { token: colleague.token, body: { subscribed: false, scope: 'group' } });
    assert.equal(memberTeamSwitch.status, 403);

    await call('POST', `/api/documents/${doc.id}/subscribe`, { token: colleague.token, body: { subscribed: true, scope: 'personal' } });
    assert.equal((await find(colleague.token)).personalSubscribed, true);

    // Прибираємо підписки, щоб інші тести не опитували портал.
    await call('POST', `/api/documents/${doc.id}/subscribe`, { token: colleague.token, body: { subscribed: false, scope: 'personal' } });
    await call('POST', `/api/documents/${doc.id}/subscribe`, { token: lead.token, body: { subscribed: false, scope: 'group' } });
  });

  it('plan changes: trial first, cancellation any time, payment required afterwards', async () => {
    const { token } = await register('switcher@example.com');
    const started = await call('POST', '/api/account/plan', { token, body: { plan: 'pro' } });
    assert.equal(started.json.user.subscription.plan, 'pro');
    assert.equal(started.json.user.subscription.status, 'trial');
    assert.equal((await call('POST', '/api/account/plan', { token, body: { plan: 'pro' } })).status, 400);

    const cancelled = await call('POST', '/api/account/plan', { token, body: { plan: 'free' } });
    assert.equal(cancelled.json.user.subscription.plan, 'free');
    const again = await call('POST', '/api/account/plan', { token, body: { plan: 'pro' } });
    assert.equal(again.status, 402);
    assert.equal(again.json.code, 'PaymentUnavailable');
  });

  it('a group member cannot cancel the group plan; the admin can', async () => {
    const admin = await register('owner@example.com');
    const member = await register('staff@example.com');
    await call('POST', '/api/account/plan', { token: admin.token, body: { plan: 'team' } });
    await call('POST', '/api/group/members', { token: admin.token, body: { email: 'staff@example.com' } });
    assert.equal((await call('POST', '/api/account/plan', { token: member.token, body: { plan: 'free' } })).status, 403);
    const cancelled = await call('POST', '/api/account/plan', { token: admin.token, body: { plan: 'free' } });
    assert.equal(cancelled.json.user.subscription.plan, 'free');
    const after = await call('GET', '/api/account', { token: member.token });
    assert.equal(after.json.user.subscription.plan, 'free');
  });

  it('developer panel switches role and plan independently, for the operator only', async () => {
    const regular = await register('plain@example.com');
    assert.equal((await call('POST', '/api/account/developer-plan', { token: regular.token, body: { role: 'admin', plan: 'team' } })).status, 403);

    const { token } = await register(ADMIN_EMAIL);
    const apply = (role: string, plan: string, resetTrial = false) =>
      call('POST', '/api/account/developer-plan', { token, body: { role, plan, resetTrial } });

    const member = await apply('user', 'team');
    assert.equal(member.json.user.subscription.plan, 'team');
    assert.equal(member.json.user.group.memberRole, 'member');
    const admin = await apply('admin', 'team');
    assert.equal(admin.json.user.group.memberRole, 'admin');
    assert.notEqual(admin.json.user.group.id, member.json.user.group.id, 'the admin owns a separate group');
    assert.equal((await apply('admin', 'pro')).status, 400, 'a group admin needs the Team plan');
    const pro = await apply('user', 'pro', true);
    assert.equal(pro.json.user.subscription.plan, 'pro');
    assert.equal(pro.json.user.group, null);
    assert.equal(pro.json.user.subscription.trialUsed, false);
    assert.equal((await apply('user', 'free')).json.user.subscription.plan, 'free');
  });

  it('dev login works without a password only when DEV_MODE is on', async () => {
    assert.equal((await call('GET', '/api/dev/status')).json.enabled, false);
    assert.equal((await call('POST', '/api/dev/login', { body: { role: 'user', plan: 'pro' } })).status, 404);

    process.env.DEV_MODE = '1';
    try {
      assert.equal((await call('GET', '/api/dev/status')).json.enabled, true);
      const solo = await call('POST', '/api/dev/login', { body: { role: 'user', plan: 'pro' } });
      assert.equal(solo.json.user.subscription.plan, 'pro');
      const company = await call('POST', '/api/dev/login', { body: { role: 'admin', plan: 'team' } });
      assert.equal(company.json.user.group.memberRole, 'admin');
      assert.equal((await call('GET', '/api/internal-documents', { token: company.json.token })).status, 200);
      assert.equal((await call('POST', '/api/dev/login', { body: { role: 'admin', plan: 'free' } })).status, 400);
    } finally {
      delete process.env.DEV_MODE;
    }
  });

  it('dev login on a protected deployment needs the key', async () => {
    process.env.DEV_MODE = '1';
    process.env.DEV_MODE_KEY = 'test-dev-key';
    try {
      assert.equal((await call('GET', '/api/dev/status')).json.keyRequired, true);
      assert.equal((await call('POST', '/api/dev/login', { body: { role: 'user', plan: 'pro' } })).status, 401);
      assert.equal((await call('POST', '/api/dev/login', { body: { role: 'user', plan: 'pro', key: 'wrong' } })).status, 401);
      assert.equal((await call('POST', '/api/dev/login', { body: { role: 'user', plan: 'pro', key: 'test-dev-key' } })).status, 200);
    } finally {
      delete process.env.DEV_MODE;
      delete process.env.DEV_MODE_KEY;
    }
  });

  it('registration cannot grant the operator role, whatever the request body says', async () => {
    const { user } = await register('sneaky@example.com', { accessRole: 'admin', role: 'admin' });
    assert.equal(user.accessRole, 'user');
    assert.equal(user.role, 'admin', 'role is only a free-text job title');
  });

  it('the account matching ADMIN_EMAIL becomes admin and may change the config', async () => {
    const login = await call('POST', '/api/auth/login', { body: { email: ADMIN_EMAIL, password: PASSWORD } });
    const { user, token } = login.json as { user: { accessRole: string }; token: string };
    assert.equal(user.accessRole, 'admin');
    const current = await call('GET', '/api/config', { token });
    const ok = await call('PUT', '/api/config', { token, body: current.json });
    assert.equal(ok.status, 200);
    const bad = await call('PUT', '/api/config', { token, body: { ...current.json, params: { ...current.json.params, wt: 0.9 } } });
    assert.equal(bad.status, 400);
  });

  it('cron endpoint accepts the shared secret and rejects a wrong one', async () => {
    const good = await call('POST', '/api/cron/check-subscriptions', { token: 'cron-secret-value' });
    assert.equal(good.status, 200);
    assert.equal(good.json.checked, 0);
    assert.equal((await call('POST', '/api/cron/check-subscriptions', { token: 'wrong' })).status, 401);
    assert.equal((await call('POST', '/api/cron/check-subscriptions')).status, 401);
  });
});
