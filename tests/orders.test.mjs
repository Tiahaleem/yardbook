import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, join, newCompany, signUp } from './helpers.mjs';

import { order, shop, total } from './shop.mjs';

test('Sales staff take an order: VAT is on products only, transport on its own line, stock is promised', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '12', price: '15000' }, { productId: s.sand, quantity: '2.5', price: '45000' }];
  const made = await call(s.ada, 'POST', `${s.path}/orders`,
    order(s, lines, { transport: '19500', expectedTotal: total(lines, { transport: 19500n }) }));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.status, 'CONFIRMED');

  const { body } = await call(s.ada, 'GET', `${s.path}/orders/${made.body.id}`);
  assert.equal(body.order.number, 1001);
  assert.equal(body.order.productsKobo, '29250000');     // 180,000 + 112,500
  assert.equal(body.order.vatKobo, '2193750');           // 7.5% of 292,500
  assert.equal(body.order.transportKobo, '1950000');
  assert.equal(body.order.totalKobo, '33393750');
  assert.equal(body.lines.length, 2);
  assert.equal(body.order.takenBy, 'Ada');
  assert.deepEqual(body.events.map((e) => e.action), ['CREATED']);

  const panel = (await call(s.ada, 'GET', `${s.path}/products`)).body.items.find((p) => p.id === s.panel);
  assert.equal(panel.promised, '12.000');
  assert.equal(panel.inStore, '60.000', 'stock only leaves the store when it is delivered');
});

test('Order numbers go up one by one, even when many are saved at once; a double tap makes one order', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '1', price: '15000' }];
  const twice = order(s, lines);
  const same = await Promise.all([1, 2, 3].map(() => call(s.ada, 'POST', `${s.path}/orders`, twice)));
  assert.equal(new Set(same.map((r) => r.body.id)).size, 1);
  await Promise.all(Array.from({ length: 6 }, (_, i) => call(i % 2 ? s.kemi : s.ada, 'POST', `${s.path}/orders`, order(s, lines))));
  const list = (await call(s.bayo, 'GET', `${s.path}/orders`)).body.items;
  assert.deepEqual(list.map((o) => o.number), [1007, 1006, 1005, 1004, 1003, 1002, 1001]);
});

test('A big discount from sales waits for the owner; only the owner can approve it', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '10', price: '15000' }];
  // ₦15,000 off ₦150,000 is 10%, above the 5% limit.
  const made = await call(s.ada, 'POST', `${s.path}/orders`,
    order(s, lines, { discount: '15000', expectedTotal: total(lines, { discount: 15000n }) }));
  assert.equal(made.body.status, 'NEEDS_APPROVAL');
  const path = `${s.path}/orders/${made.body.id}`;
  assert.equal((await call(s.ada, 'POST', `${path}/approve`, { revision: 1 })).status, 403);
  assert.equal((await call(s.kemi, 'POST', `${path}/approve`, { revision: 1 })).status, 403);

  // Even straight in the database, sales cannot mark it approved.
  const ada = (await call(s.ada, 'GET', `/companies/${s.company}`)).body.me;
  await assert.rejects(asRole(s.ada.id, s.company,
    `update app.orders set status = 'CONFIRMED', approved_by = $2, approved_by_name = 'Ada', approved_at = now() where id = $1`,
    [made.body.id, ada.id]), /OWNER_APPROVES/);
  await assert.rejects(asRole(s.ada.id, s.company, `update app.orders set status = 'CONFIRMED' where id = $1`, [made.body.id]), /check/);

  assert.equal((await call(s.bayo, 'GET', `${s.path}/orders?show=approval`)).body.items.length, 1);
  assert.equal((await call(s.bayo, 'POST', `${path}/approve`, { revision: 1 })).status, 200);
  const { body } = await call(s.ada, 'GET', path);
  assert.equal(body.order.status, 'CONFIRMED');
  assert.equal(body.order.approvedByName, 'Bayo');

  // A lower price on a product counts as a discount too. The owner's own orders need no approval.
  const cheap = [{ productId: s.panel, quantity: '10', price: '12000' }];
  assert.equal((await call(s.kemi, 'POST', `${s.path}/orders`, order(s, cheap))).body.status, 'NEEDS_APPROVAL');
  assert.equal((await call(s.bayo, 'POST', `${s.path}/orders`, order(s, cheap))).body.status, 'CONFIRMED');
});

