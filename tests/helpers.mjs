// Shared by every test file: sign-ups, API calls and raw database checks.
import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

export const { TEST_API, TEST_AUTH, TEST_ISSUER, TEST_DB } = process.env;
export let db;
before(async () => { db = new pg.Pool({ connectionString: TEST_DB }); });
after(async () => { await db.end(); });

export async function signUp(name) {
  const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
  const response = await fetch(`${TEST_AUTH}/auth/v1/signup`, {
    method: 'POST', body: JSON.stringify({ email, password: randomBytes(12).toString('hex') }) });
  const session = await response.json();
  return { email, id: session.user.id, token: session.access_token };
}

export async function call(person, method, path, body) {
  const response = await fetch(`${TEST_API}/v1${path}`, {
    method,
    headers: { ...(person ? { authorization: `Bearer ${person.token}` } : {}), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

export async function newCompany(owner, name, yourName = 'Bayo') {
  const { status, body } = await call(owner, 'POST', '/companies', { requestId: randomUUID(), name, phone: '080 0000 0000', yourName });
  assert.equal(status, 201);
  return body.id;
}

export async function join(owner, company, name, role) {
  const person = await signUp(name);
  const invite = await call(owner, 'POST', `/companies/${company}/invitations`, { name, email: person.email, role });
  assert.equal(invite.status, 201);
  assert.equal((await call(person, 'POST', '/invitations/accept', { token: invite.body.token })).status, 200);
  return person;
}
export const staffOf = async (owner, company) => (await call(owner, 'GET', `/companies/${company}/staff`)).body.staff;

/** Runs SQL exactly the way the backend does: as the limited role. */
export async function asRole(userId, companyId, sql, values = []) {
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query('set local role sitebalance_app');
    await client.query(`select set_config('app.user_id', $1, true), set_config('app.company_id', $2, true)`, [userId ?? '', companyId ?? '']);
    return await client.query(sql, values);
  } finally {
    await client.query('rollback');
    client.release();
  }
}


/** Like asRole, but keeps the change. Only for setting up a test, such as making an order late. */
export async function saveAsRole(userId, companyId, sql, values = []) {
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query('set local role sitebalance_app');
    await client.query(`select set_config('app.user_id', $1, true), set_config('app.company_id', $2, true)`, [userId ?? '', companyId ?? '']);
    const result = await client.query(sql, values);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
