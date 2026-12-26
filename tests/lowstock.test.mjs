import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const lows = async (s, who) => (await call(who, 'GET', `${s.path}/notifications`)).body.items.filter((n) => n.kind === 'LOW_STOCK');

test('Owner and managers hear once when stock drops to its reminder number, and again when it runs out', async () => {
  const s = await shop();
  const made = await call(s.bayo, 'POST', `${s.path}/products`, { requestId: randomUUID(), name: 'Panel', spec: '50 mm', unit: 'piece',
    price: '9000', inStore: '20', alertAt: '15' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const panel = made.body.id;
  const inStore = async () => (await call(s.bayo, 'GET', `${s.path}/products/${panel}`)).body.product.inStore;
  const count = async (who, counted) => {
    const r = await call(who, 'POST', `${s.path}/products/${panel}/stock`, { kind: 'CORRECTED', requestId: randomUUID(),
      counted, expected: await inStore(), reason: 'Counted again', note: '' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };

  // Down to 17: still above 15, nothing.
  await count(s.bayo, '17');
  assert.equal((await lows(s, s.bayo)).length, 0);

  // A delivery takes it to 14: the owner and the manager hear, sales staff do not.
  // The owner hears even though he loaded it himself.
  const o = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: panel, quantity: '3', price: '9000' }]))).body;
  const sent = await call(s.bayo, 'POST', `${s.path}/deliveries`, { requestId: randomUUID(), orderId: o.id, driverName: 'Musa',
    driverPhone: '', vehicle: '', note: '', lines: [{ productId: panel, quantity: '3' }] });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const [first] = await lows(s, s.bayo);
  assert.equal(first.text, 'Panel, 50 mm is running low: 14 pieces left.');
  assert.equal(first.link, `products/${panel}`);
  assert.equal(first.who, 'Bayo');
  assert.equal((await lows(s, s.kemi)).length, 1);
  assert.equal((await lows(s, s.ada)).length, 0);

  // Lower still while it is unread: no second message.
  await count(s.kemi, '10');
  assert.equal((await lows(s, s.bayo)).length, 1);

  // After reading it, stock comes in, then drops again: a new message.
  await call(s.bayo, 'POST', `${s.path}/notifications/read`, { all: true });
  assert.equal((await call(s.bayo, 'POST', `${s.path}/products/${panel}/stock`, { kind: 'ADDED', requestId: randomUUID(), quantity: '30', note: '' })).status, 200);
  await count(s.kemi, '12');
  const bayo = await lows(s, s.bayo);
  assert.equal(bayo.length, 2);
  assert.equal(bayo[0].text, 'Panel, 50 mm is running low: 12 pieces left.');
  assert.equal(bayo[0].who, 'Kemi');
  assert.equal((await lows(s, s.kemi)).length, 1, 'Kemi never read hers, so still one');

  // Running out sends its own message, even with "running low" unread.
  await count(s.bayo, '0');
  const kemi = await lows(s, s.kemi);
  assert.deepEqual(kemi.map((n) => n.text), ['Panel, 50 mm has run out. Add stock when it comes in.', 'Panel, 50 mm is running low: 14 pieces left.']);

  // Part amounts and products with no reminder number.
  const sand = (await call(s.bayo, 'POST', `${s.path}/products`, { requestId: randomUUID(), name: 'Sharp sand', spec: 'washed', unit: 'tonne',
    price: '45000', inStore: '10', alertAt: '2.5', partAmounts: true })).body.id;
  const r = await call(s.bayo, 'POST', `${s.path}/products/${sand}/stock`, { kind: 'CORRECTED', requestId: randomUUID(), counted: '1.5',
    expected: '10', reason: 'Counted again', note: '' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await lows(s, s.bayo))[0].text, 'Sharp sand, washed is running low: 1.5 tonnes left.');
  const before = (await lows(s, s.bayo)).length;
  const s2 = (await call(s.bayo, 'GET', `${s.path}/products/${s.panel}`)).body.product;
  await call(s.bayo, 'POST', `${s.path}/products/${s.panel}/stock`, { kind: 'CORRECTED', requestId: randomUUID(), counted: '1',
    expected: s2.inStore, reason: 'Counted again', note: '' });
  assert.equal((await lows(s, s.bayo)).length, before, 'no reminder number, no message');
});
