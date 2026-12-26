import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { SignJWT, generateKeyPair } from 'jose';
import { TEST_API, TEST_AUTH, TEST_ISSUER, asRole, call, db, join, newCompany, signUp, staffOf } from './helpers.mjs';

test('An owner signs up, creates a company and sees it', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'GreenFoam Panels');
  const me = await call(bayo, 'GET', '/me');
  assert.deepEqual(me.body.companies, [{ id: company, name: 'GreenFoam Panels', role: 'OWNER', yourName: 'Bayo', practice: false }]);
  const open = await call(bayo, 'GET', `/companies/${company}`);
  assert.equal(open.body.me.role, 'OWNER');
});

test('Tapping "Create" many times at once makes one company', async () => {
  const bayo = await signUp('bayo');
  const body = { requestId: randomUUID(), name: 'Double Tap Ltd', phone: '080 0000 0000', yourName: 'Bayo' };
  const results = await Promise.all(Array.from({ length: 6 }, () => call(bayo, 'POST', '/companies', body)));
  assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
  assert.equal((await call(bayo, 'GET', '/me')).body.companies.length, 1);
});

test('One company can never open, list or change another, even with a copied link', async () => {
  const bayo = await signUp('bayo');
  const ngozi = await signUp('ngozi');
  const green = await newCompany(bayo, 'Same Name Ltd');
  const blue = await newCompany(ngozi, 'Same Name Ltd');
  const ada = await join(bayo, green, 'Ada', 'SALES');
  const adaId = (await staffOf(bayo, green)).find((s) => s.email === ada.email).id;
  const pending = await call(bayo, 'POST', `/companies/${green}/invitations`, { name: 'Chidi', email: 'chidi@example.com', role: 'MANAGER' });
  assert.equal(pending.status, 201);
  const inviteId = (await call(bayo, 'GET', `/companies/${green}/staff`)).body.invitations[0].id;

  const tries = [
    ['GET', `/companies/${green}`], ['GET', `/companies/${green}/staff`], ['GET', `/companies/${green}/history`],
    ['PATCH', `/companies/${green}`, { name: 'Stolen', phone: '080 1111 1111' }],
    ['POST', `/companies/${green}/invitations`, { name: 'X', email: 'x@example.com', role: 'OWNER' }],
    ['PATCH', `/companies/${green}/staff/${adaId}`, { role: 'OWNER', version: 1 }],
    ['POST', `/companies/${green}/staff/${adaId}/remove`, { version: 1 }],
    ['POST', `/companies/${green}/invitations/${inviteId}/renew`],
    // Her own company in the address, but the other company's person or link.
    ['PATCH', `/companies/${blue}/staff/${adaId}`, { role: 'OWNER', version: 1 }],
    ['POST', `/companies/${blue}/staff/${adaId}/remove`, { version: 1 }],
    ['POST', `/companies/${blue}/invitations/${inviteId}/renew`],
    ['POST', `/companies/${blue}/invitations/${inviteId}/cancel`],
  ];
  const missing = await call(ngozi, 'GET', `/companies/${randomUUID()}`);
  for (const [method, path, body] of tries) {
    const result = await call(ngozi, method, path, body);
    assert.equal(result.status, 404, `${method} ${path}`);
    assert.deepEqual(result.body, missing.body, 'The answer must not hint that the company exists');
  }
  assert.equal((await staffOf(bayo, green)).length, 2);
  assert.equal((await call(ngozi, 'GET', '/me')).body.companies.length, 1);
});

test('The database itself hides other companies, even if the backend asks wrongly', async () => {
  const bayo = await signUp('bayo');
  const ngozi = await signUp('ngozi');
  const green = await newCompany(bayo, 'Green');
  const blue = await newCompany(ngozi, 'Blue');
  await call(bayo, 'POST', `/companies/${green}/invitations`, { name: 'Ada', email: 'ada@example.com', role: 'SALES' });

  for (const table of ['companies', 'memberships', 'invitations', 'history']) {
    // Ngozi claims to be inside Green.
    const key = table === 'companies' ? 'id' : 'company_id';
    const seen = await asRole(ngozi.id, green, `select ${key} as company from app.${table}`);
    assert.ok(seen.rows.every((r) => r.company === blue), table);
    // No person given at all.
    assert.equal((await asRole(null, null, `select 1 from app.${table}`)).rowCount, 0, table);
  }
  assert.equal((await asRole(ngozi.id, green, `update app.companies set name = 'X' where id = $1`, [green])).rowCount, 0);
  await assert.rejects(asRole(ngozi.id, green,
    `insert into app.history (company_id, actor_id, actor_name, action) select $1, id, 'x', 'x' from app.memberships`, [green]),
    /row-level security/);
});

