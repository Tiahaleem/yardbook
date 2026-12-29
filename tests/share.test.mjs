import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { asRole, call, db, newCompany, signUp } from './helpers.mjs';
import { order, shop } from './shop.mjs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const open = (token) => call(null, 'POST', '/shared', { token });

test('A customer link opens one invoice, receipt or waybill (or the invoice and waybill together), with no account, until it is switched off', async () => {
  const s = await shop();
  const made = (await call(s.ada, 'POST', `${s.path}/orders`, order(s, [{ productId: s.panel, quantity: '2', price: '15000' }]))).body;
  const view = (await call(s.ada, 'GET', `${s.path}/orders/${made.id}`)).body;

  // Making the link twice gives the same link, and History shows it once.
  const first = await call(s.ada, 'POST', `${s.path}/links`, { kind: 'INVOICE', id: made.id });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const token = first.body.link.token;
  assert.match(token, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(first.body.link.createdBy, 'Ada');
  assert.equal((await call(s.kemi, 'POST', `${s.path}/links`, { kind: 'INVOICE', id: made.id })).body.link.token, token);
  const lines = async (action) => (await db.query('select details from app.history where company_id = $1 and action = $2', [s.company, action])).rows;
  assert.equal((await lines('LINK_MADE')).length, 1, 'one history line');
  assert.match((await lines('LINK_MADE'))[0].details, new RegExp(`^Customer link for invoice [A-Z]{2,4}-${view.order.number}$`));

  // No account: the invoice, exactly as printed.
  const invoice = await open(token);
  assert.equal(invoice.status, 200, JSON.stringify(invoice.body));
  assert.equal(invoice.body.kind, 'INVOICE');
  assert.match(invoice.body.prefix, /^[A-Z]{2,4}$/);
  assert.equal(invoice.body.order.number, view.order.number);
  assert.equal(invoice.body.order.totalKobo, view.order.totalKobo);
  assert.equal(invoice.body.order.owedKobo, view.order.owedKobo);
  assert.equal(invoice.body.customer.name, 'Palmview Builders');
  assert.deepEqual(invoice.body.lines.map((l) => [l.name, l.quantity, l.priceKobo]), view.lines.map((l) => [l.name, l.quantity, l.priceKobo]));
  // Nothing from inside the company: no notes, who took it, history, stock or credit.
  for (const secret of ['note', 'takenBy', 'approvalReasons', 'events', 'creditLimitKobo', 'inStore', 'mine']) {
    assert.ok(!JSON.stringify(invoice.body).includes(`"${secret}"`), secret);
  }

  // Staff can see that it was opened.
  const seen = (await call(s.ada, 'GET', `${s.path}/links?kind=INVOICE&id=${made.id}`)).body.link;
  assert.equal(seen.opens, 1);
  assert.ok(seen.lastOpenedAt);

  // A receipt and a waybill.
  const paid = (await call(s.ada, 'POST', `${s.path}/payments`, { requestId: randomUUID(), customerId: s.palmview, orderId: made.id,
    amount: '10,000', method: 'TRANSFER', paidOn: today(), reference: 'GTB-1', note: '' })).body;
  const receiptView = (await call(s.ada, 'GET', `${s.path}/payments/${paid.id}`)).body;
  const receiptLink = (await call(s.ada, 'POST', `${s.path}/links`, { kind: 'RECEIPT', id: paid.id })).body.link.token;
  const receipt = (await open(receiptLink)).body;
  assert.equal(receipt.kind, 'RECEIPT');
  assert.equal(receipt.payment.amountKobo, '1000000');
  assert.equal(receipt.balanceAfterKobo, receiptView.balanceAfterKobo);
  assert.deepEqual(receipt.parts.map((p) => p.owedKobo), receiptView.parts.map((p) => p.owedKobo));

  const sent = (await call(s.ada, 'POST', `${s.path}/deliveries`, { requestId: randomUUID(), orderId: made.id, driverName: 'Musa Bello',
    driverPhone: '0802 222 3333', vehicle: 'KJA 123 XY', note: '', lines: [{ productId: s.panel, quantity: '2' }] })).body;
  const note = (await open((await call(s.ada, 'POST', `${s.path}/links`, { kind: 'DELIVERY', id: sent.id })).body.link.token)).body;
  assert.equal(note.kind, 'DELIVERY');
  assert.equal(note.delivery.driverName, 'Musa Bello');
  assert.equal(note.delivery.orderNumber, view.order.number);
  assert.deepEqual(note.lines.map((l) => l.loaded), ['2.000']);

  // The invoice and the waybill together: one link that opens both, for the order the delivery belongs to.
  const bothLink = (await call(s.bayo, 'POST', `${s.path}/links`, { kind: 'DELIVERY_INVOICE', id: sent.id })).body.link.token;
  assert.notEqual(bothLink, (await call(s.ada, 'GET', `${s.path}/links?kind=DELIVERY&id=${sent.id}`)).body.link.token, 'its own link');
  const both = (await open(bothLink)).body;
  assert.equal(both.kind, 'DELIVERY_INVOICE');
  assert.equal(both.delivery.vehicle, 'KJA 123 XY');
  assert.deepEqual(both.lines.map((l) => l.loaded), ['2.000']);
  assert.equal(both.invoice.order.number, view.order.number);
  assert.equal(both.invoice.order.totalKobo, view.order.totalKobo);
  assert.equal(both.invoice.order.paidKobo, '1000000', 'the invoice shows the payment made since');
  assert.ok(!JSON.stringify(both).includes('"takenBy"'));
  assert.ok((await lines('LINK_MADE')).some((l) => /^Customer link for invoice and waybill WB-\d{4}$/.test(l.details)));
  // An order is not a delivery: the combined link needs the delivery.
  assert.equal((await call(s.ada, 'POST', `${s.path}/links`, { kind: 'DELIVERY_INVOICE', id: made.id })).status, 404);

  // Switched off: the old link stops working, and a new one is different.
  assert.equal((await call(s.ada, 'POST', `${s.path}/links/stop`, { kind: 'INVOICE', id: made.id })).status, 200);
  const gone = await open(token);
  assert.equal(gone.status, 404);
  assert.equal(gone.body.code, 'LINK_GONE');
  assert.equal((await call(s.ada, 'GET', `${s.path}/links?kind=INVOICE&id=${made.id}`)).body.link, null);
  const again = (await call(s.ada, 'POST', `${s.path}/links`, { kind: 'INVOICE', id: made.id })).body.link.token;
  assert.notEqual(again, token);
  assert.equal((await open(again)).status, 200);
  assert.equal((await open(token)).status, 404, 'the old one stays off');
  assert.equal((await lines('LINK_STOPPED')).length, 1);

  // Made-up or broken codes find nothing.
  for (const bad of [randomBytes(18).toString('base64url'), 'short', `${token}x`, 42, null]) {
    assert.equal((await open(bad)).status, 404, String(bad));
  }

  // Another company cannot make a link to this order, even from inside its own company.
  const stranger = await signUp('stranger');
  const other = await newCompany(stranger, 'Other Co');
  assert.equal((await call(stranger, 'POST', `${s.path}/links`, { kind: 'INVOICE', id: made.id })).status, 404);
  assert.equal((await call(stranger, 'POST', `/companies/${other}/links`, { kind: 'INVOICE', id: made.id })).status, 404);
  assert.equal((await call(stranger, 'POST', `/companies/${other}/links`, { kind: 'RECEIPT', id: made.id })).status, 404);

  // In the database itself: the document builders cannot be called directly, links of another company
  // are invisible, and the code of a link can never be changed.
  await assert.rejects(asRole(stranger.id, other, 'select app.share_invoice($1, $2)', [s.company, made.id]), /permission denied/);
  assert.equal((await asRole(stranger.id, other, 'select count(*)::int as n from app.share_links')).rows[0].n, 0);
  await assert.rejects(asRole(s.bayo.id, s.company, `update app.share_links set token = 'aaaaaaaaaaaaaaaaaaaaaaaa'`), /permission denied/);
  await assert.rejects(asRole(s.bayo.id, s.company, `update app.share_links set stopped_at = null`), /permission denied|row-level/);
});
