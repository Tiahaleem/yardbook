import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, db, newCompany, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

test('Debt reminders: what is owed, a link to each invoice, and who reminded last', async () => {
  const s = await shop();
  const path = `${s.path}/customers/${s.palmview}`;
  const o1 = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '2', price: '15000' }]))).body;
  const o2 = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '1', price: '15000' }]))).body;

  let r = (await call(s.ada, 'GET', `${path}/reminder`)).body;
  assert.equal(r.customer.name, 'Palmview Builders');
  assert.deepEqual(r.orders.map((o) => o.id), [o1.id, o2.id]);
  assert.equal(r.late, false);
  assert.equal(r.last, null);
  const owed = (await call(s.ada, 'GET', path)).body.money.owedKobo;
  assert.equal(r.owedKobo, owed);
  assert.match(r.prefix, /^[A-Z]{2,4}$/);

  // The first order is now overdue.
  await db.query(`update app.orders set due_on = (now() at time zone 'Africa/Lagos')::date - 5 where id = $1`, [o1.id]);
  r = (await call(s.ada, 'GET', `${path}/reminder`)).body;
  assert.equal(r.late, true);
  assert.equal(r.orders[0].daysLate, 5);

  // Opening the reminder: recorded, with a working private link to each invoice.
  const sent = await call(s.ada, 'POST', `${path}/reminders`, { tone: 'PAST_DUE' });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.links.length, 2);
  const opened = await call(null, 'POST', '/shared', { token: sent.body.links[0].token });
  assert.equal(opened.body.kind, 'INVOICE');
  assert.equal(opened.body.order.number, sent.body.links[0].number);
  r = (await call(s.bayo, 'GET', `${path}/reminder`)).body;
  assert.equal(r.last.by, 'Ada');
  assert.equal((await call(s.bayo, 'GET', path)).body.lastReminder.by, 'Ada');
  const history = (await db.query(`select details from app.history where company_id = $1 and action = 'REMINDER_SENT'`, [s.company])).rows;
  assert.match(history[0].details, /^Past-due WhatsApp reminder to Palmview Builders for ₦/);

  // Again: the same links, and the latest person shows. Without links, none are made.
  const again = await call(s.kemi, 'POST', `${path}/reminders`, { tone: 'FRIENDLY' });
  assert.equal(again.body.links[0].token, sent.body.links[0].token);
  assert.deepEqual((await call(s.kemi, 'POST', `${path}/reminders`, { tone: 'FRIENDLY', links: false })).body.links, []);
  assert.equal((await call(s.bayo, 'GET', `${path}/reminder`)).body.last.by, 'Kemi');
  const dash = (await call(s.bayo, 'GET', `/companies/${s.company}`)).body.sales.owing;
  assert.ok(dash.find((c) => c.id === s.palmview).remindedAt, 'Who owes you shows the last reminder');

  // Someone who owes nothing, a bad tone, and other companies.
  const paid = (await call(s.bayo, 'POST', `${s.path}/customers`, { requestId: randomUUID(), name: 'Cash Buyer', phone: '0809 000 0000', address: 'Ikeja', creditLimit: '0' })).body.id;
  assert.deepEqual((await call(s.bayo, 'GET', `${s.path}/customers/${paid}/reminder`)).body.orders, []);
  assert.equal((await call(s.bayo, 'POST', `${s.path}/customers/${paid}/reminders`, { tone: 'FRIENDLY' })).body.code, 'NOTHING_OWED');
  assert.equal((await call(s.bayo, 'POST', `${path}/reminders`, { tone: 'ANGRY' })).status, 422);
  const stranger = await signUp('stranger');
  const other = await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${path}/reminder`)).status, 404);
  assert.equal((await call(stranger, 'GET', `/companies/${other}/customers/${s.palmview}/reminder`)).status, 404);

  // In the database itself: reminders are never changed or deleted, and stay inside the company.
  await assert.rejects(asRole(s.bayo.id, s.company, `update app.reminders set tone = 'FRIENDLY'`), /permission denied/);
  await assert.rejects(asRole(s.bayo.id, s.company, `delete from app.reminders`), /permission denied/);
  assert.equal((await asRole(stranger.id, other, 'select count(*)::int as n from app.reminders')).rows[0].n, 0);
});
