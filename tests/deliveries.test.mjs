import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, newCompany, signUp } from './helpers.mjs';
import { order, shop, total } from './shop.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
async function newOrder(s, lines, extra = {}, who = s.ada) {
  const made = await call(who, 'POST', `${s.path}/orders`, order(s, lines, extra));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.id;
}
const load = (s, who, orderId, lines, extra = {}) => call(who, 'POST', `${s.path}/deliveries`, {
  requestId: randomUUID(), orderId, driverName: 'Musa', driverPhone: '0802 222 3333', vehicle: 'KJA 123 XY', note: '', lines, ...extra });
const panelNow = async (s) => (await call(s.bayo, 'GET', `${s.path}/products`)).body.items.find((p) => p.id === s.panel);
const stateOf = async (s, id) => (await call(s.bayo, 'GET', `${s.path}/orders/${id}`)).body;

test('Loading part of an order takes it out of the store; the rest stays promised', async () => {
  const s = await shop();
  const id = await newOrder(s, [{ productId: s.panel, quantity: '20', price: '15000' }, { productId: s.sand, quantity: '2.5', price: '45000' }]);
  assert.equal((await panelNow(s)).promised, '20.000');
  const d = await load(s, s.ada, id, [{ productId: s.panel, quantity: '12' }, { productId: s.sand, quantity: '2.5' }]);
  assert.equal(d.status, 201, JSON.stringify(d.body));
  const panel = await panelNow(s);
  assert.equal(panel.inStore, '48.000');
  assert.equal(panel.promised, '8.000');
  const view = await stateOf(s, id);
  assert.equal(view.order.delivery, 'ON_THE_WAY');
  assert.equal(view.deliveries[0].number, 1);
  assert.equal(view.can.cancel, false, 'goods have left');
  const history = (await call(s.bayo, 'GET', `${s.path}/products/${s.panel}`)).body.moves;
  assert.equal(history[0].kind, 'LOADED');
  assert.equal(history[0].change, '-12.000');
  const counts = (await call(s.ada, 'GET', `${s.path}/deliveries?show=way`)).body;
  assert.equal(counts.items.length, 1);
  assert.equal(counts.counts.way, 1);
  assert.equal(counts.counts.send, 1, 'the rest of the panels are still to send');
});