test('Credit: going over the limit waits for the owner; a customer with no credit pays before delivery', async () => {
  const s = await shop();
  const big = [{ productId: s.panel, quantity: '30', price: '15000' }]; // ₦483,750 with VAT
  assert.equal((await call(s.ada, 'POST', `${s.path}/orders`, order(s, big))).body.status, 'CONFIRMED');
  const more = [{ productId: s.panel, quantity: '2', price: '15000' }];
  const over = await call(s.ada, 'POST', `${s.path}/orders`, order(s, more));
  assert.equal(over.body.status, 'NEEDS_APPROVAL');
  const waiting = (await call(s.ada, 'GET', `${s.path}/orders/${over.body.id}`)).body;
  assert.deepEqual(waiting.order.approvalReasons, ['CREDIT']);
  assert.equal(waiting.customer.owedKobo, '51600000');

  const walkIn = await call(s.ada, 'POST', `${s.path}/orders`, order(s, more, { customerId: s.walkIn, siteId: null }));
  assert.equal(walkIn.body.status, 'CONFIRMED');
  assert.equal((await call(s.ada, 'GET', `${s.path}/orders/${walkIn.body.id}`)).body.order.payFirst, true);

  // The owner can switch the credit check off.
  const settings = { name: 'GreenFoam', phone: '080 0000 0000', address: '', vatOn: true, vatRateBp: '7.5', discountLimitBp: '5',
    creditApproval: false, payDays: 14 };
  assert.equal((await call(s.ada, 'PATCH', `${s.path}/settings`, settings)).status, 403);
  assert.equal((await call(s.bayo, 'PATCH', `${s.path}/settings`, settings)).status, 200);
  assert.equal((await call(s.ada, 'POST', `${s.path}/orders`, order(s, more))).body.status, 'CONFIRMED');
});

test('If a price or the VAT changes while someone is typing, they are asked to look again', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '4', price: '15000' }];
  const stale = order(s, lines);
  await call(s.bayo, 'PATCH', `${s.path}/settings`, { name: 'GreenFoam', phone: '080 0000 0000', address: '', vatOn: false,
    vatRateBp: '7.5', discountLimitBp: '', creditApproval: true, payDays: 14 });
  const refused = await call(s.ada, 'POST', `${s.path}/orders`, stale);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'TOTAL_CHANGED');
  const fresh = await call(s.ada, 'POST', `${s.path}/orders`, { ...stale, expectedTotal: total(lines, { vatBp: 0n }) });
  assert.equal(fresh.status, 201);
});

test('Wrong amounts are explained box by box', async () => {
  const s = await shop();
  const bad = await call(s.ada, 'POST', `${s.path}/orders`, order(s, [
    { productId: s.panel, quantity: '2.5', price: '15000' },
    { productId: s.panel, quantity: '1', price: '15000' },
  ]));
  assert.equal(bad.status, 422);
  assert.ok(bad.body.fields['lines.1.productId']);
  const half = await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '2.5', price: '15000' }]));
  assert.ok(half.body.fields['lines.0.quantity']);
  const discount = await call(s.ada, 'POST', `${s.path}/orders`,
    order(s, [{ productId: s.panel, quantity: '1', price: '15000' }], { discount: '20000' }));
  assert.ok(discount.body.fields.discount);
  const empty = await call(s.ada, 'POST', `${s.path}/orders`, order(s, []));
  assert.ok(empty.body.fields.lines);
});

test('Editing keeps every version, and sales can only change their own orders', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '10', price: '15000' }];
  const made = await call(s.ada, 'POST', `${s.path}/orders`, order(s, lines));
  const path = `${s.path}/orders/${made.body.id}`;
  const changed = [{ productId: s.panel, quantity: '9', price: '15000' }, { productId: s.sand, quantity: '1', price: '45000' }];
  const edit = { siteId: s.site, lines: changed, discount: '0', transport: '5000', note: '', expectedTotal: total(changed, { transport: 5000n }) };

  const otherSales = await join(s.bayo, s.company, 'Tobi', 'SALES');
  assert.equal((await call(otherSales, 'PATCH', path, { ...edit, revision: 1 })).status, 403);
  assert.equal((await call(s.ada, 'PATCH', path, { ...edit, revision: 1 })).status, 200);
  assert.equal((await call(s.ada, 'PATCH', path, { ...edit, revision: 1 })).status, 412, 'an old copy cannot overwrite');
  assert.equal((await call(s.ada, 'PATCH', path, { ...edit, revision: 2 })).body.code, 'NO_CHANGE');

  const { body } = await call(s.bayo, 'GET', path);
  assert.equal(body.order.revision, 2);
  assert.equal(body.lines.length, 2);
  assert.match(body.events[0].details, /Panel 100mm: 10 to 9 pieces/);
  assert.match(body.events[0].details, /added Sharp sand/);
  const kept = await asRole(s.bayo.id, s.company, 'select revision, count(*)::int as n from app.order_lines where order_id = $1 group by revision order by revision', [made.body.id]);
  assert.deepEqual(kept.rows, [{ revision: 1, n: 1 }, { revision: 2, n: 2 }]);
  const panel = (await call(s.ada, 'GET', `${s.path}/products`)).body.items.find((p) => p.id === s.panel);
  assert.equal(panel.promised, '9.000', 'only the newest version is promised');
});

