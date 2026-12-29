import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, newCompany, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());

test('One search finds orders, customers, products, payments and deliveries', async () => {
  const s = await shop();
  const search = async (q, who = s.ada) => {
    const r = await call(who, 'GET', `${s.path}/search?q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const made = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '2', price: '15000' }]))).body;
  const number = (await call(s.ada, 'GET', `${s.path}/orders/${made.id}`)).body.order.number;
  const prefix = (await call(s.ada, 'GET', `/companies/${s.company}`)).body.company.orderPrefix;
  const paid = (await call(s.ada, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.palmview, orderId: made.id,
    amount: '10,000', method: 'TRANSFER', paidOn: today(), reference: 'GTB-778812', note: '' })).body;
  const sent = (await call(s.ada, 'POST', `${s.path}/deliveries`, { requestId: randomUUID(), orderId: made.id, driverName: 'Musa Bello',
    driverPhone: '0802 222 3333', vehicle: 'KJA 123 XY', note: '', lines: [{ productId: s.panel, quantity: '2' }] })).body;

  // Order by number, with the company's letters or without; by customer name.
  for (const q of [`${prefix}-${number}`, `${prefix.toLowerCase()}${number}`, String(number)]) {
    assert.equal((await search(q)).orders.items[0]?.id, made.id, q);
  }
  const palm = await search('palm');
  assert.deepEqual(palm.orders.items.map((o) => o.id), [made.id]);
  assert.deepEqual(palm.customers.items.map((c) => c.name), ['Palmview Builders']);
  assert.equal(palm.payments.items[0].id, paid.id, 'payments from that customer');
  assert.equal(palm.deliveries.items[0].id, sent.id, 'deliveries to that customer');

  // Customers by phone, ignoring spaces; products by name or size, ignoring capitals.
  assert.ok((await search('0803 555')).customers.items.some((c) => c.name === 'Palmview Builders'));
  assert.deepEqual((await search('100MM')).products.items.map((p) => p.name), ['Panel 100mm']);
  assert.deepEqual((await search('sharp  sand')).products.items.map((p) => p.name), ['Sharp sand']);

  // Receipts and deliveries by their own numbers; payments by bank reference; deliveries by driver or plate.
  assert.equal((await search('R-0001')).payments.items[0].id, paid.id);
  assert.equal((await search('778812')).payments.items[0].id, paid.id);
  assert.equal((await search('D-0001')).deliveries.items[0].id, sent.id);
  assert.equal((await search('WB-0001')).deliveries.items[0].id, sent.id);
  assert.equal((await search('wb1')).deliveries.items[0].id, sent.id);
  assert.equal((await search('musa')).deliveries.items[0].id, sent.id);
  assert.equal((await search('kja123')).deliveries.items[0].id, sent.id);
  assert.equal((await search('R-0001')).orders.items.length, 0, '"R-" is a receipt, not an order');

  // Too short, or wildcards typed as text, find nothing by accident.
  assert.equal((await search('p')).customers.items.length, 0);
  assert.equal((await search('%%')).customers.items.length, 0);
  assert.equal((await search('_')).products.items.length, 0);

  // Five of each at most, with "more" when there are others.
  for (let i = 0; i < 6; i++) await call(s.bayo, 'POST', `${s.path}/customers`, { requestId: randomUUID(), name: `Zion Builders ${i}`, phone: `0809 000 000${i}`, address: 'Ikeja', creditLimit: '0' });
  const zion = await search('zion');
  assert.equal(zion.customers.items.length, 5);
  assert.equal(zion.customers.more, true);

  // Another company finds nothing here.
  const stranger = await signUp('stranger');
  await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${s.path}/search?q=palm`)).status, 404);
});
