import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asRole, call, join, newCompany, signUp } from './helpers.mjs';

const product = (extra = {}) => ({ requestId: randomUUID(), name: 'EPS panel', spec: '50mm', unit: 'piece',
  price: '21,000', inStore: '30', alertAt: '15', ...extra });

async function team() {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, `GreenFoam ${randomUUID().slice(0, 4)}`);
  const kemi = await join(bayo, company, 'Kemi', 'MANAGER');
  const ada = await join(bayo, company, 'Ada', 'SALES');
  return { bayo, kemi, ada, company, path: `/companies/${company}` };
}

test('A manager adds a product with its starting stock, and everyone can see it', async () => {
  const { kemi, ada, path } = await team();
  const added = await call(kemi, 'POST', `${path}/products`, product());
  assert.equal(added.status, 201);
  const seen = await call(ada, 'GET', `${path}/products/${added.body.id}`);
  assert.equal(seen.body.product.priceKobo, '2100000');
  assert.equal(seen.body.product.inStore, '30.000');
  assert.equal(seen.body.moves[0].kind, 'OPENING');
  assert.equal(seen.body.moves[0].who, 'Kemi');
});

test('Sales staff can see products but cannot add, change or move stock', async () => {
  const { kemi, ada, path } = await team();
  const { body } = await call(kemi, 'POST', `${path}/products`, product());
  assert.equal((await call(ada, 'POST', `${path}/products`, product())).status, 403);
  assert.equal((await call(ada, 'POST', `${path}/products/${body.id}/stock`,
    { kind: 'ADDED', requestId: randomUUID(), quantity: '5' })).status, 403);
  assert.equal((await call(ada, 'PATCH', `${path}/products/${body.id}`, { ...product(), version: 1 })).status, 403);
});

test('Tapping "Save" twice makes one product; the same name and size cannot be added twice', async () => {
  const { kemi, path } = await team();
  const once = product();
  const results = await Promise.all(Array.from({ length: 5 }, () => call(kemi, 'POST', `${path}/products`, once)));
  assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
  const list = await call(kemi, 'GET', `${path}/products`);
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.items[0].inStore, '30.000', 'starting stock counted once');

  const again = await call(kemi, 'POST', `${path}/products`, product({ name: ' eps PANEL ', spec: '50MM' }));
  assert.equal(again.status, 409);
  assert.ok(again.body.fields.name);
  assert.equal((await call(kemi, 'POST', `${path}/products`, product({ spec: '75mm' }))).status, 201);
});

test('Stock in, a recount with a reason, and the count never goes wrong when two people act at once', async () => {
  const { bayo, kemi, path } = await team();
  const { body } = await call(kemi, 'POST', `${path}/products`, product({ inStore: '0' }));
  const stock = (who, change) => call(who, 'POST', `${path}/products/${body.id}/stock`, change);

  const adds = await Promise.all(Array.from({ length: 10 }, (_, i) => stock(i % 2 ? bayo : kemi,
    { kind: 'ADDED', requestId: randomUUID(), quantity: '7' })));
  assert.ok(adds.every((r) => r.status === 200));
  let view = (await call(kemi, 'GET', `${path}/products/${body.id}`)).body;
  assert.equal(view.product.inStore, '70.000');

  const retry = { kind: 'ADDED', requestId: randomUUID(), quantity: '1,000' };
  await Promise.all([stock(kemi, retry), stock(kemi, retry), stock(kemi, retry)]);
  view = (await call(kemi, 'GET', `${path}/products/${body.id}`)).body;
  assert.equal(view.product.inStore, '1070.000', 'the same delivery tapped three times counts once');

  const noReason = await stock(kemi, { kind: 'CORRECTED', requestId: randomUUID(), counted: '1066', expected: '1070', reason: '' });
  assert.equal(noReason.status, 422);
  const recountId = randomUUID();
  const recount = await stock(kemi, { kind: 'CORRECTED', requestId: recountId, counted: '1066', expected: '1070', reason: 'Broken' });
  assert.equal(recount.body.change, '-4.000');
  const again = await stock(kemi, { kind: 'CORRECTED', requestId: recountId, counted: '1066', expected: '1070', reason: 'Broken' });
  assert.equal(again.status, 200, 'sending the same correction again is not an error');
  assert.equal(again.body.after, '1066.000');
  const stale = await stock(bayo, { kind: 'CORRECTED', requestId: randomUUID(), counted: '1000', expected: '1070', reason: 'Recount' });
  assert.equal(stale.status, 409, 'a count made before the last change is refused');
  assert.equal(stale.body.code, 'STOCK_CHANGED');
});

