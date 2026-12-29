import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, db, join, newCompany, signUp, staffOf } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const bell = async (s, who) => (await call(who, 'GET', `${s.path}/notifications`)).body;
const kinds = async (s, who) => (await bell(s, who)).items.map((n) => n.kind);

/** The shop with the board on, Tunde in the Factory team that handles "In production". */
async function busy() {
  const s = await shop();
  s.tunde = await join(s.bayo, s.company, 'Tunde', 'SALES');
  const staff = await staffOf(s.bayo, s.company);
  const setup = (await call(s.bayo, 'GET', `${s.path}/board/setup`)).body;
  await call(s.bayo, 'PUT', `${s.path}/board/setup`, {
    on: true, defaultOn: true, teams: [{ key: 'f', name: 'Factory', memberIds: [staff.find((p) => p.name === 'Tunde').id] }],
    stages: setup.stages.map((x) => ({ name: x.name, teamKey: x.name === 'In production' ? 'f' : null })),
  });
  s.make = async (who = s.ada, lines = [{ productId: s.panel, quantity: '2', price: '15000' }]) => {
    const made = await call(who, 'POST', `${s.path}/orders`, order(s, lines));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.id;
  };
  const b = (await call(s.bayo, 'GET', `${s.path}/board`)).body;
  s.stage = (name) => b.stages.find((x) => x.name === name).id;
  s.move = (who, o, from, to, reason) => call(who, 'POST', `${s.path}/board/orders/${o}/move`, { from: s.stage(from), to: s.stage(to), reason });
  return s;
}

test('Urgent notes reach the stage’s team and the owner, never the writer', async () => {
  const s = await busy();
  const o = await s.make();
  await s.move(s.ada, o, 'New order', 'Paid');
  await s.move(s.ada, o, 'Paid', 'In production');
  assert.deepEqual(await kinds(s, s.tunde), ['MOVED'], 'Factory hears that an order reached its stage');
  assert.match((await bell(s, s.tunde)).items[0].text, /^[A-Z]{2}-\d+ for Palmview Builders has reached In production \(Factory\)\.$/);
  assert.equal((await bell(s, s.tunde)).items[0].link, `board?order=${o}`);
  assert.deepEqual(await kinds(s, s.bayo), [], 'no team on the other stages, so nobody else hears about moves');

  assert.equal((await call(s.kemi, 'POST', `${s.path}/board/orders/${o}/notes`, { text: 'Customer is coming Friday.', urgent: true })).status, 201);
  assert.deepEqual(await kinds(s, s.tunde), ['URGENT', 'MOVED']);
  const owner = await bell(s, s.bayo);
  assert.deepEqual(owner.items.map((n) => [n.kind, n.who]), [['URGENT', 'Kemi']]);
  assert.match(owner.items[0].text, /^[A-Z]{2}-\d+ for Palmview Builders: Customer is coming Friday\.$/);
  assert.equal(owner.unread, 1);
  assert.deepEqual(await kinds(s, s.ada), [], 'Ada is not in the team');
  assert.deepEqual(await kinds(s, s.kemi), [], 'the writer does not get their own message');

  // An urgent note on an order whose stage has no team reaches everyone.
  const other = await s.make();
  await call(s.tunde, 'POST', `${s.path}/board/orders/${other}/notes`, { text: 'Call first', urgent: true });
  for (const who of [s.bayo, s.kemi, s.ada]) assert.equal((await kinds(s, who))[0], 'URGENT');
});

test('Each person can switch off "orders reaching my stage"; urgent ones still come', async () => {
  const s = await busy();
  assert.equal((await bell(s, s.tunde)).moves, true);
  assert.equal((await call(s.tunde, 'PATCH', `${s.path}/notifications/settings`, { moves: false })).status, 200);
  assert.equal((await bell(s, s.tunde)).moves, false);
  assert.equal((await bell(s, s.bayo)).moves, true, 'only his own choice changed');
  const o = await s.make();
  await s.move(s.bayo, o, 'New order', 'In production');
  assert.deepEqual(await kinds(s, s.tunde), []);
  await call(s.bayo, 'POST', `${s.path}/board/orders/${o}/notes`, { text: 'Now please', urgent: true });
  assert.deepEqual(await kinds(s, s.tunde), ['URGENT']);
  // Nobody can change another person's choice, even going around the backend.
  await assert.rejects(asRole(s.tunde.id, s.company, 'update app.memberships set notify_moves = false'));
});

