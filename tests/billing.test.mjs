import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { TEST_API, TEST_AUTH, call, db, newCompany, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const DAY = 86_400_000;
const checkout = (s, plan, interval) => call(s.bayo, 'POST', `${s.path}/billing/checkout`, { plan, interval });
/** What the owner does on the Paystack page. */
const onPaystack = (reference, what = 'pay') => fetch(`${TEST_AUTH}/paystack/checkout/${reference}/${what}`, {
  method: 'POST', body: 'channel=card', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
async function buy(s, plan, interval) {
  const started = await checkout(s, plan, interval);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.match(started.body.url, /\/paystack\/checkout\/SB-/);
  await onPaystack(started.body.reference);
  const done = await call(s.bayo, 'POST', `${s.path}/billing/verify`, { reference: started.body.reference });
  assert.equal(done.body.result, 'PAID', JSON.stringify(done.body));
  return { ...done.body, reference: started.body.reference };
}
const billing = async (s) => (await call(s.bayo, 'GET', `${s.path}/billing`)).body;
const offerFor = (page, plan, interval) => page.offers.find((o) => o.plan === plan && o.interval === interval);
// Keep founding places free for these tests, whatever ran before.
const freePlaces = () => db.query('update app.companies set founding_until = null, founding_counted = false');

test('A new company starts a 14-day trial with room for 10 staff', async () => {
  const s = await shop();
  const { plan } = (await call(s.ada, 'GET', `/companies/${s.company}`)).body;
  assert.equal(plan.status, 'TRIAL');
  assert.equal(plan.daysLeft, 14);
  assert.equal(plan.staffLimit, 10);
  assert.equal(plan.staffUsed, 2);
  assert.equal((await call(s.kemi, 'GET', `${s.path}/billing`)).status, 403, 'only the owner sees billing');
  const stranger = await signUp('stranger');
  await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'GET', `${s.path}/billing`)).status, 404);
});

test('The owner is reminded of the founding offer while on trial; staff and paying companies are not', async () => {
  await freePlaces();
  const s = await shop();
  const info = async (who) => (await call(who, 'GET', `/companies/${s.company}`)).body;
  assert.deepEqual((await info(s.bayo)).founding, { left: 20 });
  assert.equal((await info(s.kemi)).founding, null);
  assert.equal((await info(s.ada)).founding, null);
  await buy(s, 'STARTER', 'MONTH');
  assert.equal((await info(s.bayo)).founding, null, 'already paying');
});

test('Paying for Starter at the founding price, and a second check changes nothing', async () => {
  await freePlaces();
  const s = await shop();
  const page = await billing(s);
  assert.equal(page.founding, true);
  assert.equal(offerFor(page, 'STARTER', 'MONTH').amountKobo, '750000', 'half of ₦15,000');
  assert.equal(offerFor(page, 'BUSINESS', 'YEAR').amountKobo, '17500000', 'half of ₦350,000');
  const paid = await buy(s, 'STARTER', 'MONTH');
  assert.equal(paid.status.status, 'ACTIVE');
  assert.equal(paid.status.plan, 'STARTER');
  const days = (Date.parse(paid.status.paidUntil) - Date.now()) / DAY;
  assert.ok(days > 27 && days < 32, `about a month (${days})`);
  const again = await call(s.bayo, 'POST', `${s.path}/billing/verify`, { reference: paid.reference });
  assert.equal(again.body.result, 'PAID');
  const periods = await db.query('select count(*)::int as n from app.plan_periods where company_id = $1', [s.company]);
  assert.equal(periods.rows[0].n, 1, 'paid once, one period');
  const after = await billing(s);
  assert.equal(after.payments.length, 1);
  assert.ok(after.status.foundingUntil, 'founding price kept for a year');
  assert.equal(after.foundingLeft, page.foundingLeft, 'a test-mode payment (sk_test_) uses up no founding place');
  const history = (await call(s.bayo, 'GET', `${s.path}/history`)).body.items ?? (await call(s.bayo, 'GET', `${s.path}/history`)).body;
  assert.ok(JSON.stringify(history).includes('PLAN_PAID'));
});

