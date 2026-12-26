import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, join, newCompany, signUp } from './helpers.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());

test('Getting started ticks itself, can be hidden, and is only for the owner; staff get a welcome once', async () => {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, 'Leemtech');
  const path = `/companies/${company}`;
  const info = async (who = bayo) => (await call(who, 'GET', path)).body;
  let setup = (await info()).setup;
  assert.deepEqual(setup, { hidden: false, steps: { product: false, customer: false, order: false, payment: false, bank: false, staff: false } });
  assert.equal((await info()).company.practice, false);

  const product = (await call(bayo, 'POST', `${path}/products`, { requestId: randomUUID(), name: 'Panel', unit: 'piece', price: '3000', inStore: '50' })).body.id;
  const customer = (await call(bayo, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Mrs Bello', phone: '0812 555 7788', address: 'Ikeja', creditLimit: '1,000,000' })).body.id;
  const site = (await call(bayo, 'GET', `${path}/customers/${customer}`)).body.sites[0].id;
  const order = (await call(bayo, 'POST', `${path}/orders`, { requestId: randomUUID(), customerId: customer, siteId: site, lines: [{ productId: product, quantity: '2', price: '3000' }],
    discount: '0', transport: '0', note: '', expectedTotal: '645000' })).body;
  assert.ok(order.id, JSON.stringify(order));
  assert.equal((await call(bayo, 'POST', `${path}/payments`, { requestId: randomUUID(), customerId: customer, orderId: order.id, amount: '1000', method: 'CASH', paidOn: today(), reference: '', note: '' })).status, 201);
  setup = (await info()).setup;
  assert.deepEqual(setup.steps, { product: true, customer: true, order: true, payment: true, bank: false, staff: false });

  const kemi = await join(bayo, company, 'Kemi', 'MANAGER');
  const ada = await join(bayo, company, 'Ada', 'SALES');
  assert.equal((await info()).setup.steps.staff, true);

  // Only the owner sees it, and only the owner can hide it.
  assert.equal((await info(kemi)).setup, null);
  assert.equal((await call(kemi, 'PATCH', `${path}/setup`, { hidden: true })).status, 403);
  assert.equal((await call(bayo, 'PATCH', `${path}/setup`, { hidden: true })).status, 200);
  assert.equal((await info()).setup.hidden, true);

  // Staff welcome: shown until they close it, each person for themselves.
  assert.equal((await info(ada)).me.welcomed, false);
  assert.equal((await call(ada, 'POST', `${path}/welcomed`)).status, 200);
  assert.equal((await info(ada)).me.welcomed, true);
  assert.equal((await info(kemi)).me.welcomed, false);
});

test('A practice company comes filled with sample data, is free, has no staff, and can be removed for good', async () => {
  const bayo = await signUp('bayo');
  const real = await newCompany(bayo, 'Leemtech');
  const opened = await call(bayo, 'POST', '/practice', { requestId: randomUUID(), yourName: 'Bayo' });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const practice = opened.body.id;
  // One each: asking again opens the same one.
  assert.equal((await call(bayo, 'POST', '/practice', { requestId: randomUUID(), yourName: 'Bayo' })).body.id, practice);

  const path = `/companies/${practice}`;
  const info = (await call(bayo, 'GET', path)).body;
  assert.equal(info.company.practice, true);
  assert.equal(info.company.name, 'Sample Yard');
  assert.equal(info.setup, null, 'no checklist in a practice company');
  assert.equal(info.plan.practice, true);
  assert.equal(info.plan.canWork, true);
  assert.equal(info.counts.products, 6);
  assert.equal(info.counts.customers, 3);

  const orders = (await call(bayo, 'GET', `${path}/orders`)).body.items;
  assert.equal(orders.length, 4);
  assert.ok(orders.every((o) => o.status === 'CONFIRMED'), JSON.stringify(orders.map((o) => o.status)));
  assert.equal((await call(bayo, 'GET', `${path}/payments`)).body.items.length, 2);
  const deliveries = (await call(bayo, 'GET', `${path}/deliveries?show=done`)).body;
  assert.ok(JSON.stringify(deliveries).includes('DELIVERED'), 'one delivered');
  const onWay = (await call(bayo, 'GET', `${path}/deliveries?show=way`)).body;
  assert.ok(JSON.stringify(onWay).includes('ON_THE_WAY'), 'one on the way');
  // Delivering 300 of the 400 panels set off a low stock alert, so the bell has something to show.
  const bell = (await call(bayo, 'GET', `${path}/notifications`)).body.items;
  assert.ok(bell.some((n) => n.kind === 'LOW_STOCK' && n.text.startsWith('EPS panel, 75 mm is running low')), JSON.stringify(bell));

  // A sample goal for the year and this month.
  const goals = (await call(bayo, 'GET', `${path}/goals`)).body;
  assert.equal(goals.yearly.goalKobo, '2000000000');
  assert.ok(goals.months.some((m) => m.goalKobo === '500000000'));
  assert.notEqual(goals.yearly.doneKobo, '0');

  // The practice company shows in the list, marked, after the real one.
  const list = (await call(bayo, 'GET', '/me')).body.companies;
  assert.deepEqual(list.map((c) => [c.name, c.practice]), [['Leemtech', false], ['Sample Yard', true]]);
  // The real company is untouched.
  assert.equal((await call(bayo, 'GET', `/companies/${real}`)).body.counts.products, 0);

  // No staff, no paying.
  assert.equal((await call(bayo, 'POST', `${path}/invitations`, { name: 'Ada', email: 'ada@example.com', role: 'SALES' })).body.code, 'PRACTICE');
  assert.equal((await call(bayo, 'POST', `${path}/invitations`, { name: 'Ada', email: 'ada@example.com', role: 'OWNER' })).body.code, 'PRACTICE');
  assert.equal((await call(bayo, 'POST', `${path}/billing/checkout`, { plan: 'STARTER', interval: 'MONTH' })).body.code, 'PRACTICE');

  // Others cannot touch it, and nobody can "remove" a real company this way.
  const stranger = await signUp('stranger');
  assert.equal((await call(stranger, 'POST', `${path}/practice/remove`)).status, 404);
  assert.notEqual((await call(bayo, 'POST', `/companies/${real}/practice/remove`)).status, 200);
  assert.equal((await call(bayo, 'GET', `/companies/${real}`)).status, 200);

  // Removed: gone from the list, cannot be opened, and the database itself shuts it out.
  assert.equal((await call(bayo, 'POST', `${path}/practice/remove`)).status, 200);
  assert.equal((await call(bayo, 'GET', path)).status, 404);
  assert.equal((await call(bayo, 'GET', `${path}/orders`)).status, 404);
  assert.deepEqual((await call(bayo, 'GET', '/me')).body.companies.map((c) => c.name), ['Leemtech']);
  assert.equal((await asRole(bayo.id, practice, 'select count(*)::int as n from app.orders')).rows[0].n, 0);
  // A fresh one can be made afterwards.
  const again = (await call(bayo, 'POST', '/practice', { requestId: randomUUID(), yourName: 'Bayo' })).body.id;
  assert.notEqual(again, practice);
});
