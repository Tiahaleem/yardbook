// Shared by the order and payment tests: a small shop, and orders the way a person types them.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, join, newCompany, signUp } from './helpers.mjs';

// A company with three people, two products and two customers (one with credit, one who pays first).
export async function shop() {
  const bayo = await signUp('bayo');
  const company = await newCompany(bayo, `GreenFoam ${randomUUID().slice(0, 4)}`);
  const kemi = await join(bayo, company, 'Kemi', 'MANAGER');
  const ada = await join(bayo, company, 'Ada', 'SALES');
  const path = `/companies/${company}`;
  const add = async (name, price, inStore, extra = {}) => {
    const made = await call(bayo, 'POST', `${path}/products`, { requestId: randomUUID(), name, unit: 'piece', price, inStore, ...extra });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.id;
  };
  const panel = await add('Panel 100mm', '15000', '60');
  const sand = await add('Sharp sand', '45000', '', { unit: 'tonne', partAmounts: true, trackStock: false });
  const customer = async (name, creditLimit) => (await call(bayo, 'POST', `${path}/customers`,
    { requestId: randomUUID(), name, phone: '0803 555 0100', address: 'Plot 12, Admiralty Way', creditLimit })).body.id;
  const palmview = await customer('Palmview Builders', '500,000');
  const walkIn = await customer('Walk-in Buyer', '0');
  const sites = (await call(bayo, 'GET', `${path}/customers/${palmview}`)).body.sites;
  return { bayo, kemi, ada, company, path, panel, sand, palmview, walkIn, site: sites[0].id };
}

/** Works out the total the same way the order page does, so tests send what a person would have seen. */
export function total(lines, { discount = 0n, transport = 0n, vatBp = 750n } = {}) {
  const products = lines.reduce((sum, l) => sum + (BigInt(Math.round(Number(l.quantity) * 1000)) * BigInt(l.price) * 100n + 500n) / 1000n, 0n);
  const vat = ((products - discount * 100n) * vatBp + 5000n) / 10000n;
  return (products - discount * 100n + transport * 100n + vat).toString();
}
export const order = (s, lines, extra = {}) => ({
  requestId: randomUUID(), customerId: s.palmview, siteId: s.site, lines, discount: '0', transport: '0', note: '',
  expectedTotal: total(lines), ...extra,
});

