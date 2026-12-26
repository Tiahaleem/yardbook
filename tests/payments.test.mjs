import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, newCompany, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const ten = (s) => [{ productId: s.panel, quantity: '10', price: '15000' }]; // ₦161,250 with VAT
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const pay = (s, who, extra) => call(who, 'POST', `${s.path}/payments`, {
  requestId: randomUUID(), customerId: s.palmview, orderId: null, method: 'TRANSFER', paidOn: today(), reference: '', note: '', ...extra });
async function newOrder(s, who = s.ada, extra = {}) {
  const made = await call(who, 'POST', `${s.path}/orders`, order(s, ten(s), extra));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.id;
}

test('A part payment, then the rest: receipts are numbered and the settled date is saved', async () => {
  const s = await shop();
  const id = await newOrder(s);
  const first = await pay(s, s.ada, { orderId: id, amount: '100,000' });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  let view = (await call(s.ada, 'GET', `${s.path}/orders/${id}`)).body;
  assert.equal(view.order.paidKobo, '10000000');
  assert.equal(view.order.owedKobo, '6125000');
  assert.equal(view.order.paidOn, null);
  assert.equal(view.payments.length, 1);

  const tooMuch = await pay(s, s.ada, { orderId: id, amount: '70000' });
  assert.equal(tooMuch.status, 422);
  assert.match(tooMuch.body.fields.amount, /₦61,250/);

  const rest = await pay(s, s.ada, { orderId: id, amount: '61250', method: 'CASH' });
  assert.equal(rest.status, 201);
  view = (await call(s.ada, 'GET', `${s.path}/orders/${id}`)).body;
  assert.equal(view.order.owedKobo, '0');
  assert.equal(view.order.paidOn, today());
  assert.equal(view.can.pay, false);
  assert.ok(view.events.some((e) => e.action === 'PAID' && /Fully paid/.test(e.details)));

  const receipt = (await call(s.bayo, 'GET', `${s.path}/payments/${rest.body.id}`)).body;
  assert.equal(receipt.payment.number, 2);
  assert.equal(receipt.payment.method, 'CASH');
  assert.equal(receipt.parts[0].amountKobo, '6125000');
  assert.equal(receipt.customer.owedKobo, '0');
  assert.equal((await pay(s, s.ada, { orderId: id, amount: '1' })).status, 409, 'nothing left to pay');
});

test('One payment from a customer pays their oldest orders first', async () => {
  const s = await shop();
  const older = await newOrder(s);
  const newer = await newOrder(s);
  const made = await pay(s, s.kemi, { amount: '200000' });
  assert.equal(made.status, 201);
  const receipt = (await call(s.kemi, 'GET', `${s.path}/payments/${made.body.id}`)).body;
  assert.deepEqual(receipt.parts.map((p) => p.id), [older, newer]);
  assert.deepEqual(receipt.parts.map((p) => p.amountKobo), ['16125000', '3875000']);
  assert.equal(receipt.customer.owedKobo, '12250000');
  assert.equal((await pay(s, s.kemi, { amount: '130000' })).status, 422, 'more than they owe in total');
});

test('Tapping twice makes one receipt, and people paying at the same moment can never pay more than is owed', async () => {
  const s = await shop();
  const id = await newOrder(s);
  const once = { requestId: randomUUID(), orderId: id, amount: '1000' };
  const same = await Promise.all([1, 2, 3].map(() => pay(s, s.ada, once)));
  assert.equal(new Set(same.map((r) => r.body.id)).size, 1);
  const rush = await Promise.all(Array.from({ length: 6 }, (_, i) => pay(s, i % 2 ? s.kemi : s.ada, { orderId: id, amount: '160250' })));
  assert.equal(rush.filter((r) => r.status === 201).length, 1);
  const view = (await call(s.bayo, 'GET', `${s.path}/orders/${id}`)).body;
  assert.equal(view.order.owedKobo, '0');
  const list = (await call(s.bayo, 'GET', `${s.path}/payments`)).body;
  assert.equal(list.items.length, 2);
});