test('Confirming: returned goods go back in the store, broken ones do not, and both can be sent again', async () => {
  const s = await shop();
  const id = await newOrder(s, [{ productId: s.panel, quantity: '10', price: '15000' }]);
  const d = await load(s, s.ada, id, [{ productId: s.panel, quantity: '10' }]);
  const path = `${s.path}/deliveries/${d.body.id}/confirm`;
  const wrong = await call(s.ada, 'POST', path, { receivedBy: 'Sade', note: '', lines: [{ productId: s.panel, arrived: '7', broken: '1', returned: '1' }] });
  assert.equal(wrong.status, 422);
  assert.match(wrong.body.fields[`lines.${s.panel}`], /add up to the 10/);
  const ok = await call(s.ada, 'POST', path, { receivedBy: 'Sade', note: 'Two cracked in the rain', lines: [{ productId: s.panel, arrived: '7', broken: '2', returned: '1' }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  let panel = await panelNow(s);
  assert.equal(panel.inStore, '51.000', '60 - 10 loaded + 1 returned');
  assert.equal(panel.promised, '3.000', '2 broken + 1 returned still to send');
  let view = await stateOf(s, id);
  assert.equal(view.order.delivery, 'PART');
  assert.match(view.events[0].details, /2 pieces Panel 100mm broken, 1 piece Panel 100mm sent back/);
  assert.equal((await call(s.ada, 'POST', path, { receivedBy: '', note: '', lines: [{ productId: s.panel, arrived: '10', broken: '0', returned: '0' }] })).status, 409);

  const again = await load(s, s.ada, id, [{ productId: s.panel, quantity: '3' }]);
  await call(s.ada, 'POST', `${s.path}/deliveries/${again.body.id}/confirm`, { receivedBy: 'Sade', note: '', lines: [{ productId: s.panel, arrived: '3', broken: '0', returned: '0' }] });
  view = await stateOf(s, id);
  assert.equal(view.order.delivery, 'DELIVERED');
  panel = await panelNow(s);
  assert.equal(panel.inStore, '48.000');
  assert.equal(panel.promised, '0.000');
  assert.equal((await load(s, s.ada, id, [{ productId: s.panel, quantity: '1' }])).status, 422, 'nothing left to send');
});

test('Never more than is left to send, or more than is in the store', async () => {
  const s = await shop();
  const id = await newOrder(s, [{ productId: s.panel, quantity: '70', price: '15000' }], {}, s.bayo);
  const tooMany = await load(s, s.ada, id, [{ productId: s.panel, quantity: '71' }]);
  assert.match(tooMany.body.fields[`lines.${s.panel}`], /Only 70 left to deliver/);
  const notInStore = await load(s, s.ada, id, [{ productId: s.panel, quantity: '61' }]);
  assert.match(notInStore.body.fields[`lines.${s.panel}`], /Only 60 in the store/);
  const zero = await load(s, s.ada, id, [{ productId: s.panel, quantity: '0' }]);
  assert.equal(zero.status, 422);
  // Two people loading at once cannot send the same goods twice.
  const rush = await Promise.all([1, 2, 3, 4].map(() => load(s, s.ada, id, [{ productId: s.panel, quantity: '40' }])));
  assert.equal(rush.filter((r) => r.status === 201).length, 1);
  assert.equal((await panelNow(s)).inStore, '20.000');
});

test('Waiting for approval, unpaid "pays first", and cancelled orders cannot be loaded', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '10', price: '13000' }];
  const waiting = await newOrder(s, lines);
  assert.equal((await load(s, s.ada, waiting, [{ productId: s.panel, quantity: '1' }])).body.code, 'NOT_APPROVED_YET');
  const one = [{ productId: s.panel, quantity: '2', price: '15000' }];
  const walkIn = await newOrder(s, one, { customerId: s.walkIn, siteId: null });
  assert.equal((await load(s, s.ada, walkIn, [{ productId: s.panel, quantity: '2' }])).body.code, 'PAY_FIRST');
  await call(s.ada, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.walkIn, orderId: walkIn, amount: '32250', method: 'CASH', paidOn: today() });
  const handed = await load(s, s.ada, walkIn, [{ productId: s.panel, quantity: '2' }]);
  assert.equal(handed.status, 201, JSON.stringify(handed.body));
  const view = await stateOf(s, walkIn);
  assert.equal(view.order.delivery, 'DELIVERED', 'a customer who collects gets the goods straight away');
  assert.equal(view.deliveries[0].collected, true);
  const gone = await newOrder(s, one);
  await call(s.ada, 'POST', `${s.path}/orders/${gone}/cancel`, { revision: 1, reason: 'No longer needed' });
  assert.equal((await load(s, s.ada, gone, [{ productId: s.panel, quantity: '1' }])).status, 409);
});

test('Cancelling a delivery puts everything back; only the owner, a manager or the loader can do it', async () => {
  const s = await shop();
  const id = await newOrder(s, [{ productId: s.panel, quantity: '10', price: '15000' }]);
  const d = await load(s, s.kemi, id, [{ productId: s.panel, quantity: '10' }]);
  const path = `${s.path}/deliveries/${d.body.id}/cancel`;
  assert.equal((await call(s.ada, 'POST', path, { reason: 'Truck broke down' })).status, 403);
  assert.equal((await call(s.kemi, 'POST', path, { reason: '' })).status, 422);
  assert.equal((await call(s.kemi, 'POST', path, { reason: 'Truck broke down' })).status, 200);
  const panel = await panelNow(s);
  assert.equal(panel.inStore, '60.000');
  assert.equal(panel.promised, '10.000');
  assert.equal((await stateOf(s, id)).order.delivery, 'WAITING');
  assert.equal((await call(s.kemi, 'POST', `${s.path}/deliveries/${d.body.id}/confirm`, { lines: [{ productId: s.panel, arrived: '10', broken: '0', returned: '0' }] })).status, 409);
  assert.equal((await call(s.ada, 'POST', `${s.path}/orders/${id}/cancel`, { revision: 1, reason: 'Changed mind' })).status, 200, 'nothing left, so it can be cancelled');
});