test('Cancelling needs a reason, frees the stock, and a cancelled order cannot be changed', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '10', price: '15000' }];
  const made = await call(s.ada, 'POST', `${s.path}/orders`, order(s, lines));
  const path = `${s.path}/orders/${made.body.id}`;
  assert.equal((await call(s.ada, 'POST', `${path}/cancel`, { revision: 1, reason: ' ' })).status, 422);
  assert.equal((await call(s.ada, 'POST', `${path}/cancel`, { revision: 1, reason: 'Customer changed their mind' })).status, 200);
  assert.equal((await call(s.ada, 'POST', `${path}/cancel`, { revision: 1, reason: 'again' })).status, 409);
  const panel = (await call(s.ada, 'GET', `${s.path}/products`)).body.items.find((p) => p.id === s.panel);
  assert.equal(panel.promised, '0.000');
  await assert.rejects(asRole(s.bayo.id, s.company, `update app.orders set status = 'CONFIRMED' where id = $1`, [made.body.id]), /ORDER_CANCELLED/);
  const dash = (await call(s.bayo, 'GET', `/companies/${s.company}`)).body.sales;
  assert.equal(dash.monthOrders, 0);
  assert.equal(dash.owedKobo, '0');
});

test('Another company cannot see or touch these orders, even straight in the database', async () => {
  const s = await shop();
  const lines = [{ productId: s.panel, quantity: '1', price: '15000' }];
  const made = await call(s.ada, 'POST', `${s.path}/orders`, order(s, lines));
  const stranger = await signUp('stranger');
  const theirs = await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${s.path}/orders`)).status, 404);
  assert.equal((await call(stranger, 'GET', `${s.path}/orders/${made.body.id}`)).status, 404);
  assert.equal((await call(stranger, 'GET', `/companies/${theirs}/orders/${made.body.id}`)).status, 404);
  // Using their own company with our customer and product is refused too.
  const sneaky = await call(stranger, 'POST', `/companies/${theirs}/orders`, order(s, lines));
  assert.equal(sneaky.status, 422);
  const seen = await asRole(stranger.id, theirs, 'select count(*)::int as n from app.orders');
  assert.equal(seen.rows[0].n, 0);
  const lineCount = await asRole(stranger.id, theirs, 'select count(*)::int as n from app.order_lines');
  assert.equal(lineCount.rows[0].n, 0);
  await assert.rejects(asRole(stranger.id, s.company, 'select app.take_order_number($1)', [s.company]), /NOT_ALLOWED/);
});

test('The dashboard adds up sales, money owed and top lists', async () => {
  const s = await shop();
  const a = [{ productId: s.panel, quantity: '10', price: '15000' }];
  const b = [{ productId: s.sand, quantity: '2', price: '45000' }];
  await call(s.ada, 'POST', `${s.path}/orders`, order(s, a));
  await call(s.ada, 'POST', `${s.path}/orders`, order(s, b, { customerId: s.walkIn, siteId: null }));
  const dash = (await call(s.bayo, 'GET', `/companies/${s.company}`)).body.sales;
  assert.equal(dash.monthOrders, 2);
  assert.equal(dash.monthKobo, '25800000');   // 161,250 + 96,750
  assert.equal(dash.owedKobo, '25800000');
  assert.equal(dash.owingCustomers, 2);
  assert.equal(dash.days.length, 7);
  assert.equal(dash.days.at(-1).kobo, '25800000');
  assert.equal(dash.topProducts[0].name, 'Panel 100mm');
  assert.equal(dash.topCustomers[0].name, 'Palmview Builders');
  assert.equal(dash.latest.length, 2);
});