test('Approvals go to the owner only; the person who took the order hears it was approved', async () => {
  const s = await busy();
  const waiting = await s.make(s.ada, [{ productId: s.panel, quantity: '2', price: '12000' }]);
  const owner = await bell(s, s.bayo);
  assert.deepEqual(owner.items.map((n) => n.kind), ['APPROVAL']);
  assert.match(owner.items[0].text, /needs your approval: discount above your limit$/);
  assert.equal(owner.items[0].link, `orders/${waiting}`);
  assert.deepEqual(await kinds(s, s.kemi), [], 'managers cannot approve, so they are not told');
  const revision = (await call(s.bayo, 'GET', `${s.path}/orders/${waiting}`)).body.order.revision;
  await call(s.bayo, 'POST', `${s.path}/orders/${waiting}/approve`, { revision });
  const ada = await bell(s, s.ada);
  assert.deepEqual(ada.items.map((n) => n.kind), ['APPROVED']);
  assert.match(ada.items[0].text, /^Your order [A-Z]{2}-\d+ for Palmview Builders was approved\./);
  // The owner's own orders never need approval, so nothing is sent.
  await s.make(s.bayo, [{ productId: s.panel, quantity: '2', price: '12000' }]);
  assert.equal((await bell(s, s.bayo)).items.length, 1);
});

test('Payments and deliveries reach the owner and managers', async () => {
  const s = await busy();
  const o = await s.make();
  const paid = await call(s.ada, 'POST', `${s.path}/payments`, {
    requestId: randomUUID(), customerId: s.palmview, orderId: o, amount: '10,000', method: 'TRANSFER', paidOn: today(), reference: '', note: '' });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  for (const who of [s.bayo, s.kemi]) {
    const n = (await bell(s, who)).items[0];
    assert.equal(n.kind, 'PAYMENT');
    assert.equal(n.text, '₦10,000 received from Palmview Builders by bank transfer (R-0001)');
    assert.equal(n.link, `payments/${paid.body.id}`);
  }
  assert.deepEqual(await kinds(s, s.ada), []);

  const d = await call(s.ada, 'POST', `${s.path}/deliveries`, { requestId: randomUUID(), orderId: o, driverName: 'Musa',
    driverPhone: '0802 222 3333', vehicle: 'KJA 123 XY', note: '', lines: [{ productId: s.panel, quantity: '2' }] });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  await call(s.ada, 'POST', `${s.path}/deliveries/${d.body.id}/confirm`, { receivedBy: 'Sade', note: '',
    lines: [{ productId: s.panel, arrived: '1', broken: '0', returned: '1' }] });
  const n = (await bell(s, s.kemi)).items[0];
  assert.equal(n.kind, 'DELIVERY');
  assert.match(n.text, /^WB-0001 for [A-Z]{2}-\d+, Palmview Builders: 1 piece Panel 100mm sent back$/);
});

test('Private to each person; marking read; another company sees nothing', async () => {
  const s = await busy();
  await s.make(s.ada, [{ productId: s.panel, quantity: '2', price: '12000' }]);
  await s.make(s.ada, [{ productId: s.panel, quantity: '3', price: '12000' }]);
  let count = (await call(s.bayo, 'GET', `${s.path}/notifications/count`)).body;
  assert.equal(count.unread, 2);
  assert.ok(Number(count.latest) > 0);
  assert.equal((await call(s.kemi, 'GET', `${s.path}/notifications/count`)).body.unread, 0);

  // Kemi cannot read or mark the owner's messages, even straight from the database.
  assert.equal((await asRole(s.kemi.id, s.company, 'select count(*)::int as n from app.notifications')).rows[0].n, 0);
  const mark = await asRole(s.kemi.id, s.company, 'update app.notifications set read_at = now() returning id');
  assert.equal(mark.rowCount, 0);
  await assert.rejects(asRole(s.kemi.id, s.company, `insert into app.notifications (company_id, membership_id, kind, actor_name, text, link)
    select company_id, id, 'URGENT', 'x', 'fake', 'orders/00000000-0000-0000-0000-000000000000' from app.memberships limit 1`));
  await assert.rejects(asRole(s.bayo.id, s.company, 'update app.notifications set text = $1', ['changed']), 'only read_at can change');

  const first = (await bell(s, s.bayo)).items[1];
  assert.equal((await call(s.bayo, 'POST', `${s.path}/notifications/read`, { ids: [Number(first.id)] })).body.unread, 1);
  assert.equal((await bell(s, s.bayo)).items[1].read, true);
  assert.equal((await call(s.bayo, 'POST', `${s.path}/notifications/read`, { all: true })).body.unread, 0);

  const stranger = await signUp('stranger');
  await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${s.path}/notifications`)).status, 404);
  assert.equal((await asRole(stranger.id, s.company, 'select count(*)::int as n from app.notifications')).rows[0].n, 0);
  // Someone who left stops getting messages: they are no longer in the company.
  assert.equal((await db.query('select count(*)::int as n from app.notifications where company_id = $1', [s.company])).rows[0].n, 2);
});