test('Cancelling on Paystack changes nothing', async () => {
  const s = await shop();
  const started = await checkout(s, 'BUSINESS', 'MONTH');
  await onPaystack(started.body.reference, 'cancel');
  const back = await call(s.bayo, 'POST', `${s.path}/billing/verify`, { reference: started.body.reference });
  assert.equal(back.body.result, 'NOT_PAID');
  assert.equal(back.body.status.status, 'TRIAL');
});

test('Moving up pays only the difference; renewing adds time after the paid time', async () => {
  await freePlaces();
  const s = await shop();
  const first = await buy(s, 'STARTER', 'MONTH');
  const up = offerFor(await billing(s), 'BUSINESS', 'MONTH');
  assert.equal(up.kind, 'UPGRADE');
  // Founding: ₦17,500 − ₦7,500 = ₦10,000 for a whole month, less for the days already used.
  assert.ok(Number(up.amountKobo) > 850000 && Number(up.amountKobo) <= 1000000, up.amountKobo);
  assert.equal(Number(up.amountKobo) % 100, 0, "whole naira");
  const moved = await buy(s, 'BUSINESS', 'MONTH');
  assert.equal(moved.status.plan, 'BUSINESS');
  assert.equal(moved.status.paidUntil, first.status.paidUntil, 'same end date');
  const renew = offerFor(await billing(s), 'BUSINESS', 'MONTH');
  assert.equal(renew.kind, 'RENEW');
  const longer = await buy(s, 'BUSINESS', 'MONTH');
  const extra = (Date.parse(longer.status.paidUntil) - Date.parse(first.status.paidUntil)) / DAY;
  assert.ok(extra > 27 && extra < 32, `another month (${extra})`);
});

test('Starter allows 2 staff; a smaller plan cannot be chosen with too many staff', async () => {
  await freePlaces();
  const s = await shop();
  const invite = (email) => call(s.bayo, 'POST', `${s.path}/invitations`, { name: 'Tobi', email, role: 'SALES' });
  await buy(s, 'STARTER', 'MONTH');
  const full = await invite(`tobi-${randomUUID().slice(0, 6)}@example.com`);
  assert.equal(full.status, 409);
  assert.equal(full.body.code, 'STAFF_LIMIT');
  const owner = await call(s.bayo, 'POST', `${s.path}/invitations`, { name: 'Partner', email: `p-${randomUUID().slice(0, 6)}@example.com`, role: 'OWNER' });
  assert.equal(owner.status, 201, 'another owner does not count as staff');

  const t = await shop();
  for (let i = 0; i < 3; i += 1) await call(t.bayo, 'POST', `${t.path}/invitations`, { name: `S${i}`, email: `s${i}-${randomUUID().slice(0, 6)}@example.com`, role: 'SALES' });
  const small = offerFor(await billing(t), 'STARTER', 'MONTH');
  assert.equal(small.allowed, false);
  assert.match(small.reason, /You have 5 staff/);
  assert.equal((await checkout(t, 'STARTER', 'MONTH')).status, 409);
});

test('When the trial ends with no plan, records stay but new orders and staff wait', async () => {
  const s = await shop();
  await db.query(`update app.companies set created_at = now() - interval '20 days' where id = $1`, [s.company]);
  const { plan } = (await call(s.ada, 'GET', `/companies/${s.company}`)).body;
  assert.equal(plan.status, 'ENDED');
  const lines = [{ productId: s.panel, quantity: '1', price: '15000' }];
  const blocked = await call(s.ada, 'POST', `${s.path}/orders`, order(s, lines));
  assert.equal(blocked.status, 402);
  assert.equal(blocked.body.code, 'PLAN_ENDED');
  assert.equal((await call(s.bayo, 'POST', `${s.path}/invitations`, { name: 'X', email: `x-${randomUUID().slice(0, 6)}@example.com`, role: 'SALES' })).status, 402);
  assert.equal((await call(s.ada, 'GET', `${s.path}/orders`)).status, 200, 'records can still be read');
  await buy(s, 'BUSINESS', 'MONTH');
  assert.equal((await call(s.ada, 'POST', `${s.path}/orders`, order(s, lines))).status, 201, 'back to work after paying');
});