test('An order whose goods left cannot be cancelled, lowered below what left, or lose a sent product', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '10', price: '15000' }, { productId: s.sand, quantity: '1', price: '45000' }];
  const id = await newOrder(s, lines);
  await load(s, s.ada, id, [{ productId: s.panel, quantity: '6' }]);
  assert.equal((await call(s.ada, 'POST', `${s.path}/orders/${id}/cancel`, { revision: 1, reason: 'x' })).body.code, 'HAS_DELIVERIES');
  await assert.rejects(asRole(s.bayo.id, s.company, `update app.orders set status = 'CANCELLED', cancel_reason = 'x' where id = $1`, [id]), /HAS_DELIVERIES/);
  const lower = [{ productId: s.panel, quantity: '5', price: '15000' }, { productId: s.sand, quantity: '1', price: '45000' }];
  const tooLow = await call(s.ada, 'PATCH', `${s.path}/orders/${id}`, { siteId: s.site, lines: lower, discount: '0', transport: '0', note: '', expectedTotal: total(lower), revision: 1 });
  assert.match(tooLow.body.fields['lines.0.quantity'], /6 have already left/);
  const withoutPanel = [{ productId: s.sand, quantity: '1', price: '45000' }];
  const removed = await call(s.ada, 'PATCH', `${s.path}/orders/${id}`, { siteId: s.site, lines: withoutPanel, discount: '0', transport: '0', note: '', expectedTotal: total(withoutPanel), revision: 1 });
  assert.equal(removed.body.code, 'ALREADY_SENT');
  const fine = [{ productId: s.panel, quantity: '6', price: '15000' }, { productId: s.sand, quantity: '1', price: '45000' }];
  assert.equal((await call(s.ada, 'PATCH', `${s.path}/orders/${id}`, { siteId: s.site, lines: fine, discount: '0', transport: '0', note: '', expectedTotal: total(fine), revision: 1 })).status, 200);
});

test('Stock and deliveries cannot be faked straight in the database', async () => {
  const s = await shop();
  const id = await newOrder(s, [{ productId: s.panel, quantity: '10', price: '15000' }]);
  const d = await load(s, s.ada, id, [{ productId: s.panel, quantity: '4' }]);
  const ada = (await call(s.ada, 'GET', `/companies/${s.company}`)).body.me;
  const fake = (kind, change) => asRole(s.ada.id, s.company,
    `insert into app.stock_moves (company_id, product_id, kind, change, happened_on, actor_id, actor_name, request_id, delivery_id)
     values ($1, $2, $3, $4, current_date, $5, 'Ada', gen_random_uuid(), $6)`, [s.company, s.panel, kind, change, ada.id, d.body.id]);
  await assert.rejects(fake('RETURNED', '4'), /NOT_ALLOWED/, 'nothing came back');
  await assert.rejects(fake('UNLOADED', '4'), /NOT_ALLOWED/, 'the delivery was not cancelled');
  await assert.rejects(fake('LOADED', '-4'), /duplicate|unique/, 'it was already taken out once');
  await assert.rejects(fake('ADDED', '100'), /row-level security|NOT_ALLOWED/, 'sales cannot add stock');
  await assert.rejects(asRole(s.ada.id, s.company, 'insert into app.delivery_lines (company_id, delivery_id, product_id, loaded) values ($1, $2, $3, 1)',
    [s.company, d.body.id, s.sand]), /NOT_ALLOWED|duplicate/, 'nothing can be added to a delivery later');
  await call(s.ada, 'POST', `${s.path}/deliveries/${d.body.id}/confirm`, { lines: [{ productId: s.panel, arrived: '4', broken: '0', returned: '0' }] });
  await assert.rejects(asRole(s.ada.id, s.company, 'update app.delivery_lines set arrived = 0, returned = 4 where delivery_id = $1', [d.body.id]), /DELIVERY_CLOSED/);
  await assert.rejects(asRole(s.ada.id, s.company, 'delete from app.deliveries where id = $1', [d.body.id]), /permission/);
  assert.equal((await panelNow(s)).inStore, '56.000');
});

test('Tapping twice makes one delivery; another company sees nothing', async () => {
  const s = await shop();
  const id = await newOrder(s, [{ productId: s.panel, quantity: '10', price: '15000' }]);
  const same = { requestId: randomUUID() };
  const made = await Promise.all([1, 2, 3].map(() => load(s, s.ada, id, [{ productId: s.panel, quantity: '5' }], same)));
  assert.equal(new Set(made.map((r) => r.body.id)).size, 1);
  assert.equal((await panelNow(s)).inStore, '55.000');
  const stranger = await signUp('stranger');
  const theirs = await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${s.path}/deliveries`)).status, 404);
  assert.equal((await call(stranger, 'GET', `/companies/${theirs}/deliveries/${made[0].body.id}`)).status, 404);
  assert.equal((await call(stranger, 'GET', `/companies/${theirs}/deliveries/plan/${id}`)).status, 404);
  assert.equal((await asRole(stranger.id, theirs, 'select count(*)::int as n from app.delivery_lines')).rows[0].n, 0);
  await assert.rejects(asRole(stranger.id, s.company, 'select app.take_delivery_number($1)', [s.company]), /NOT_ALLOWED/);
});
