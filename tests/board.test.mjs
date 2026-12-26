import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asRole, call, db, join, newCompany, signUp, staffOf } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const line = (s, quantity = '2', price = '15000') => [{ productId: s.panel, quantity, price }];
const board = async (s, who = s.bayo) => (await call(who, 'GET', `${s.path}/board`)).body;
const stageOf = (b, orderId) => b.stages.find((st) => st.cards.some((c) => c.id === orderId))?.name ?? null;
const stageId = (b, name) => b.stages.find((st) => st.name === name).id;

/** A shop with the board on: five stages, a Factory team with Tunde in it handling "In production". */
async function boardShop() {
  const s = await shop();
  s.tunde = await join(s.bayo, s.company, 'Tunde', 'SALES');
  const staff = await staffOf(s.bayo, s.company);
  const tundeId = staff.find((p) => p.name === 'Tunde').id;
  const setup = (await call(s.kemi, 'GET', `${s.path}/board/setup`)).body;
  assert.equal(setup.firstTime, true);
  assert.deepEqual(setup.stages.map((x) => x.name), ['New order', 'Paid', 'In production', 'Ready to load', 'Dispatched']);
  const saved = await call(s.kemi, 'PUT', `${s.path}/board/setup`, {
    on: true, defaultOn: true,
    teams: [{ key: 'f', name: 'Factory', memberIds: [tundeId] }, { key: 'd', name: 'Drivers', memberIds: [] }],
    stages: setup.stages.map((x) => ({ name: x.name, teamKey: x.name === 'In production' ? 'f' : x.name === 'Dispatched' ? 'd' : null })),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  s.make = async (who = s.ada, extra = {}, lines = line(s)) => {
    const made = await call(who, 'POST', `${s.path}/orders`, order(s, lines, extra));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.id;
  };
  s.move = (who, orderId, from, to, reason) => call(who, 'POST', `${s.path}/board/orders/${orderId}/move`, { from, to, reason });
  return s;
}

test('Setting up: owner and managers only, names checked, and it stays private to the company', async () => {
  const s = await boardShop();
  assert.equal((await call(s.ada, 'GET', `${s.path}/board/setup`)).status, 403, 'sales staff cannot set up the board');
  assert.equal((await call(s.ada, 'PUT', `${s.path}/board/setup`, { on: false, defaultOn: true, teams: [], stages: [{ name: 'A' }, { name: 'B' }] })).status, 403);
  const stranger = await signUp('stranger');
  await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${s.path}/board`)).status, 404, 'another company cannot even see it exists');

  const b = await board(s, s.ada);
  assert.equal(b.on, true);
  assert.equal(b.canSetUp, false);
  assert.equal(b.stages.find((x) => x.name === 'In production').team, 'Factory');
  assert.equal(b.stages.find((x) => x.name === 'In production').canMove, false, 'Ada is not in the Factory team');
  assert.equal((await board(s, s.tunde)).stages.find((x) => x.name === 'In production').mine, true);

  const setup = (await call(s.bayo, 'GET', `${s.path}/board/setup`)).body;
  assert.equal(setup.firstTime, false);
  assert.ok(setup.staff.some((p) => p.name === 'Tunde'), 'staff names to pick team members from');
  const twice = await call(s.bayo, 'PUT', `${s.path}/board/setup`, { on: true, defaultOn: true, teams: [],
    stages: [{ name: 'Paid' }, { name: 'paid' }] });
  assert.equal(twice.status, 422);
  assert.ok(twice.body.fields['stages.1.name']);
  const one = await call(s.bayo, 'PUT', `${s.path}/board/setup`, { on: true, defaultOn: true, teams: [], stages: [{ name: 'Only' }] });
  assert.equal(one.status, 422, 'a board needs at least two stages');

  // Row rules: someone from another company sees none of this company's board, even asking the database directly.
  const stages = await asRole(stranger.id, s.company, 'select count(*)::int as n from app.board_stages');
  assert.equal(stages.rows[0].n, 0);
  const teams = await asRole(stranger.id, s.company, 'select count(*)::int as n from app.board_teams');
  assert.equal(teams.rows[0].n, 0);
  await assert.rejects(asRole(stranger.id, s.company, `insert into app.board_stages (company_id, name, position) values ($1, 'Sneaky', 9)`, [s.company]));
  // Sales staff cannot add stages by going around the backend either.
  await assert.rejects(asRole(s.ada.id, s.company, `insert into app.board_stages (company_id, name, position) values ($1, 'Mine', 9)`, [s.company]));
  // Nor can a manager change company settings other than the board.
  const vat = await asRole(s.kemi.id, s.company, 'update app.companies set vat_rate_bp = 0 where id = $1 returning id', [s.company]);
  assert.equal(vat.rowCount, 0);
});

test('New orders: on the board unless the person says no; orders waiting for approval wait off it', async () => {
  const s = await boardShop();
  const onIt = await s.make();
  const offIt = await s.make(s.ada, { onBoard: false });
  const waiting = await s.make(s.ada, {}, line(s, '2', '12000'));
  let b = await board(s);
  assert.equal(stageOf(b, onIt), 'New order');
  assert.equal(stageOf(b, offIt), null);
  assert.equal(stageOf(b, waiting), null, 'not shown until the owner approves it');
  assert.equal(b.waitingApproval, 1);
  const card = b.stages[0].cards.find((c) => c.id === onIt);
  assert.equal(card.customer, 'Palmview Builders');
  assert.equal(card.firstItem, 'Panel 100mm');
  assert.equal(card.firstQuantity, '2.000');
  assert.equal(card.firstUnit, 'piece');

  const one = (await call(s.bayo, 'GET', `${s.path}/orders/${waiting}`)).body;
  assert.equal((await call(s.bayo, 'POST', `${s.path}/orders/${waiting}/approve`, { revision: one.order.revision })).status, 200);
  b = await board(s);
  assert.equal(stageOf(b, waiting), 'New order', 'approved, so now it shows');

  // Put the other one on later, from its page; take it off again.
  assert.equal((await call(s.ada, 'POST', `${s.path}/board/orders/${offIt}/place`, { on: true })).status, 200);
  assert.equal(stageOf(await board(s), offIt), 'New order');
  assert.equal((await call(s.ada, 'POST', `${s.path}/board/orders/${offIt}/place`, { on: false })).status, 200);
  assert.equal(stageOf(await board(s), offIt), null);

  // The company can choose "only when staff choose".
  const setup = (await call(s.bayo, 'GET', `${s.path}/board/setup`)).body;
  await call(s.bayo, 'PUT', `${s.path}/board/setup`, { on: true, defaultOn: false,
    teams: setup.teams.map((t) => ({ ...t, key: t.id })), stages: setup.stages.map((x) => ({ id: x.id, name: x.name, teamKey: x.teamId })) });
  const quiet = await s.make();
  const asked = await s.make(s.ada, { onBoard: true });
  b = await board(s);
  assert.equal(stageOf(b, quiet), null);
  assert.equal(stageOf(b, asked), 'New order');
  const page = (await call(s.ada, 'GET', `${s.path}/orders/${asked}`)).body.order;
  assert.equal(page.boardStage, 'New order');
  assert.equal(page.boardOn, true);
});

test('Moving: by hand, forward, skipping, back with a reason, and only by the stage’s team', async () => {
  const s = await boardShop();
  const o = await s.make();
  let b = await board(s);
  const [neu, paid, prod, ready, sent] = ['New order', 'Paid', 'In production', 'Ready to load', 'Dispatched'].map((n) => stageId(b, n));

  assert.equal((await s.move(s.ada, o, neu, paid)).status, 200);
  assert.equal((await s.move(s.ada, o, paid, prod)).status, 200);
  b = await board(s);
  assert.equal(stageOf(b, o), 'In production');
  assert.equal(b.stages.find((x) => x.name === 'In production').cards[0].movedBy, 'Ada');

  // Ada is not in Factory, so she cannot move it out of In production. Tunde can; so can the owner.
  const blocked = await s.move(s.ada, o, prod, ready);
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.message, /another team/);
  // Going back needs a reason.
  const noReason = await s.move(s.tunde, o, prod, paid);
  assert.equal(noReason.status, 422);
  assert.ok(noReason.body.fields.reason);
  assert.equal((await s.move(s.tunde, o, prod, paid, 'Wrong thickness')).status, 200);
  assert.equal(stageOf(await board(s), o), 'Paid');
  // Someone moves it while another person still sees the old place.
  assert.equal((await s.move(s.bayo, o, paid, prod)).status, 200);
  const stale = await s.move(s.kemi, o, paid, ready);
  assert.equal(stale.status, 409);
  assert.match(stale.body.message, /already moved .* to In production/);
  // Skipping a stage is fine.
  assert.equal((await s.move(s.tunde, o, prod, sent)).status, 200);
  assert.equal(stageOf(await board(s), o), 'Dispatched');

  // Every move is kept in the order's story.
  const card = (await call(s.ada, 'GET', `${s.path}/board/orders/${o}`)).body;
  assert.equal(card.order.stage, 'Dispatched');
  assert.equal(card.order.team, 'Drivers');
  const moves = card.story.filter((e) => e.action === 'MOVED').map((e) => `${e.who}: ${e.details}`).reverse();
  assert.deepEqual(moves, ['Ada: to Paid', 'Ada: to In production', 'Tunde: back to Paid: Wrong thickness', 'Bayo: to In production', 'Tunde: to Dispatched']);
  assert.equal(card.can.move, false, 'Ada is not a driver');

  // In the last stage for more than 7 days, it leaves the board (it is still in Orders).
  await db.query(`update app.orders set board_since = now() - interval '8 days' where id = $1`, [o]);
  assert.equal(stageOf(await board(s), o), null);
  assert.equal((await call(s.ada, 'GET', `${s.path}/orders/${o}`)).status, 200);
});

test('Notes and urgent: everyone can write, urgent turns the card red until someone clears it', async () => {
  const s = await boardShop();
  const o = await s.make();
  const v0 = (await call(s.ada, 'GET', `${s.path}/board/version`)).body.version;
  assert.equal((await call(s.bayo, 'POST', `${s.path}/board/orders/${o}/notes`, { text: 'Customer is coming Friday. Do this first.', urgent: true })).status, 201);
  assert.equal((await call(s.tunde, 'POST', `${s.path}/board/orders/${o}/notes`, { text: 'Okay, started.' })).status, 201);
  const v1 = (await call(s.ada, 'GET', `${s.path}/board/version`)).body.version;
  assert.ok(BigInt(v1) > BigInt(v0), 'the board version moves, so open screens reload');

  let card = (await board(s, s.ada)).stages[0].cards.find((c) => c.id === o);
  assert.equal(card.urgent, true);
  assert.equal(card.notes, 2);
  assert.deepEqual(card.urgentNote, { text: 'Customer is coming Friday. Do this first.', by: 'Bayo' });
  const company = (await call(s.ada, 'GET', `/companies/${s.company}`)).body;
  assert.deepEqual(company.board, { on: true, defaultOn: true, urgent: 1 });

  const details = (await call(s.ada, 'GET', `${s.path}/board/orders/${o}`)).body;
  assert.deepEqual(details.notes.map((n) => [n.who, n.urgent]), [['Bayo', true], ['Tunde', false]]);
  assert.equal((await call(s.ada, 'POST', `${s.path}/board/orders/${o}/notes`, { text: '   ' })).status, 422);
  assert.equal((await call(s.ada, 'POST', `${s.path}/board/orders/${o}/notes`, { text: 'x'.repeat(501) })).status, 422);
  assert.equal((await call(s.tunde, 'POST', `${s.path}/board/orders/${o}/calm`)).status, 200);
  card = (await board(s, s.ada)).stages[0].cards.find((c) => c.id === o);
  assert.equal(card.urgent, false);

  // Notes cannot be changed or deleted, even directly in the database; another company cannot read them.
  const changed = await asRole(s.bayo.id, s.company, `update app.order_notes set text = 'edited' where order_id = $1`, [o]).catch((e) => e);
  assert.ok(changed instanceof Error);
  const stranger = await signUp('stranger');
  await newCompany(stranger, 'Other Co');
  assert.equal((await asRole(stranger.id, s.company, 'select count(*)::int as n from app.order_notes')).rows[0].n, 0);
  assert.equal((await call(stranger, 'POST', `${s.path}/board/orders/${o}/notes`, { text: 'Hi' })).status, 404);
});

test('Changing stages: renaming keeps orders, a stage with orders cannot be removed, cancelled orders leave', async () => {
  const s = await boardShop();
  const o = await s.make();
  const gone = await s.make();
  let setup = (await call(s.bayo, 'GET', `${s.path}/board/setup`)).body;
  assert.equal(setup.stages[0].orders, 2);
  const body = (stages, teams = setup.teams) => ({ on: true, defaultOn: true, teams: teams.map((t) => ({ ...t, key: t.id })), stages });
  const keep = setup.stages.map((x) => ({ id: x.id, name: x.name, teamKey: x.teamId }));

  const removeFirst = await call(s.bayo, 'PUT', `${s.path}/board/setup`, body(keep.slice(1)));
  assert.equal(removeFirst.status, 409);
  assert.match(removeFirst.body.message, /New order still has 2 orders/);

  const renamed = keep.map((x, i) => (i === 0 ? { ...x, name: 'Taken' } : x)).concat([{ name: 'Collected' }]);
  // Swap two names in one go, and remove the Drivers team: Dispatched then belongs to everyone.
  [renamed[3].name, renamed[4].name] = [renamed[4].name, renamed[3].name];
  const drivers = setup.teams.find((t) => t.name === 'Drivers').id;
  for (const x of renamed) if (x.teamKey === drivers) x.teamKey = null;
  const saved = await call(s.bayo, 'PUT', `${s.path}/board/setup`, body(renamed, setup.teams.filter((t) => t.name !== 'Drivers')));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  let b = await board(s);
  assert.deepEqual(b.stages.map((x) => x.name), ['Taken', 'Paid', 'In production', 'Dispatched', 'Ready to load', 'Collected']);
  assert.equal(stageOf(b, o), 'Taken');
  assert.equal(b.stages.find((x) => x.name === 'Dispatched').team, null);

  await call(s.ada, 'POST', `${s.path}/orders/${gone}/cancel`, { revision: 1, reason: 'Not needed' });
  b = await board(s);
  assert.equal(stageOf(b, gone), null, 'a cancelled order leaves the board');
  assert.equal((await call(s.ada, 'POST', `${s.path}/board/orders/${gone}/notes`, { text: 'Hi' })).status, 409);

  // Turning the board off hides it; orders keep their place for when it comes back.
  setup = (await call(s.bayo, 'GET', `${s.path}/board/setup`)).body;
  await call(s.bayo, 'PUT', `${s.path}/board/setup`, { ...body(setup.stages.map((x) => ({ id: x.id, name: x.name, teamKey: x.teamId }))), on: false });
  b = await board(s, s.ada);
  assert.equal(b.on, false);
  const company = (await call(s.ada, 'GET', `/companies/${s.company}`)).body;
  assert.equal(company.board.on, false);
  assert.equal(stageOf(b, o), 'Taken');
});