test('Whole-number products refuse part amounts; part-amount products accept them', async () => {
  const { kemi, path } = await team();
  const half = await call(kemi, 'POST', `${path}/products`, product({ inStore: '2.5' }));
  assert.equal(half.status, 422);
  assert.ok(half.body.fields.inStore);
  const sand = await call(kemi, 'POST', `${path}/products`,
    product({ name: 'Sharp sand', spec: '', unit: 'tonne', partAmounts: true, inStore: '12.5', price: '9500' }));
  assert.equal(sand.status, 201);
  const add = await call(kemi, 'POST', `${path}/products/${sand.body.id}/stock`, { kind: 'ADDED', requestId: randomUUID(), quantity: '0.75' });
  assert.equal(add.body.after, '13.250');
  const panel = await call(kemi, 'POST', `${path}/products`, product());
  const bad = await call(kemi, 'POST', `${path}/products/${panel.body.id}/stock`, { kind: 'ADDED', requestId: randomUUID(), quantity: '1.5' });
  assert.equal(bad.body.code, 'WHOLE_NUMBERS');
  const view = (await call(kemi, 'GET', `${path}/products/${sand.body.id}`)).body;
  const off = await call(kemi, 'PATCH', `${path}/products/${sand.body.id}`,
    { ...product({ name: 'Sharp sand', spec: '', unit: 'tonne', partAmounts: false, price: '9500' }), version: view.product.version });
  assert.equal(off.body.code, 'PART_AMOUNTS', 'cannot switch to whole numbers while 13.25 tonnes are in store');
});

test('Low stock shows up, made-to-order products are not counted, and archived ones hide', async () => {
  const { kemi, path } = await team();
  const low = await call(kemi, 'POST', `${path}/products`, product({ name: 'Low one', inStore: '10', alertAt: '15' }));
  await call(kemi, 'POST', `${path}/products`, product({ name: 'Plenty', inStore: '100', alertAt: '15' }));
  const made = await call(kemi, 'POST', `${path}/products`, product({ name: 'Cut to size', trackStock: false, inStore: '50' }));
  assert.deepEqual((await call(kemi, 'GET', `${path}/products?show=low`)).body.items.map((p) => p.name), ['Low one']);
  const madeView = (await call(kemi, 'GET', `${path}/products/${made.body.id}`)).body;
  assert.equal(madeView.product.inStore, '0.000', 'stock typed for a made-to-order product is ignored');
  assert.equal((await call(kemi, 'POST', `${path}/products/${made.body.id}/stock`,
    { kind: 'ADDED', requestId: randomUUID(), quantity: '5' })).body.code, 'NOT_COUNTED');

  await call(kemi, 'POST', `${path}/products/${low.body.id}/archive`, { version: 1, archived: true });
  const names = (await call(kemi, 'GET', `${path}/products`)).body.items.map((p) => p.name);
  assert.ok(!names.includes('Low one'));
  assert.deepEqual((await call(kemi, 'GET', `${path}/products?show=archived`)).body.items.map((p) => p.name), ['Low one']);
  const stale = await call(kemi, 'POST', `${path}/products/${low.body.id}/archive`, { version: 1, archived: false });
  assert.equal(stale.status, 412, 'an old screen cannot undo a newer change');
});