test('Only the owner or a manager can reverse a payment; the order owes the money again', async () => {
  const s = await shop();
  const id = await newOrder(s);
  const paid = await pay(s, s.ada, { orderId: id, amount: '161250' });
  const path = `${s.path}/payments/${paid.body.id}/reverse`;
  assert.equal((await call(s.ada, 'POST', path, { reason: 'Typed wrongly' })).status, 403);
  assert.equal((await call(s.kemi, 'POST', path, { reason: '' })).status, 422);
  assert.equal((await call(s.kemi, 'POST', path, { reason: 'Transfer did not arrive' })).status, 200);
  assert.equal((await call(s.bayo, 'POST', path, { reason: 'again' })).status, 409);
  // A later receipt still shows the balance as it was when it was made.
  const later = await pay(s, s.ada, { orderId: id, amount: '1000' });
  const second = await newOrder(s);
  const r = (await call(s.bayo, 'GET', `${s.path}/payments/${later.body.id}`)).body;
  assert.equal(r.parts[0].owedKobo, '16025000');
  assert.equal(r.balanceAfterKobo, '16025000', 'the newer order is not on the older receipt');
  await call(s.bayo, 'POST', `${s.path}/payments/${later.body.id}/reverse`, { reason: 'test' });
  const old = (await call(s.bayo, 'GET', `${s.path}/payments/${paid.body.id}`)).body;
  assert.equal(old.parts[0].owedKobo, '0', 'the first receipt still says it was paid in full');
  assert.equal(old.customer.owedKobo, String(16125000n * 2n));
  void second;
  const view = (await call(s.bayo, 'GET', `${s.path}/orders/${id}`)).body;
  assert.equal(view.order.owedKobo, '16125000');
  assert.equal(view.order.paidOn, null);
  assert.ok(view.payments.every((x) => x.reversed));
  const list = (await call(s.bayo, 'GET', `${s.path}/payments`)).body;
  assert.equal(list.summary.monthKobo, '0', 'reversed money does not count');
  // Even in the database, sales cannot reverse, change or delete a payment.
  await assert.rejects(asRole(s.ada.id, s.company, `update app.payments set amount_kobo = 1 where id = $1`, [paid.body.id]), /permission/);
  await assert.rejects(asRole(s.ada.id, s.company, `delete from app.payments where id = $1`, [paid.body.id]), /permission/);
  const stillThere = await asRole(s.bayo.id, s.company, 'select count(*)::int as n from app.payments');
  assert.equal(stillThere.rows[0].n, 2);
});

test('An order with payments cannot be cancelled or lowered below what was paid', async () => {
  const s = await shop();
  const id = await newOrder(s);
  await pay(s, s.ada, { orderId: id, amount: '100000' });
  const cancel = await call(s.ada, 'POST', `${s.path}/orders/${id}/cancel`, { revision: 1, reason: 'Changed mind' });
  assert.equal(cancel.status, 409);
  assert.equal(cancel.body.code, 'HAS_PAYMENTS');
  const small = [{ productId: s.panel, quantity: '2', price: '15000' }];
  const { total } = await import('./shop.mjs');
  const lower = await call(s.ada, 'PATCH', `${s.path}/orders/${id}`,
    { siteId: s.site, lines: small, discount: '0', transport: '0', note: '', expectedTotal: total(small), revision: 1 });
  assert.equal(lower.status, 409);
  assert.equal(lower.body.code, 'BELOW_PAID');
  await assert.rejects(asRole(s.bayo.id, s.company, `update app.orders set status = 'CANCELLED', cancel_reason = 'x' where id = $1`, [id]), /HAS_PAYMENTS/);
});

test('Dates in the future are refused, and wrong amounts are explained', async () => {
  const s = await shop();
  const id = await newOrder(s);
  const future = await pay(s, s.ada, { orderId: id, amount: '1000', paidOn: '2999-01-01' });
  assert.ok(future.body.fields.paidOn);
  assert.ok((await pay(s, s.ada, { orderId: id, amount: '0' })).body.fields.amount);
  assert.ok((await pay(s, s.ada, { orderId: id, amount: 'abc' })).body.fields.amount);
  assert.ok((await pay(s, s.ada, { orderId: id, amount: '10', method: 'BITCOIN' })).body.fields.method);
});

test('Another company cannot see payments or pay into our orders', async () => {
  const s = await shop();
  const id = await newOrder(s);
  const paid = await pay(s, s.ada, { orderId: id, amount: '1000' });
  const stranger = await signUp('stranger');
  const theirs = await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${s.path}/payments`)).status, 404);
  assert.equal((await call(stranger, 'GET', `/companies/${theirs}/payments/${paid.body.id}`)).status, 404);
  const sneaky = await call(stranger, 'POST', `/companies/${theirs}/payments`, {
    requestId: randomUUID(), customerId: s.palmview, orderId: id, amount: '1000', method: 'CASH', paidOn: today() });
  assert.equal(sneaky.status, 422);
  assert.equal((await asRole(stranger.id, theirs, 'select count(*)::int as n from app.payment_parts')).rows[0].n, 0);
  await assert.rejects(asRole(stranger.id, s.company, 'select app.take_receipt_number($1)', [s.company]), /NOT_ALLOWED/);
});

test('The dashboard and payments page add up money received', async () => {
  const s = await shop();
  const id = await newOrder(s);
  await pay(s, s.ada, { orderId: id, amount: '100000', method: 'CASH' });
  await pay(s, s.ada, { orderId: id, amount: '20000', method: 'POS' });
  const dash = (await call(s.bayo, 'GET', `/companies/${s.company}`)).body.sales;
  assert.equal(dash.receivedMonthKobo, '12000000');
  assert.equal(dash.days.at(-1).received, '12000000');
  assert.equal(dash.owedKobo, '4125000');
  const page = (await call(s.bayo, 'GET', `${s.path}/payments`)).body.summary;
  assert.equal(page.todayKobo, '12000000');
  assert.equal(page.cashKobo, '10000000');
  assert.equal(page.posKobo, '2000000');
  const cust = (await call(s.ada, 'GET', `${s.path}/customers/${s.palmview}`)).body;
  assert.equal(cust.payments.length, 2);
  assert.equal(cust.money.owedKobo, '4125000');
});