test('Paystack webhooks: signed ones count, unsigned ones are refused', async () => {
  const s = await shop();
  const started = await checkout(s, 'ENTERPRISE', 'YEAR');
  await onPaystack(started.body.reference);
  const body = JSON.stringify({ event: 'charge.success', data: { reference: started.body.reference, amount: 1 } });
  const send = (headers) => fetch(`${TEST_API}/v1/paystack/webhook`, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });
  assert.equal((await send({})).status, 401);
  assert.equal((await send({ 'x-paystack-signature': 'ab'.repeat(64) })).status, 401);
  const t = Math.floor(Date.now() / 1000);
  const stale = createHmac('sha512', 'whsec_testsecret').update(`${t - 900}.${body}`).digest('hex');
  assert.equal((await send({ 'paystack-signature': `t=${t - 900},v1=key1:${stale}` })).status, 401, 'too old');
  const good = createHmac('sha512', 'whsec_testsecret').update(`${t}.${body}`).digest('hex');
  assert.equal((await send({ 'paystack-signature': `t=${t},v1=key1:${good}` })).status, 200);
  const { plan } = (await call(s.ada, 'GET', `/companies/${s.company}`)).body;
  assert.equal(plan.plan, 'ENTERPRISE', 'the real amount comes from Paystack, not the message');
  assert.equal(plan.staffLimit, null);
  // The older signature style, keyed with the secret key.
  const t2 = await shop();
  const second = await checkout(t2, 'STARTER', 'YEAR');
  await onPaystack(second.body.reference);
  const body2 = JSON.stringify({ event: 'charge.success', data: { reference: second.body.reference } });
  const legacy = createHmac('sha512', 'sk_test_demo').update(body2).digest('hex');
  const r = await fetch(`${TEST_API}/v1/paystack/webhook`, { method: 'POST', body: body2, headers: { 'content-type': 'application/json', 'x-paystack-signature': legacy } });
  assert.equal(r.status, 200);
  assert.equal((await call(t2.bayo, 'GET', `/companies/${t2.company}`)).body.plan.plan, 'STARTER');
});

test('A wrong amount is never accepted, and the founding offer stops after 20 companies', async () => {
  await freePlaces();
  const s = await shop();
  const started = await checkout(s, 'STARTER', 'MONTH');
  await onPaystack(started.body.reference);
  await db.query(`update app.billing_payments set amount_kobo = 100000 where reference = $1`, [started.body.reference]);
  const wrong = await call(s.bayo, 'POST', `${s.path}/billing/verify`, { reference: started.body.reference });
  assert.equal(wrong.status, 409);
  assert.equal((await call(s.ada, 'GET', `/companies/${s.company}`)).body.plan.status, 'TRIAL');

  // Make sure there are at least 20 companies to take the places, however many tests ran before.
  const filler = await signUp('filler');
  while ((await db.query('select count(*)::int as n from app.companies')).rows[0].n < 21) await newCompany(filler, 'Filler Co');
  await db.query(`update app.companies set founding_until = current_date + 365, founding_counted = true where id in (select id from app.companies order by created_at limit 20)`);
  const late = await shop();
  const page = await billing(late);
  assert.equal(page.foundingLeft, 0);
  assert.equal(page.founding, false);
  assert.equal(offerFor(page, 'STARTER', 'MONTH').amountKobo, '1500000', 'full price');
  await freePlaces();
});