test('Search finds products by name or size, and customers by name or phone', async () => {
  const { kemi, ada, path } = await team();
  await call(kemi, 'POST', `${path}/products`, product({ name: 'EPS panel', spec: '75mm' }));
  await call(kemi, 'POST', `${path}/products`, product({ name: 'Cement', spec: 'Dangote 50kg', unit: 'bag' }));
  assert.deepEqual((await call(ada, 'GET', `${path}/products?q=75`)).body.items.map((p) => p.spec), ['75mm']);
  assert.equal((await call(ada, 'GET', `${path}/products?q=${encodeURIComponent('%')}`)).body.items.length, 0, '% is searched as text');

  await call(ada, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Bolu Builders', phone: '0803 111 2222', address: '12 Admiralty Way, Lekki' });
  await call(ada, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Mr Tunde', phone: '0809 999 0000', address: 'Ikeja GRA' });
  assert.deepEqual((await call(ada, 'GET', `${path}/customers?q=bolu`)).body.items.map((c) => c.name), ['Bolu Builders']);
  const byPhone = (await call(ada, 'GET', `${path}/customers?q=${encodeURIComponent('08031112222')}`)).body.items;
  assert.deepEqual(byPhone.map((c) => c.name), ['Bolu Builders'], 'phone found even typed without spaces');
  assert.equal(byPhone[0].mainAddress, '12 Admiralty Way, Lekki');
});

test('Customers: anyone can add one; the first delivery place is saved; receiver defaults to the contact', async () => {
  const { ada, path } = await team();
  const added = await call(ada, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Bolu Builders', contactName: 'Mr Bolu',
    phone: '0803 111 2222', address: 'Plot 7, Ajah', landmark: 'Opposite the church' });
  assert.equal(added.status, 201);
  const view = (await call(ada, 'GET', `${path}/customers/${added.body.id}`)).body;
  assert.equal(view.sites.length, 1);
  assert.equal(view.sites[0].receiverName, 'Mr Bolu');
  assert.equal(view.sites[0].receiverPhone, '0803 111 2222');

  const missing = await call(ada, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'X', phone: '0803 111 2222',
    address: 'Somewhere', receiverIsContact: false });
  assert.equal(missing.status, 422);
  assert.ok(missing.body.fields.receiverName && missing.body.fields.receiverPhone);
});

test('Only the owner can give or change credit, even by calling the backend directly', async () => {
  const { bayo, kemi, ada, company, path } = await team();
  const byManager = await call(kemi, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Bolu', phone: '08031112222',
    address: 'Ajah', creditLimit: '500,000' });
  assert.equal(byManager.status, 403);
  const { body } = await call(ada, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Bolu', phone: '08031112222', address: 'Ajah' });
  assert.equal((await call(kemi, 'POST', `${path}/customers/${body.id}/credit`, { version: 1, creditLimit: '500000' })).status, 403);
  assert.equal((await call(bayo, 'POST', `${path}/customers/${body.id}/credit`, { version: 1, creditLimit: '₦500,000' })).status, 200);
  assert.equal((await call(ada, 'GET', `${path}/customers/${body.id}`)).body.customer.creditLimitKobo, '50000000');

  // Even with the backend skipped, the database refuses a manager raising credit.
  await assert.rejects(asRole(kemi.id, company,
    `update app.customers set credit_limit_kobo = 99999900 where id = $1`, [body.id]), /OWNER_ONLY_CREDIT/);
  // And a sales person editing contact details does not touch credit.
  assert.equal((await call(ada, 'PATCH', `${path}/customers/${body.id}`, { version: 2, name: 'Bolu Builders', phone: '08031112222' })).status, 200);
  assert.equal((await call(ada, 'GET', `${path}/customers/${body.id}`)).body.customer.creditLimitKobo, '50000000');
});