test('History cannot be changed or deleted, and nobody can add themselves', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Green');
  for (const sql of ['delete from app.history', `update app.history set details = 'x'`, 'delete from app.memberships',
    'delete from app.companies', `insert into app.memberships (company_id, user_id, email, display_name, role)
      values ('${company}', '${randomUUID()}', 'x@example.com', 'X', 'OWNER')`]) {
    await assert.rejects(asRole(bayo.id, company, sql), /permission denied/, sql);
  }
});

test('Each role can do only its own work', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Green');
  const chidi = await join(bayo, company, 'Chidi', 'MANAGER');
  const ada = await join(bayo, company, 'Ada', 'SALES');
  const expected = [
    ['GET', '', undefined, 200, 200],
    ['GET', '/history', undefined, 200, 403],
    ['GET', '/staff', undefined, 403, 403],
    ['PATCH', '', { name: 'New name', phone: '080 0000 0000' }, 403, 403],
    ['POST', '/invitations', { name: 'X', email: 'x@example.com', role: 'OWNER' }, 403, 403],
  ];
  for (const [method, path, body, manager, sales] of expected) {
    assert.equal((await call(chidi, method, `/companies/${company}${path}`, body)).status, manager, `manager ${path}`);
    assert.equal((await call(ada, method, `/companies/${company}${path}`, body)).status, sales, `sales ${path}`);
  }
});

test('A person can have different jobs in two companies', async () => {
  const bayo = await signUp('bayo');
  const ngozi = await signUp('ngozi');
  const green = await newCompany(bayo, 'Green');
  const blue = await newCompany(ngozi, 'Blue');
  const invite = await call(ngozi, 'POST', `/companies/${blue}/invitations`, { name: 'Bayo A.', email: bayo.email, role: 'SALES' });
  await call(bayo, 'POST', '/invitations/accept', { token: invite.body.token });
  assert.equal((await call(bayo, 'GET', `/companies/${green}/staff`)).status, 200);
  assert.equal((await call(bayo, 'GET', `/companies/${blue}/staff`)).status, 403);
  assert.deepEqual((await call(bayo, 'GET', '/me')).body.companies.map((c) => c.role), ['SALES', 'OWNER']);
});

test('An invite link works once, for one email, and can be replaced or cancelled', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Green');
  const ada = await signUp('ada');
  const thief = await signUp('thief');
  const path = `/companies/${company}/invitations`;
  const first = (await call(bayo, 'POST', path, { name: 'Ada', email: ada.email.toUpperCase(), role: 'SALES' })).body.token;
  assert.equal((await call(bayo, 'POST', path, { name: 'Ada', email: ada.email, role: 'SALES' })).body.code, 'ALREADY_INVITED');
  const preview = await call(null, 'POST', '/invitations/preview', { token: first });
  assert.equal(preview.body.companyName, 'Green');
  assert.equal(preview.body.state, 'OPEN');
  assert.equal((await call(thief, 'POST', '/invitations/accept', { token: first })).body.code, 'INVITE_OTHER_EMAIL');

  const inviteId = (await call(bayo, 'GET', `/companies/${company}/staff`)).body.invitations[0].id;
  const second = (await call(bayo, 'POST', `${path}/${inviteId}/renew`)).body.token;
  assert.equal((await call(ada, 'POST', '/invitations/accept', { token: first })).status, 404, 'The old link stops working');

  // A double tap by Ada is fine. Anyone else is refused.
  const both = await Promise.all([1, 2].map(() => call(ada, 'POST', '/invitations/accept', { token: second })));
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.equal((await staffOf(bayo, company)).length, 2);
  assert.equal((await call(thief, 'POST', '/invitations/accept', { token: second })).body.code, 'INVITE_USED');

  const gone = (await call(bayo, 'POST', path, { name: 'T', email: thief.email, role: 'SALES' })).body.token;
  const goneId = (await call(bayo, 'GET', `/companies/${company}/staff`)).body.invitations[0].id;
  await call(bayo, 'POST', `${path}/${goneId}/cancel`);
  assert.equal((await call(thief, 'POST', '/invitations/accept', { token: gone })).body.code, 'INVITE_CANCELLED');

  const old = (await call(bayo, 'POST', path, { name: 'T', email: thief.email, role: 'SALES' })).body.token;
  await db.query(`update app.invitations set expires_at = now() - interval '1 minute' where company_id = $1 and accepted_at is null and revoked_at is null`, [company]);
  assert.equal((await call(thief, 'POST', '/invitations/accept', { token: old })).body.code, 'INVITE_EXPIRED');
  assert.equal((await call(null, 'POST', '/invitations/preview', { token: old })).body.state, 'EXPIRED');
});

