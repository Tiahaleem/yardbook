import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, db } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const year = Number(today().slice(0, 4));
const month = Number(today().slice(5, 7));

test('Goals: the owner sets them, payments move them forward, milestones are told once', async () => {
  const s = await shop();
  const goals = (who, y = year) => call(who, 'GET', `${s.path}/goals?year=${y}`);
  const set = (who, body) => call(who, 'PUT', `${s.path}/goals`, body);
  const goalMessages = async (who) => (await call(who, 'GET', `${s.path}/notifications`)).body.items.filter((n) => n.kind === 'GOAL');

  // Nothing set yet. The owner and managers see goals, sales staff do not.
  let g = (await goals(s.bayo)).body;
  assert.equal(g.year, year);
  assert.equal(g.measure, 'RECEIVED');
  assert.equal(g.yearly.goalKobo, null);
  assert.equal(g.canEdit, true);
  assert.equal(g.months.length, 12);
  assert.equal((await goals(s.kemi)).body.canEdit, false);
  assert.equal((await goals(s.ada)).body.code, 'GOALS_HIDDEN');

  // Only the owner sets goals; bad amounts and years are refused.
  assert.equal((await set(s.kemi, { year, month: 0, amount: '100,000' })).status, 403);
  assert.equal((await set(s.bayo, { year, month: 0, amount: 'lots' })).status, 422);
  assert.equal((await set(s.bayo, { year: 1999, month: 0, amount: '100,000' })).status, 422);
  assert.equal((await set(s.bayo, { year, month: 0, amount: '100,000' })).status, 200);
  assert.equal((await goals(s.bayo)).body.yearly.goalKobo, '10000000');

  // A payment of ₦30,000 passes 25%: owner and manager hear, sales staff do not (they cannot see goals).
  const o = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '10', price: '15000' }]))).body;
  const pay = (who, amount) => call(who, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.palmview, orderId: o.id,
    amount, method: 'CASH', paidOn: today(), reference: '', note: '' });
  assert.equal((await pay(s.ada, '30,000')).status, 201);
  let bayo = await goalMessages(s.bayo);
  assert.deepEqual(bayo.map((n) => n.text), [`🎯 A quarter of the way: ₦30,000 of your ₦100,000 goal for ${year}.`]);
  assert.equal(bayo[0].link, `goals?year=${year}`);
  assert.equal(bayo[0].who, 'Ada');
  assert.equal((await goalMessages(s.kemi)).length, 1);
  assert.equal((await goalMessages(s.ada)).length, 0);

  // ₦50,000 more passes 50% and 75% at once: one message, for the highest.
  await pay(s.bayo, '50,000');
  bayo = await goalMessages(s.bayo);
  assert.equal(bayo.length, 2, 'the owner hears even though he recorded it');
  assert.equal(bayo[0].text, `🔥 75% of the way: ₦80,000 of your ₦100,000 goal for ${year}.`);
  g = (await goals(s.bayo)).body;
  assert.equal(g.yearly.doneKobo, '8000000');
  assert.deepEqual(g.yearly.milestones, [25, 50, 75]);
  assert.equal(g.months[month - 1].doneKobo, '8000000');
  assert.deepEqual(g.best, { month, doneKobo: '8000000' });
  if (month < 12) assert.equal(g.months[11].future, true);

  // A month's goal already passed when set: recorded quietly, no message.
  await set(s.bayo, { year, month, amount: '80,000' });
  g = (await goals(s.bayo)).body;
  assert.equal(g.months[month - 1].reached, true);
  assert.equal((await goalMessages(s.bayo)).length, 2);

  // Raising the year's goal starts its milestones again from where things stand (8% now).
  await set(s.bayo, { year, month: 0, amount: '1,000,000' });
  assert.deepEqual((await goals(s.bayo)).body.yearly.milestones, []);

  // Counting sales instead: approved orders this year.
  assert.equal((await call(s.kemi, 'PATCH', `${s.path}/goals/settings`, { measure: 'SALES' })).status, 403);
  assert.equal((await call(s.bayo, 'PATCH', `${s.path}/goals/settings`, { measure: 'SALES' })).status, 200);
  g = (await goals(s.bayo)).body;
  assert.equal(g.measure, 'SALES');
  const sales = await db.query(`select coalesce(sum(total_kobo), 0)::text as k from app.orders where company_id = $1 and status = 'CONFIRMED'`, [s.company]);
  assert.equal(g.yearly.doneKobo, sales.rows[0].k);

  // Letting sales staff see goals.
  await call(s.bayo, 'PATCH', `${s.path}/goals/settings`, { forStaff: true });
  assert.equal((await goals(s.ada)).status, 200);
  assert.equal((await goals(s.ada)).body.canEdit, false);
  assert.equal((await call(s.ada, 'GET', `/companies/${s.company}`)).body.company.goalForStaff, true);

  // Removing a goal, and History.
  await set(s.bayo, { year, month: 0, amount: '' });
  assert.equal((await goals(s.bayo)).body.yearly.goalKobo, null);
  const history = (await db.query(`select action, details from app.history where company_id = $1 and action like 'GOAL%' order by id`, [s.company])).rows;
  assert.deepEqual(history.map((h) => h.action), ['GOAL_SET', 'GOAL_SET', 'GOAL_SET', 'GOAL_SETTINGS', 'GOAL_SETTINGS', 'GOAL_REMOVED']);
  assert.match(history[2].details, /^Set the \d{4} goal to ₦1,000,000 \(was ₦100,000\)$/);

  // Past years stay; another year starts empty.
  assert.equal((await goals(s.bayo, year - 1)).body.yearly.goalKobo, null);

  // In the database itself: when hidden, sales staff cannot read goals, and only the owner can write them.
  await call(s.bayo, 'PATCH', `${s.path}/goals/settings`, { forStaff: false });
  assert.equal((await asRole(s.ada.id, s.company, 'select count(*)::int as n from app.goals')).rows[0].n, 0);
  await assert.rejects(asRole(s.kemi.id, s.company, `insert into app.goals (company_id, year, month, amount_kobo, set_by_name) values ($1, 2031, 0, 100, 'K')`, [s.company]), /row-level/);
});
