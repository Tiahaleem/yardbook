import { randomUUID } from 'node:crypto';
import { Body, Controller, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { CustomersController } from './customers.controller.js';
import { Database, type User } from './database.js';
import { DeliveriesController } from './deliveries.controller.js';
import { GoalsController, thisYearMonth } from './goals.controller.js';
import { OrdersController } from './orders.controller.js';
import { PaymentsController } from './payments.controller.js';
import { id, parse } from './problem.js';
import { ProductsController } from './products.controller.js';
import { lagosToday, lineTotal, vatOn } from './values.js';

const naira = (kobo: bigint) => `${kobo / 100n}.${String(kobo % 100n).padStart(2, '0')}`;

/**
 * Fills a new practice company with a small, believable yard: products, customers, and orders at
 * different stages (paid and delivered, part paid and on the way, waiting for payment). It goes
 * through the same code a person does, so every number and rule is exactly as in a real company.
 */
async function fill(database: Database, user: User, companyId: string) {
  const products = new ProductsController(database);
  const customers = new CustomersController(database);
  const orders = new OrdersController(database);
  const payments = new PaymentsController(database);
  const deliveries = new DeliveriesController(database);
  const r = () => randomUUID();

  const product = async (name: string, spec: string, unit: string, price: string, inStore: string, alertAt: string, extra = {}) =>
    (await products.create(user, companyId, { requestId: r(), name, spec, unit, price, inStore, alertAt, ...extra })).id;
  const eps50 = await product('EPS panel', '50 mm', 'piece', '2800', '600', '100');
  const eps75 = await product('EPS panel', '75 mm', 'piece', '3400', '400', '100');
  const eps100 = await product('EPS panel', '100 mm', 'piece', '4200', '180', '150');
  const cement = await product('Cement', '50 kg', 'bag', '9500', '300', '50');
  await product('Iron rod', '12 mm', 'length', '7500', '250', '50');
  const sand = await product('Sharp sand', '', 'tonne', '45000', '', '', { partAmounts: true, trackStock: false });

  const customer = async (name: string, contactName: string, phone: string, address: string, creditLimit: string) => {
    const made = (await customers.create(user, companyId, { requestId: r(), name, contactName, phone, email: '', address, landmark: '',
      receiverIsContact: true, creditLimit })).id;
    return { id: made, site: ((await customers.one(user, companyId, made)).sites as { id: string }[])[0]!.id };
  };
  const lekki = await customer('Lekki Homes Ltd', 'Mr Okafor', '0803 555 0100', 'Plot 12, Admiralty Way, Lekki', '10,000,000');
  const adeyemi = await customer('Adeyemi Builders', 'Tunde Adeyemi', '0805 555 0177', '4 Allen Avenue, Ikeja', '2,000,000');
  const bello = await customer('Mrs Bello', '', '0812 555 7788', '7 Oduduwa Street, Ikeja', '0');

  const settings = await database.asUser(user, companyId, async (db) =>
    (await db.query<{ vatOn: boolean; rate: number }>('select vat_on as "vatOn", vat_rate_bp as rate from app.companies where id = $1', [companyId])).rows[0]!);
  const order = async (who: { id: string; site: string }, lines: { productId: string; quantity: string; price: string }[]) => {
    const products = lines.reduce((sum, l) => sum + lineTotal(l.quantity, BigInt(l.price) * 100n), 0n);
    const total = products + (settings.vatOn ? vatOn(products, settings.rate) : 0n);
    const made = await orders.create(user, companyId, { requestId: r(), customerId: who.id, siteId: who.site, lines,
      discount: '0', transport: '0', note: '', expectedTotal: total.toString() });
    if ('status' in made && made.status === 'NEEDS_APPROVAL') await orders.approve(user, companyId, made.id, { revision: 1 });
    return { id: made.id, total };
  };
  const pay = (who: { id: string }, orderId: string, kobo: bigint, method: string, reference: string) =>
    payments.record(user, companyId, { requestId: r(), customerId: who.id, orderId, amount: naira(kobo), method, paidOn: lagosToday(), reference, note: '' });
  const load = async (orderId: string, lines: { productId: string; quantity: string }[]) =>
    (await deliveries.load(user, companyId, { requestId: r(), orderId, driverName: 'Musa Bello', driverPhone: '0802 555 3333',
      vehicle: 'KJA 123 XY', note: '', lines })).id;

  // 1. Paid in full and delivered.
  const first = await order(lekki, [{ productId: eps75, quantity: '300', price: '3400' }, { productId: cement, quantity: '40', price: '9500' }]);
  await pay(lekki, first.id, first.total, 'TRANSFER', 'GTB-SAMPLE-01');
  const sent = await load(first.id, [{ productId: eps75, quantity: '300' }, { productId: cement, quantity: '40' }]);
  await deliveries.confirm(user, companyId, sent, { receivedBy: 'Mr Okafor', note: '', lines: [
    { productId: eps75, arrived: '300', broken: '0', returned: '0' }, { productId: cement, arrived: '40', broken: '0', returned: '0' }] });

  // 2. Part paid, half of it on the way.
  const second = await order(adeyemi, [{ productId: eps50, quantity: '200', price: '2800' }, { productId: sand, quantity: '2.5', price: '45000' }]);
  await pay(adeyemi, second.id, 30_000_000n, 'CASH', '');
  await load(second.id, [{ productId: eps50, quantity: '100' }]);

  // 3. A customer who pays first, not paid yet. 4. Waiting to be sent.
  await order(bello, [{ productId: cement, quantity: '20', price: '9500' }]);
  await order(lekki, [{ productId: eps100, quantity: '50', price: '4200' }]);

  // 5. A goal for the year and for this month, so the dashboard shows how far the yard has come.
  const goals = new GoalsController(database);
  const { year, month } = thisYearMonth();
  await goals.set(user, companyId, { year, month: 0, amount: '20,000,000' });
  await goals.set(user, companyId, { year, month, amount: '5,000,000' });
}

@Controller('v1')
@UseGuards(SignedIn)
export class PracticeController {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Opens the person's practice company, making and filling it the first time. */
  @Post('practice')
  @HttpCode(200)
  async open(@CurrentUser() user: User, @Body() body: unknown) {
    const input = parse(z.object({ requestId: z.uuid(), yourName: z.string().trim().min(1).max(120).default('You') }), body);
    const made = await this.database.asUser(user, null, async (db) => {
      const had = (await db.query<{ id: string }>(
        `select c.id from app.memberships m join app.companies c on c.id = m.company_id
         where m.user_id = $1 and m.active and c.practice and c.removed_at is null`, [user.id])).rows[0];
      if (had) return { id: had.id, fresh: false };
      const { rows } = await db.query<{ id: string }>('select app.create_practice_company($1, $2, $3) as id', [input.requestId, input.yourName, user.email]);
      return { id: rows[0]!.id, fresh: true };
    });
    if (made.fresh) {
      // If something goes wrong halfway, the practice company still opens with what was made.
      try { await fill(this.database, user, made.id); } catch (error) { console.warn('Practice company not fully filled:', error); }
    }
    return { id: made.id };
  }

  /** Closes the practice company for good. The person's real companies are not touched. */
  @Post('companies/:companyId/practice/remove')
  @HttpCode(200)
  remove(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db) => {
      await db.query('select app.remove_practice_company($1)', [companyId]);
      return { removed: true };
    });
  }
}