test('Delivery places can be added, changed and removed, but never the last one', async () => {
  const { ada, path } = await team();
  const { body } = await call(ada, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Bolu', phone: '08031112222', address: 'Ajah site' });
  const base = `${path}/customers/${body.id}/sites`;
  let sites = (await call(ada, 'GET', `${path}/customers/${body.id}`)).body.sites;
  assert.equal((await call(ada, 'POST', `${base}/${sites[0].id}/remove`, { version: 1 })).body.code, 'LAST_SITE');
  await call(ada, 'POST', base, { requestId: randomUUID(), address: 'Epe warehouse', receiverName: 'Musa', receiverPhone: '0701 222 3333' });
  sites = (await call(ada, 'GET', `${path}/customers/${body.id}`)).body.sites;
  // Two people remove the two places at the same moment: one must stay.
  await Promise.all(sites.map((s) => call(ada, 'POST', `${base}/${s.id}/remove`, { version: 1 })));
  assert.equal((await call(ada, 'GET', `${path}/customers/${body.id}`)).body.sites.length, 1);
});

test('Products and customers stay inside their company, and cannot be deleted or forced in', async () => {
  const { kemi, ada, company, path } = await team();
  const other = await team();
  const mine = await call(kemi, 'POST', `${path}/products`, product());
  const cust = await call(ada, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'Bolu', phone: '08031112222', address: 'Ajah' });

  assert.equal((await call(other.kemi, 'GET', `${other.path}/products/${mine.body.id}`)).status, 404);
  assert.equal((await call(other.kemi, 'GET', `${other.path}/customers/${cust.body.id}`)).status, 404);
  assert.equal((await call(other.kemi, 'GET', `${path}/products`)).status, 404, 'not a member of that company');
  assert.equal((await call(other.kemi, 'POST', `${other.path}/products/${mine.body.id}/stock`,
    { kind: 'ADDED', requestId: randomUUID(), quantity: '5' })).status, 404);

  const seen = await asRole(other.kemi.id, other.company, 'select count(*)::int as n from app.products where company_id = $1', [company]);
  assert.equal(seen.rows[0].n, 0);
  await assert.rejects(asRole(kemi.id, company, 'delete from app.products where id = $1', [mine.body.id]), /permission denied/);
  await assert.rejects(asRole(kemi.id, company, 'delete from app.stock_moves'), /permission denied/);
  await assert.rejects(asRole(kemi.id, company, 'update app.products set in_store = 9999 where id = $1', [mine.body.id]), /permission denied/);
  await assert.rejects(asRole(kemi.id, company, 'update app.stock_moves set change = 1'), /permission denied/);
  await assert.rejects(asRole(other.kemi.id, other.company,
    `insert into app.stock_moves (company_id, product_id, kind, change, happened_on, actor_id, actor_name, request_id)
     values ($1, $2, 'ADDED', 5, current_date, $3, 'x', gen_random_uuid())`, [company, mine.body.id, other.kemi.id]), /row-level security|NOT_ALLOWED/);
});

test('Every product, price and stock change is written in history for the owner', async () => {
  const { bayo, kemi, path } = await team();
  const { body } = await call(kemi, 'POST', `${path}/products`, product());
  await call(kemi, 'PATCH', `${path}/products/${body.id}`, { ...product({ price: '22,500' }), version: 1 });
  await call(kemi, 'POST', `${path}/products/${body.id}/stock`, { kind: 'ADDED', requestId: randomUUID(), quantity: '20' });
  const history = (await call(bayo, 'GET', `${path}/history`)).body.items.map((h) => h.details);
  assert.ok(history.some((d) => d === 'EPS panel, 50mm: ₦21,000 to ₦22,500'), JSON.stringify(history));
  assert.ok(history.some((d) => d === 'EPS panel, 50mm: 20 piece came in. Now 50'));
  assert.ok(history.some((d) => d === 'EPS panel, 50mm, ₦21,000 per piece. 30 in store'));
});

test('Wrong details are explained beside the right box', async () => {
  const { kemi, path } = await team();
  const bad = await call(kemi, 'POST', `${path}/products`, product({ name: '', price: 'abc', unit: '' }));
  assert.equal(bad.status, 422);
  assert.deepEqual(Object.keys(bad.body.fields).sort(), ['name', 'price', 'unit']);
  const zero = await call(kemi, 'POST', `${path}/products`, product({ price: '0' }));
  assert.ok(zero.body.fields.price);
  const future = await call(kemi, 'POST', `${path}/customers`, { requestId: randomUUID(), name: 'B', phone: 'abc', address: 'x', email: 'nope' });
  assert.deepEqual(Object.keys(future.body.fields).sort(), ['address', 'email', 'phone']);
});
