import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, newCompany, saveAsRole, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const daysAgo = (n) => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const report = (s, who, tab, from = today(), to = today()) => call(who, 'GET', `${s.path}/reports?tab=${tab}&from=${from}&to=${to}`);

// Two approved orders (₦161,250 and ₦96,750), one waiting for approval, one cancelled.
async function busyShop() {
  const s = await shop();
  const make = async (who, lines, extra = {}) => (await call(who, 'POST', `${s.path}/orders`, order(s, lines, extra))).body.id;
  s.panels = await make(s.ada, [{ productId: s.panel, quantity: '10', price: '15000' }]);
  s.sandOrder = await make(s.kemi, [{ productId: s.sand, quantity: '2', price: '45000' }], { customerId: s.walkIn, siteId: null });
  s.waiting = await make(s.ada, [{ productId: s.panel, quantity: '5', price: '12000' }]);
  s.gone = await make(s.ada, [{ productId: s.panel, quantity: '1', price: '15000' }]);
  await call(s.ada, 'POST', `${s.path}/orders/${s.gone}/cancel`, { revision: 1, reason: 'Not needed' });
  return s;
}

test('Sales: only approved orders count, compared with the days before', async () => {
  const s = await busyShop();
  const r = await report(s, s.bayo, 'sales');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { now, then, buckets, products, customers, waiting, period } = r.body;
  assert.equal(now.salesKobo, '25800000');
  assert.equal(now.orders, 2);
  assert.equal(now.productsKobo, '24000000');
  assert.equal(now.vatKobo, '1800000');
  assert.equal(now.customers, 2);
  assert.equal(then.salesKobo, '0');
  assert.equal(waiting.n, 1, 'the order waiting for approval is shown apart');
  assert.equal(buckets.length, 1);
  assert.equal(buckets[0].kobo, '25800000');
  assert.deepEqual(products.map((p) => [p.name, p.quantity, p.kobo]), [['Panel 100mm', '10.000', '15000000'], ['Sharp sand', '2.000', '9000000']]);
  assert.equal(customers[0].name, 'Palmview Builders');
  assert.equal(period.step, 'day');
  // The whole month: one bar a day; a whole year: one bar a month.
  const month = await report(s, s.kemi, 'sales', `${today().slice(0, 8)}01`, today());
  assert.equal(month.body.buckets.length, Number(today().slice(8, 10)));
  const year = await report(s, s.kemi, 'sales', `${today().slice(0, 4)}-01-01`, `${today().slice(0, 4)}-12-31`);
  assert.equal(year.body.buckets.length, 12);
  assert.equal(year.body.period.step, 'month');
  assert.equal(year.body.now.salesKobo, '25800000');
  // The dashboard agrees: the waiting order is not a sale.
  const dash = (await call(s.bayo, 'GET', `/companies/${s.company}`)).body.sales;
  assert.equal(dash.monthKobo, '25800000');
  assert.equal(dash.days.at(-1).kobo, '25800000');
});

test('Money: received, reversed, and what is owed by how late it is', async () => {
  const s = await busyShop();
  const pay = (amount, method) => call(s.ada, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.palmview,
    orderId: s.panels, amount, method, paidOn: today() });
  await pay('100000', 'CASH');
  const wrong = await pay('1000', 'TRANSFER');
  await call(s.bayo, 'POST', `${s.path}/payments/${wrong.body.id}/reverse`, { reason: 'Typed wrongly' });
  // Make the sand order 45 days late.
  await saveAsRole(s.bayo.id, s.company, 'update app.orders set due_on = $2 where id = $1', [s.sandOrder, daysAgo(45)]);
  const r = (await report(s, s.bayo, 'money')).body;
  assert.equal(r.received.receivedKobo, '10000000');
  assert.equal(r.received.cashKobo, '10000000');
  assert.equal(r.reversed.n, 1);
  assert.equal(r.soldKobo, '25800000');
  assert.equal(r.ages.notDue, '6125000', 'the panel order is not due yet');
  assert.equal(r.ages.late60, '9675000', 'the sand order is 45 days late');
  assert.equal(r.ages.totalKobo, '15800000', 'the waiting order is not owed until approved');
  assert.equal(r.owing[0].name, 'Walk-in Buyer', 'late customers come first');
  assert.equal(r.owing[0].lateKobo, '9675000');
});

test('Stock: what came in, what left on deliveries, what sold, and its value', async () => {
  const s = await busyShop();
  await call(s.ada, 'POST', `${s.path}/deliveries`, { requestId: randomUUID(), orderId: s.panels, lines: [{ productId: s.panel, quantity: '4' }] });
  const r = (await report(s, s.kemi, 'stock')).body;
  const panel = r.products.find((p) => p.id === s.panel);
  assert.equal(panel.cameIn, '60.000');
  assert.equal(panel.sent, '4.000');
  assert.equal(panel.sold, '10.000', 'approved orders only');
  assert.equal(panel.inStore, '56.000');
  assert.equal(panel.promised, '11.000', '6 still to send plus 5 on the waiting order');
  assert.equal(panel.valueKobo, String(56 * 15000 * 100));
  const sand = r.products.find((p) => p.id === s.sand);
  assert.equal(sand.trackStock, false);
  assert.equal(sand.valueKobo, '0');
});

test('Staff: orders, sales, money collected and deliveries for each person', async () => {
  const s = await busyShop();
  await call(s.ada, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.palmview, orderId: s.panels, amount: '50000', method: 'POS', paidOn: today() });
  await call(s.kemi, 'POST', `${s.path}/deliveries`, { requestId: randomUUID(), orderId: s.panels, lines: [{ productId: s.panel, quantity: '2' }] });
  const people = (await report(s, s.bayo, 'staff')).body.people;
  const ada = people.find((p) => p.name === 'Ada');
  const kemi = people.find((p) => p.name === 'Kemi');
  assert.equal(ada.orders, 1);
  assert.equal(ada.salesKobo, '16125000');
  assert.equal(ada.waiting, 1);
  assert.equal(ada.collectedKobo, '5000000');
  assert.equal(kemi.orders, 1);
  assert.equal(kemi.deliveries, 1);
  assert.equal(people[0].name, 'Ada', 'biggest sales first');
});

test('Reports are for the owner and managers of this company, and dates are checked', async () => {
  const s = await busyShop();
  assert.equal((await report(s, s.ada, 'sales')).status, 403);
  const stranger = await signUp('stranger');
  await newCompany(stranger, 'Other Co');
  assert.equal((await report(s, stranger, 'sales')).status, 404);
  assert.equal((await report(s, s.bayo, 'sales', today(), daysAgo(3))).status, 422);
  assert.equal((await report(s, s.bayo, 'sales', '2019-01-01', today())).status, 422, 'more than three years');
  assert.equal((await call(s.bayo, 'GET', `${s.path}/reports?tab=money`)).status, 200, 'no dates means this month');
});