test('The link itself is never saved in the database', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Green');
  const { token } = (await call(bayo, 'POST', `/companies/${company}/invitations`, { name: 'Ada', email: 'a@example.com', role: 'SALES' })).body;
  const dump = JSON.stringify((await db.query('select i.*, encode(token_hash, \'escape\') from app.invitations i')).rows)
    + JSON.stringify((await db.query('select * from app.history')).rows);
  assert.ok(!dump.includes(token));
});

test('A removed person is locked out at once, and their name stays in history', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Green');
  const ada = await join(bayo, company, 'Ada', 'MANAGER');
  assert.equal((await call(ada, 'GET', `/companies/${company}`)).status, 200);
  const member = (await staffOf(bayo, company)).find((s) => s.email === ada.email);
  assert.equal((await call(bayo, 'POST', `/companies/${company}/staff/${member.id}/remove`, { version: member.version })).status, 200);
  assert.equal((await call(ada, 'GET', `/companies/${company}`)).status, 404);
  assert.equal((await call(ada, 'GET', `/companies/${company}/history`)).status, 404);
  assert.deepEqual((await call(ada, 'GET', '/me')).body.companies, []);
  const history = (await call(bayo, 'GET', `/companies/${company}/history`)).body.items;
  assert.ok(history.some((h) => h.who === 'Ada' && h.action === 'STAFF_JOINED'));

  // She can come back with a new link, in a new role.
  const again = await call(bayo, 'POST', `/companies/${company}/invitations`, { name: 'Ada', email: ada.email, role: 'SALES' });
  assert.equal((await call(ada, 'POST', '/invitations/accept', { token: again.body.token })).status, 200);
  assert.equal((await call(ada, 'GET', `/companies/${company}/history`)).status, 403);
});

test('A company always keeps an owner, even if two owners remove each other together', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Green');
  const me = (await staffOf(bayo, company))[0];
  assert.equal((await call(bayo, 'POST', `/companies/${company}/staff/${me.id}/remove`, { version: 1 })).body.code, 'LAST_OWNER');
  assert.equal((await call(bayo, 'PATCH', `/companies/${company}/staff/${me.id}`, { role: 'SALES', version: 1 })).body.code, 'LAST_OWNER');

  for (let round = 0; round < 5; round++) {
    const shared = await newCompany(bayo, `Shared ${round}`);
    const ngozi = await join(bayo, shared, 'Ngozi', 'OWNER');
    const staff = await staffOf(bayo, shared);
    const one = staff.find((s) => s.email === bayo.email);
    const two = staff.find((s) => s.email === ngozi.email);
    await Promise.all([
      call(bayo, 'POST', `/companies/${shared}/staff/${two.id}/remove`, { version: two.version }),
      call(ngozi, 'POST', `/companies/${shared}/staff/${one.id}/remove`, { version: one.version }),
    ]);
    const { rows } = await db.query(`select count(*)::int as n from app.memberships where company_id = $1 and role = 'OWNER' and active`, [shared]);
    assert.ok(rows[0].n >= 1);
  }
});

test('Two people changing the same staff member: the second is asked to look again', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Green');
  const ada = await join(bayo, company, 'Ada', 'SALES');
  const member = (await staffOf(bayo, company)).find((s) => s.email === ada.email);
  const path = `/companies/${company}/staff/${member.id}`;
  assert.equal((await call(bayo, 'PATCH', path, { role: 'MANAGER', version: member.version })).status, 200);
  assert.equal((await call(bayo, 'PATCH', path, { role: 'OWNER', version: member.version })).status, 412);
});

test('Fake, old and missing logins are refused', async () => {
  const bayo = await signUp('bayo');
  const { privateKey } = await generateKeyPair('ES256');
  const forged = await new SignJWT({ email: bayo.email }).setProtectedHeader({ alg: 'ES256' }).setSubject(bayo.id)
    .setIssuer(TEST_ISSUER).setAudience('authenticated').setExpirationTime('1h').sign(privateKey);
  const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${bayo.token.split('.')[1]}.`;
  for (const token of [forged, unsigned, 'nonsense', '']) {
    assert.equal((await call({ token }, 'GET', '/me')).status, 401);
  }
  assert.equal((await call(null, 'GET', '/me')).status, 401);
});

test('Wrong details get a helpful message beside the right box', async () => {
  const bayo = await signUp('bayo');
  const bad = await call(bayo, 'POST', '/companies', { requestId: randomUUID(), name: ' ', phone: 'call me', yourName: '' });
  assert.equal(bad.status, 422);
  assert.deepEqual(Object.keys(bad.body.fields).sort(), ['name', 'phone', 'yourName']);
  assert.equal(bad.body.fields.name, 'Enter the company name.');
  assert.equal((await call(bayo, 'GET', '/companies/not-an-id')).status, 404);
});
