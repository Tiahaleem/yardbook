import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, db, newCompany, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const settings = (orderPrefix) => ({ name: 'GreenFoam', phone: '080 0000 0000', address: '', vatOn: true, vatRateBp: '7.5',
  discountLimitBp: '5', creditApproval: true, payDays: 14, ...(orderPrefix === undefined ? {} : { orderPrefix }) });

test('Each company starts with its own letters', async () => {
  const owner = await signUp('letters');
  const cases = [['Leemtech', 'LE'], ['GreenFoam Panels', 'GP'], ['Davok Aqua Guard Ltd', 'DA'], ['  sky  bridge  ', 'SB'], ['123', 'YB'], ['X 1', 'YB']];
  for (const [name, letters] of cases) {
    const companyId = await newCompany(owner, name);
    assert.equal((await call(owner, 'GET', `/companies/${companyId}`)).body.company.orderPrefix, letters, name);
  }
});

test('The owner changes the letters; order numbers, search and messages follow', async () => {
  const s = await shop();
  const made = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '2', price: '15000' }]))).body;
  const number = (await call(s.ada, 'GET', `${s.path}/orders/${made.id}`)).body.order.number;

  const bad = await call(s.bayo, 'PATCH', `${s.path}/settings`, settings('L1'));
  assert.equal(bad.status, 422);
  assert.equal(bad.body.fields.orderPrefix, 'Use 2 to 4 letters, such as LE.');
  assert.equal((await call(s.kemi, 'PATCH', `${s.path}/settings`, settings('KM'))).status, 403, 'only the owner');
  assert.equal((await call(s.bayo, 'PATCH', `${s.path}/settings`, settings(' lmt '))).status, 200);
  assert.equal((await call(s.ada, 'GET', `/companies/${s.company}`)).body.company.orderPrefix, 'LMT');
  // Saving settings without the letters leaves them alone.
  assert.equal((await call(s.bayo, 'PATCH', `${s.path}/settings`, settings())).status, 200);
  assert.equal((await call(s.ada, 'GET', `/companies/${s.company}`)).body.company.orderPrefix, 'LMT');

  for (const q of [`LMT-${number}`, `lmt${number}`, String(number), `YB-${number}`]) {
    const found = (await call(s.ada, 'GET', `${s.path}/orders?q=${encodeURIComponent(q)}`)).body.items.map((o) => o.id);
    assert.deepEqual(found, [made.id], q);
  }
  const cancel = await call(s.ada, 'POST', `${s.path}/orders/${made.id}/cancel`, { revision: 1, reason: 'Test' });
  assert.equal(cancel.status, 200);
  const history = (await db.query(`select details from app.history where company_id = $1 and action = 'ORDER_CANCELLED'`, [s.company])).rows;
  assert.match(history[0].details, new RegExp(`^LMT-${number} for Palmview Builders`));
  const changed = (await db.query(`select details from app.history where company_id = $1 and action = 'SETTINGS_CHANGED'`, [s.company])).rows;
  assert.ok(changed.some((h) => h.details.includes('order numbers now start with LMT-')));
});
