import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, db, newCompany, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const open = (token) => call(null, 'POST', '/shared', { token });

test('Downloads for Excel: full lists for the owner and managers only', async () => {
  const s = await shop();
  const o = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '2', price: '15000' }]))).body;
  await call(s.ada, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.palmview, orderId: o.id, amount: '10,000', method: 'CASH', paidOn: today(), reference: 'R1', note: '' });
  const orders = (await call(s.kemi, 'GET', `${s.path}/export/orders`)).body;
  assert.match(orders.prefix, /^[A-Z]{2,4}$/);
  assert.equal(orders.rows.length, 1);
  assert.equal(orders.rows[0].customer, 'Palmview Builders');
  assert.match(orders.rows[0].products, /× 2$/);
  assert.equal((await call(s.bayo, 'GET', `${s.path}/export/payments`)).body.rows[0].amountKobo, '1000000');
  assert.equal((await call(s.bayo, 'GET', `${s.path}/export/orders?from=2000-01-01&to=2000-12-31`)).body.rows.length, 0, 'dates are respected');
  const customers = (await call(s.bayo, 'GET', `${s.path}/export/customers`)).body.rows;
  assert.ok(customers.some((c) => c.name === 'Palmview Builders' && c.owedKobo !== '0'));
  assert.ok((await call(s.bayo, 'GET', `${s.path}/export/products`)).body.rows.length >= 1);
  assert.equal((await call(s.ada, 'GET', `${s.path}/export/customers`)).status, 403, 'not for sales staff');
  assert.equal((await call(s.bayo, 'GET', `${s.path}/export/secrets`)).status, 404);
});

test('Price list link: today’s prices for anyone with the link, until switched off', async () => {
  const s = await shop();
  const made = await call(s.ada, 'POST', `${s.path}/links`, { kind: 'PRICES', id: s.company });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const token = made.body.link.token;
  let list = (await open(token)).body;
  assert.equal(list.kind, 'PRICES');
  assert.equal(list.asOf, today());
  const panel = list.products.find((p) => p.id === s.panel);
  assert.ok(panel, 'the panel is listed');
  // Always current: a changed price shows straight away; a product no longer sold disappears.
  await db.query('update app.products set price_kobo = 1600000 where id = $1', [s.panel]);
  list = (await open(token)).body;
  assert.equal(list.products.find((p) => p.id === s.panel).priceKobo, '1600000');
  const product = (await call(s.bayo, 'GET', `${s.path}/products/${s.panel}`)).body.product;
  await call(s.bayo, 'POST', `${s.path}/products/${s.panel}/archive`, { version: product.version, archived: true });
  assert.equal((await open(token)).body.products.some((p) => p.id === s.panel), false);
  // The same link each time; only this company's own price list.
  assert.equal((await call(s.kemi, 'POST', `${s.path}/links`, { kind: 'PRICES', id: s.company })).body.link.token, token);
  const stranger = await signUp('stranger');
  const other = await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'POST', `/companies/${other}/links`, { kind: 'PRICES', id: s.company })).status, 404);
  await call(s.bayo, 'POST', `${s.path}/links/stop`, { kind: 'PRICES', id: s.company });
  assert.equal((await open(token)).status, 404);
});

test('Statements: balance brought forward, each order and payment, running balance, and the closing balance', async () => {
  const s = await shop();
  const path = `${s.path}/customers/${s.palmview}/statement`;
  const o1 = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '2', price: '15000' }]))).body;
  const o2 = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '1', price: '15000' }]))).body;
  const pay = async (amount, orderId) => (await call(s.ada, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.palmview,
    orderId, amount, method: 'TRANSFER', paidOn: today(), reference: 'GTB-9', note: '' })).body.id;
  await pay('10,000', o1.id);
  const wrong = await pay('5,000', o1.id);
  await call(s.bayo, 'POST', `${s.path}/payments/${wrong}/reverse`, { reason: 'Typed twice' });
  // The first order was taken 40 days ago.
  await db.query(`update app.orders set created_at = now() - interval '40 days' where id = $1`, [o1.id]);

  const owed = (await call(s.bayo, 'GET', `${s.path}/customers/${s.palmview}`)).body.money.owedKobo;
  const all = (await call(s.ada, 'GET', path)).body;
  assert.equal(all.customer.name, 'Palmview Builders');
  assert.equal(all.openingKobo, '0');
  assert.deepEqual(all.lines.map((l) => l.kind), ['ORDER', 'ORDER', 'PAYMENT'], 'the reversed payment is left out');
  assert.equal(all.closingKobo, owed, 'the closing balance is what they owe');
  assert.equal(all.lines.at(-1).balanceKobo, all.closingKobo);
  assert.equal(all.lines[2].detail, 'Bank transfer · GTB-9');

  // From 30 days ago: the first order is brought forward.
  const from = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const recent = (await call(s.ada, 'GET', `${path}?from=${from}`)).body;
  const first = (await call(s.bayo, 'GET', `${s.path}/orders/${o1.id}`)).body.order.totalKobo;
  assert.equal(recent.openingKobo, first);
  assert.deepEqual(recent.lines.map((l) => l.number), [(await call(s.bayo, 'GET', `${s.path}/orders/${o2.id}`)).body.order.number, recent.lines[1].number]);
  assert.equal(recent.closingKobo, owed);

  // Shared with its dates; several statement links can be live, and "Switch off" stops them all.
  const a = (await call(s.ada, 'POST', `${s.path}/links`, { kind: 'STATEMENT', id: s.palmview, from })).body.link;
  assert.equal(a.from, from);
  const b = (await call(s.ada, 'POST', `${s.path}/links`, { kind: 'STATEMENT', id: s.palmview })).body.link;
  assert.notEqual(a.token, b.token);
  const shared = (await open(a.token)).body;
  assert.equal(shared.kind, 'STATEMENT');
  assert.equal(shared.openingKobo, first);
  assert.equal((await open(b.token)).body.openingKobo, '0');
  await call(s.bayo, 'POST', `${s.path}/links/stop`, { kind: 'STATEMENT', id: s.palmview });
  assert.equal((await open(a.token)).status, 404);
  assert.equal((await open(b.token)).status, 404);

  // Not another company's customer.
  const stranger = await signUp('stranger');
  const other = await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `/companies/${other}/customers/${s.palmview}/statement`)).status, 404);
  assert.equal((await call(stranger, 'POST', `/companies/${other}/links`, { kind: 'STATEMENT', id: s.palmview })).status, 404);
});
