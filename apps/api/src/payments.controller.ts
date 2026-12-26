import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Me, type Role, type User } from './database.js';
import { checkGoals } from './goals.controller.js';
import { notify } from './notifications.js';
import { Problem, id, notFound, parse } from './problem.js';
import { lagosToday, naira, optionalText, receiptNo, showMoney } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const METHODS = ['CASH', 'TRANSFER', 'POS', 'CHEQUE', 'OTHER'] as const;
export const methodName: Record<string, string> = { CASH: 'Cash', TRANSFER: 'Bank transfer', POS: 'POS', CHEQUE: 'Cheque', OTHER: 'Other' };

const newPayment = z.object({
  requestId: z.uuid(),
  customerId: z.uuid('Choose a customer.'),
  // One order, or empty to spread the money over their oldest unpaid orders first.
  orderId: z.uuid().nullable().default(null),
  amount: naira('Enter the amount paid, such as 150000.'),
  method: z.enum(METHODS, 'Choose how they paid.'),
  paidOn: z.iso.date('Choose the date they paid.'),
  reference: optionalText(80),
  note: optionalText(300),
});
const check = (fields: Record<string, string>) => {
  if (Object.keys(fields).length) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', fields);
};

@Controller('v1/companies/:companyId/payments')
@UseGuards(SignedIn)
export class PaymentsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  list(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('method') method?: string, @Query('q') q?: string,
    @Query('before') before?: string) {
    const how = METHODS.includes(method as never) ? method! : null;
    const text = typeof q === 'string' ? q.trim().slice(0, 80) : '';
    const number = /^(r-?)?\d{1,9}$/i.test(text) ? Number(text.replace(/\D/g, '')) : null;
    const from = before && /^\d{1,9}$/.test(before) ? Number(before) : null;
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const { rows } = await db.query(
        `select p.id, p.number, p.amount_kobo::text as "amountKobo", p.method, p.paid_on::text as "paidOn", p.reference,
           p.recorded_by_name as "recordedBy", p.reversed_at is not null as reversed, c.id as "customerId", c.name as customer,
           (select array_agg(o.number order by o.number) from app.payment_parts pp join app.orders o on o.company_id = pp.company_id
              and o.id = pp.order_id where pp.company_id = p.company_id and pp.payment_id = p.id) as orders
         from app.payments p join app.customers c on c.company_id = p.company_id and c.id = p.customer_id
         where p.company_id = $1 and ($2::app.pay_method is null or p.method = $2)
           and ($3::text = '' or c.name ilike '%' || $3 || '%' or p.number = $4 or p.reference ilike '%' || $3 || '%')
           and ($5::int is null or p.number < $5)
         order by p.number desc limit 51`,
        [companyId, how, text.replace(/[\\%_]/g, (c) => `\\${c}`), number, from]);
      const summary = (await db.query(
        `select coalesce(sum(amount_kobo) filter (where paid_on = $2::date), 0)::text as "todayKobo",
                coalesce(sum(amount_kobo) filter (where paid_on >= date_trunc('month', $2::date)), 0)::text as "monthKobo",
                coalesce(sum(amount_kobo) filter (where paid_on >= date_trunc('month', $2::date) and method = 'CASH'), 0)::text as "cashKobo",
                coalesce(sum(amount_kobo) filter (where paid_on >= date_trunc('month', $2::date) and method = 'TRANSFER'), 0)::text as "transferKobo",
                coalesce(sum(amount_kobo) filter (where paid_on >= date_trunc('month', $2::date) and method = 'POS'), 0)::text as "posKobo",
                coalesce(sum(amount_kobo) filter (where paid_on >= date_trunc('month', $2::date) and method in ('CHEQUE', 'OTHER')), 0)::text as "otherKobo",
                count(*) filter (where paid_on >= date_trunc('month', $2::date))::int as "monthCount"
         from app.payments where company_id = $1 and reversed_at is null`, [companyId, lagosToday()])).rows[0];
      const owed = (await db.query(
        `select coalesce(sum(total_kobo - paid_kobo), 0)::text as "owedKobo",
                coalesce(sum(total_kobo - paid_kobo) filter (where due_on < $2::date), 0)::text as "lateKobo",
                count(distinct customer_id) filter (where due_on < $2::date)::int as "lateCustomers"
         from app.orders where company_id = $1 and status <> 'CANCELLED' and paid_kobo < total_kobo`, [companyId, lagosToday()])).rows[0];
      return { items: rows.slice(0, 50), more: rows.length > 50, summary: { ...summary, ...owed } };
    });
  }

  /** What a customer still owes, order by order, oldest first. Used by the "Record payment" page. */
  @Get('owed/:customerId')
  owed(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const customer = (await db.query('select id, name, phone, credit_limit_kobo::text as "creditLimitKobo" from app.customers where company_id = $1 and id = $2',
        [companyId, id(customerId)])).rows[0];
      if (!customer) throw notFound();
      const orders = (await db.query(
        `select id, number, created_at as "createdAt", due_on::text as "dueOn", total_kobo::text as "totalKobo",
           paid_kobo::text as "paidKobo", (total_kobo - paid_kobo)::text as "owedKobo", status
         from app.orders where company_id = $1 and customer_id = $2 and status <> 'CANCELLED' and paid_kobo < total_kobo
         order by due_on, number`, [companyId, customerId])).rows;
      return { customer, orders, today: lagosToday() };
    });
  }

  @Post()
  async record(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(newPayment, body);
    if (input.paidOn > lagosToday()) check({ paidOn: 'The date cannot be in the future.' });
    if (input.paidOn < '2000-01-01') check({ paidOn: 'Check the date.' });
    try {
      return await this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
        const again = await db.query('select id from app.payments where company_id = $1 and request_id = $2', [companyId, input.requestId]);
        if (again.rows[0]) return { id: again.rows[0].id as string };

        // Lock the customer's unpaid orders so two people recording at once take turns.
        const customer = (await db.query('select name from app.customers where company_id = $1 and id = $2 for update',
          [companyId, input.customerId])).rows[0] as { name: string } | undefined;
        if (!customer) check({ customerId: 'We could not find this customer. Choose again.' });
        const open = (await db.query<{ id: string; number: number; owed: string }>(
          `select id, number, (total_kobo - paid_kobo)::text as owed from app.orders
           where company_id = $1 and customer_id = $2 and status <> 'CANCELLED' and paid_kobo < total_kobo
             and ($3::uuid is null or id = $3)
           order by due_on, number for update`, [companyId, input.customerId, input.orderId])).rows;
        if (input.orderId && !open[0]) {
          throw new Problem(409, 'NOTHING_OWED', 'This order is already fully paid, or it was cancelled.');
        }
        const owed = open.reduce((sum, o) => sum + BigInt(o.owed), 0n);
        let left = BigInt(input.amount);
        if (owed === 0n) throw new Problem(409, 'NOTHING_OWED', `${customer!.name} does not owe anything right now.`);
        if (left > owed) {
          check({ amount: `That is more than ${input.orderId ? 'this order' : customer!.name} owes (${showMoney(owed)}).` });
        }

        const number = (await db.query('select app.take_receipt_number($1) as n', [companyId])).rows[0].n as number;
        const paymentId = (await db.query(
          `insert into app.payments (company_id, customer_id, number, amount_kobo, method, paid_on, reference, note,
             recorded_by, recorded_by_name, request_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
          [companyId, input.customerId, number, input.amount, input.method, input.paidOn, input.reference, input.note,
            me.membershipId, me.name, input.requestId])).rows[0].id as string;
        // Oldest due first.
        for (const o of open) {
          if (left === 0n) break;
          const part = left < BigInt(o.owed) ? left : BigInt(o.owed);
          await db.query('insert into app.payment_parts (company_id, payment_id, order_id, amount_kobo) values ($1, $2, $3, $4)',
            [companyId, paymentId, o.id, part.toString()]);
          const full = part === BigInt(o.owed);
          await this.orderEvent(db, companyId, o.id, me, 'PAID',
            `${showMoney(part)} by ${methodName[input.method]!.toLowerCase()}, receipt ${receiptNo(number)}${full ? '. Fully paid' : ''}`);
          left -= part;
        }
        await this.database.addHistory(db, companyId, me, 'PAYMENT_RECORDED',
          `${receiptNo(number)}: ${showMoney(input.amount)} from ${customer!.name} by ${methodName[input.method]!.toLowerCase()}`);
        await notify(db, companyId, { kind: 'PAYMENT', roles: ['OWNER', 'MANAGER'], link: `payments/${paymentId}`,
          text: `${showMoney(input.amount)} received from ${customer!.name} by ${methodName[input.method]!.toLowerCase()} (${receiptNo(number)})` });
        await checkGoals(db, companyId);
        return { id: paymentId };
      });
    } catch (error) {
      if ((error as { constraint?: string }).constraint !== 'payments_company_id_request_id_key') throw error;
      return this.database.inCompany(user, companyId, EVERYONE, async (db) => ({
        id: (await db.query('select id from app.payments where company_id = $1 and request_id = $2', [companyId, input.requestId])).rows[0].id as string,
      }));
    }
  }

  /** Everything a receipt shows. */
  @Get(':paymentId')
  one(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('paymentId') paymentId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const payment = (await db.query(
        `select id, number, amount_kobo::text as "amountKobo", method, paid_on::text as "paidOn", reference, note,
           recorded_by_name as "recordedBy", created_at as "createdAt", reversed_at as "reversedAt",
           reversed_by_name as "reversedBy", reverse_reason as "reverseReason", customer_id as "customerId"
         from app.payments where company_id = $1 and id = $2`, [companyId, id(paymentId)])).rows[0];
      // A receipt shows the balance as it was right after this payment, so it never changes later.
      // Counted: this payment and earlier ones, except those already reversed when it was made.
      const paidByThen = `(select coalesce(sum(pp2.amount_kobo), 0) from app.payment_parts pp2
           join app.payments p2 on p2.company_id = pp2.company_id and p2.id = pp2.payment_id
           where pp2.company_id = o.company_id and pp2.order_id = o.id and p2.number <= $3
             and (p2.reversed_at is null or p2.reversed_at > $4))`;
      if (!payment) throw notFound();
      const parts = (await db.query(
        `select o.id, o.number, o.total_kobo::text as "totalKobo", pp.amount_kobo::text as "amountKobo",
           (o.total_kobo - ${paidByThen})::text as "owedKobo"
         from app.payment_parts pp join app.orders o on o.company_id = pp.company_id and o.id = pp.order_id
         where pp.company_id = $1 and pp.payment_id = $2 order by o.number`,
        [companyId, paymentId, payment.number, payment.createdAt])).rows;
      const balance = (await db.query(
        `select coalesce(sum(o.total_kobo - ${paidByThen}), 0)::text as "afterKobo" from app.orders o
         where o.company_id = $1 and o.customer_id = $2 and o.status <> 'CANCELLED' and o.created_at <= $4`,
        [companyId, payment.customerId, payment.number, payment.createdAt])).rows[0].afterKobo as string;
      const customer = (await db.query(
        `select c.id, c.name, c.contact_name as "contactName", c.phone,
           (select coalesce(sum(total_kobo - paid_kobo), 0) from app.orders
            where company_id = c.company_id and customer_id = c.id and status <> 'CANCELLED')::text as "owedKobo"
         from app.customers c where c.company_id = $1 and c.id = $2`, [companyId, payment.customerId])).rows[0];
      const company = (await db.query('select name, phone, address from app.companies where id = $1', [companyId])).rows[0];
      return { payment, parts, customer, company, balanceAfterKobo: balance, can: { reverse: !payment.reversedAt && me.role !== 'SALES' } };
    });
  }

  @Post(':paymentId/reverse')
  @HttpCode(200)
  reverse(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('paymentId') paymentId: string, @Body() body: unknown) {
    const input = parse(z.object({ reason: z.string().trim().min(1, 'Say why it is reversed.').max(200, 'That is too long.') }), body);
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER'], async (db, me) => {
      const payment = (await db.query(
        `select p.number, p.amount_kobo::text as "amountKobo", p.reversed_at as "reversedAt", c.name as customer
         from app.payments p join app.customers c on c.company_id = p.company_id and c.id = p.customer_id
         where p.company_id = $1 and p.id = $2 for update of p`, [companyId, id(paymentId)])).rows[0];
      if (!payment) throw notFound();
      if (payment.reversedAt) throw new Problem(409, 'ALREADY_REVERSED', 'This payment was already reversed.');
      await db.query('update app.payments set reversed_at = now(), reversed_by_name = $3, reverse_reason = $4 where company_id = $1 and id = $2',
        [companyId, paymentId, me.name, input.reason]);
      const parts = (await db.query('select order_id as "orderId", amount_kobo::text as "amountKobo" from app.payment_parts where company_id = $1 and payment_id = $2',
        [companyId, paymentId])).rows;
      for (const p of parts) {
        await this.orderEvent(db, companyId, p.orderId, me, 'PAYMENT_REVERSED',
          `${showMoney(p.amountKobo)} from receipt ${receiptNo(payment.number)}. Reason: ${input.reason}`);
      }
      await this.database.addHistory(db, companyId, me, 'PAYMENT_REVERSED',
        `${receiptNo(payment.number)}: ${showMoney(payment.amountKobo)} from ${payment.customer}. Reason: ${input.reason}`);
      return { done: true };
    });
  }

  private async orderEvent(db: pg.PoolClient, companyId: string, orderId: string, me: Me, action: string, details: string) {
    await db.query('insert into app.order_events (company_id, order_id, actor_id, actor_name, action, details) values ($1, $2, $3, $4, $5, $6)',
      [companyId, orderId, me.membershipId, me.name, action, details]);
  }
}
