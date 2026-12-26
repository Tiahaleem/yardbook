import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import type pg from 'pg';
import { deliveryCounts } from './deliveries.controller.js';
import { foundingPrice, placesLeft, planStatus } from './plans.js';
import { paystackOn } from './paystack.js';
import { Database, type User } from './database.js';
import { id, parse } from './problem.js';

const name = z.string().trim().min(2, 'Enter the company name.').max(120, 'That name is too long.');
const phone = z.string().trim().min(5, 'Enter a phone number.').max(32, 'That number is too long.')
  .regex(/^[0-9+() -]+$/, 'Use numbers only.');
// Percent typed as "7.5" becomes 750 (hundredths of a percent).
const percent = (message: string) => z.string().trim().transform((text, ctx) => {
  const clean = text.replace(/%/g, '').trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean) || Number(clean) > 100) {
    ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  }
  return Math.round(Number(clean) * 100);
});
const settingsBody = z.object({
  name, phone,
  address: z.string().trim().max(300, 'That is too long.').default(''),
  rcNumber: z.string().trim().max(30, 'That is too long.').default(''),
  tin: z.string().trim().max(30, 'That is too long.').default(''),
  bankName: z.string().trim().max(60, 'That is too long.').default(''),
  accountName: z.string().trim().max(100, 'That is too long.').default(''),
  accountNumber: z.string().trim().transform((t) => t.replace(/\s/g, '')).pipe(z.string().regex(/^\d{0,20}$/, 'Use numbers only, such as 0123456789.')).default(''),
  invoiceNote: z.string().trim().max(300, 'That is too long.').default(''),
  vatOn: z.boolean(),
  vatRateBp: percent('Enter the VAT rate, such as 7.5.').pipe(z.number().max(5000, 'That rate is too high.')),
  discountLimitBp: z.union([z.literal('').transform(() => null), percent('Enter a percent, such as 5, or leave it empty.')]),
  creditApproval: z.boolean(),
  payDays: z.number('Enter a number of days.').int('Use whole days.').min(0, 'Use 0 or more days.').max(365, 'Use a year or less.'),
  // The letters order numbers start with, like LE for LE-1042. Left out, they stay as they are.
  orderPrefix: z.string().trim().transform((t) => t.toUpperCase()).pipe(z.string().regex(/^[A-Z]{2,4}$/, 'Use 2 to 4 letters, such as LE.')).optional(),
});

const HIDDEN = { hidden: true, monthKobo: '0', lastMonthKobo: '0', owedKobo: '0', owingCustomers: 0, late: 0, lateKobo: '0',
  receivedMonthKobo: '0', receivedMonthCount: 0, days: [], owing: [],
  topProducts: [], topCustomers: [] };

const newCompany = z.object({
  requestId: z.uuid(), name, phone,
  yourName: z.string().trim().min(1, 'Enter your name.').max(120, 'That name is too long.'),
});

@Controller('v1')
@UseGuards(SignedIn)
export class CompaniesController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('me')
  me(@CurrentUser() user: User) {
    return this.database.asUser(user, null, async (db) => ({
      email: user.email,
      companies: (await db.query(
        `select c.id, c.name, m.role, m.display_name as "yourName", c.practice
         from app.memberships m join app.companies c on c.id = m.company_id
         where m.user_id = $1 and m.active and c.removed_at is null order by c.practice, c.name, c.id`, [user.id])).rows,
    }));
  }

  @Post('companies')
  create(@CurrentUser() user: User, @Body() body: unknown) {
    const input = parse(newCompany, body);
    return this.database.asUser(user, null, async (db) => {
      const { rows } = await db.query('select app.create_company($1, $2, $3, $4, $5) as id',
        [input.requestId, input.name, input.phone, input.yourName, user.email]);
      return { id: rows[0].id as string };
    });
  }

  @Get('companies/:companyId')
  open(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER', 'SALES'], async (db, me) => {
      await db.query('select app.mark_seen($1)', [companyId]);
      const company = (await db.query(
        `select id, name, phone, address, rc_number as "rcNumber", tin, bank_name as "bankName", account_name as "accountName",
           account_number as "accountNumber", invoice_note as "invoiceNote", order_prefix as "orderPrefix", practice, goal_for_staff as "goalForStaff" from app.companies where id = $1`, [companyId])).rows[0];
      const settings = (await db.query(
        `select vat_on as "vatOn", vat_rate_bp as "vatRateBp", discount_limit_bp as "discountLimitBp",
           credit_approval as "creditApproval", pay_days as "payDays" from app.companies where id = $1`, [companyId])).rows[0];
      const counts = (await db.query(
        `select (select count(*) from app.products where company_id = $1 and active)::int as products,
                (select count(*) from app.customers where company_id = $1)::int as customers,
                (select count(*) from app.memberships where company_id = $1 and active)::int as staff`, [companyId])).rows[0];
      // Stock worth (price × count) and what is running low, for the dashboard.
      const stock = (await db.query(
        `select coalesce(sum(round(price_kobo * in_store)), 0)::text as "valueKobo",
                count(*) filter (where alert_at is not null and in_store <= alert_at)::int as low
         from app.products where company_id = $1 and active and track_stock`, [companyId])).rows[0];
      const low = (await db.query(
        `select id, name, spec, unit, in_store::text as "inStore", alert_at::text as "alertAt" from app.products
         where company_id = $1 and active and track_stock and alert_at is not null and in_store <= alert_at
         order by (case when alert_at = 0 then 1 else in_store / alert_at end), lower(name) limit 5`, [companyId])).rows;
      // Getting started, for the owner of a real company: each step ticks itself once it is done.
      const setup = me.role === 'OWNER' && !company.practice ? (await db.query(
        `select c.setup_hidden as hidden, json_build_object(
           'product', exists (select 1 from app.products where company_id = c.id),
           'customer', exists (select 1 from app.customers where company_id = c.id),
           'order', exists (select 1 from app.orders where company_id = c.id),
           'payment', exists (select 1 from app.payments where company_id = c.id),
           'bank', c.account_number <> '',
           'staff', exists (select 1 from app.memberships where company_id = c.id and role <> 'OWNER')
             or exists (select 1 from app.invitations where company_id = c.id and role <> 'OWNER')) as steps
         from app.companies c where c.id = $1`, [companyId])).rows[0] : null;
      const welcomed = (await db.query('select welcomed_at is not null as w from app.memberships where id = $1', [me.membershipId])).rows[0].w as boolean;
      const plan = await planStatus(db, companyId);
      // For the owner's reminders: is the founding offer still open to them, and how many places are left?
      const founding = me.role === 'OWNER' && !plan.practice && plan.status !== 'ACTIVE' && paystackOn()
        && await foundingPrice(db, companyId, plan) ? { left: await placesLeft(db) } : null;
      return { company, settings, me: { id: me.membershipId, name: me.name, role: me.role, welcomed }, counts, setup,
        stock: { valueKobo: stock.valueKobo as string, low: stock.low as number, lowItems: low },
        deliveries: await deliveryCounts(db, companyId),
        plan, founding,
        board: (await db.query(
          `select c.board_on as on, c.board_default as "defaultOn",
             (select count(*) from app.orders o where o.company_id = c.id and o.board_stage_id is not null and o.board_urgent
                and o.status = 'CONFIRMED')::int as urgent
           from app.companies c where c.id = $1`, [companyId])).rows[0] as { on: boolean; defaultOn: boolean; urgent: number },
        // Sales staff see their orders, not the company's money.
        sales: me.role === 'SALES' ? { ...(await this.sales(db, companyId)), ...HIDDEN } : { ...(await this.sales(db, companyId)), hidden: false } };
    });
  }

  @Patch('companies/:companyId/settings')
  saveSettings(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(settingsBody, body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const before = (await db.query(
        `select name, phone, address, rc_number as "rcNumber", tin, bank_name as "bankName", account_name as "accountName",
           account_number as "accountNumber", invoice_note as "invoiceNote", vat_on as "vatOn", vat_rate_bp as "vatRateBp", discount_limit_bp as "discountLimitBp",
           credit_approval as "creditApproval", pay_days as "payDays", order_prefix as "orderPrefix" from app.companies where id = $1 for update`, [companyId])).rows[0];
      await db.query(
        `update app.companies set name = $2, phone = $3, address = $4, vat_on = $5, vat_rate_bp = $6, discount_limit_bp = $7,
           credit_approval = $8, pay_days = $9, rc_number = $10, tin = $11, bank_name = $12, account_name = $13, account_number = $14,
           invoice_note = $15, order_prefix = coalesce($16, order_prefix) where id = $1`,
        [companyId, input.name, input.phone, input.address, input.vatOn, input.vatRateBp, input.discountLimitBp,
          input.creditApproval, input.payDays, input.rcNumber, input.tin, input.bankName, input.accountName, input.accountNumber,
          input.invoiceNote, input.orderPrefix ?? null]);
      const rate = (bp: number | null) => (bp === null ? 'no limit' : `${bp / 100}%`);
      const changes = [
        before.name !== input.name || before.phone !== input.phone || before.address !== input.address ? 'company details' : '',
        before.vatOn !== input.vatOn ? (input.vatOn ? 'VAT turned on' : 'VAT turned off') : '',
        before.vatRateBp !== input.vatRateBp ? `VAT rate ${rate(before.vatRateBp)} to ${rate(input.vatRateBp)}` : '',
        before.discountLimitBp !== input.discountLimitBp ? `discount approval ${rate(before.discountLimitBp)} to ${rate(input.discountLimitBp)}` : '',
        before.creditApproval !== input.creditApproval ? (input.creditApproval ? 'credit approval turned on' : 'credit approval turned off') : '',
        before.payDays !== input.payDays ? `time to pay ${before.payDays} to ${input.payDays} days` : '',
        input.orderPrefix && before.orderPrefix !== input.orderPrefix ? `order numbers now start with ${input.orderPrefix}- (were ${before.orderPrefix}-)` : '',
        ['rcNumber', 'tin', 'invoiceNote'].some((k) => before[k] !== input[k as 'tin']) ? 'invoice details' : '',
        ['bankName', 'accountName', 'accountNumber'].some((k) => before[k] !== input[k as 'tin']) ? 'bank details' : '',
      ].filter(Boolean);
      if (changes.length) await this.database.addHistory(db, companyId, me, 'SETTINGS_CHANGED', changes.join('; '));
      return { done: true };
    });
  }

  @Patch('companies/:companyId')
  edit(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(z.object({ name, phone }), body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const { rows } = await db.query('update app.companies set name = $2, phone = $3 where id = $1 returning id, name, phone',
        [companyId, input.name, input.phone]);
      await this.database.addHistory(db, companyId, me, 'COMPANY_EDITED', input.name);
      return rows[0];
    });
  }

  /** The owner hides or shows the "Getting started" card. */
  @Patch('companies/:companyId/setup')
  setup(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(z.object({ hidden: z.boolean() }), body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db) => {
      await db.query('update app.companies set setup_hidden = $2 where id = $1', [companyId, input.hidden]);
      return { hidden: input.hidden };
    });
  }

  /** A new staff member closes their welcome card. */
  @Post('companies/:companyId/welcomed')
  @HttpCode(200)
  welcomed(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER', 'SALES'], async (db) => {
      await db.query('select app.mark_welcomed($1)', [companyId]);
      return { welcomed: true };
    });
  }

  @Get('companies/:companyId/history')
  history(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('before') before?: string) {
    const from = before && /^\d{1,18}$/.test(before) ? before : null;
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER'], async (db) => {
      const { rows } = await db.query(
        `select id, actor_name as who, action, details, created_at as "when" from app.history
         where company_id = $1 and ($2::bigint is null or id < $2) order by id desc limit 51`, [companyId, from]);
      return { items: rows.slice(0, 50), more: rows.length > 50 };
    });
  }

  /** Sales, money owed and top lists for the dashboard. All dates are Lagos time. */
  private async sales(db: pg.PoolClient, companyId: string) {
    const month = `date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'`;
    const totals = (await db.query(
      `select coalesce(sum(total_kobo) filter (where created_at >= ${month} and status = 'CONFIRMED'), 0)::text as "monthKobo",
              count(*) filter (where created_at >= ${month} and status = 'CONFIRMED')::int as "monthOrders",
              coalesce(sum(total_kobo) filter (where created_at >= ${month} - interval '1 month' and status = 'CONFIRMED'
                                                 and created_at < now() - interval '1 month'), 0)::text as "lastMonthKobo",
              coalesce(sum(total_kobo - paid_kobo), 0)::text as "owedKobo",
              count(distinct customer_id) filter (where paid_kobo < total_kobo)::int as "owingCustomers",
              count(*) filter (where paid_kobo < total_kobo and due_on < (now() at time zone 'Africa/Lagos')::date)::int as late,
              coalesce(sum(total_kobo - paid_kobo) filter (where paid_kobo < total_kobo and due_on < (now() at time zone 'Africa/Lagos')::date), 0)::text as "lateKobo"
       from app.orders where company_id = $1 and status <> 'CANCELLED'`, [companyId])).rows[0];
    const received = (await db.query(
      `select coalesce(sum(amount_kobo) filter (where paid_on >= date_trunc('month', (now() at time zone 'Africa/Lagos')::date)), 0)::text as "receivedMonthKobo",
              count(*) filter (where paid_on >= date_trunc('month', (now() at time zone 'Africa/Lagos')::date))::int as "receivedMonthCount"
       from app.payments where company_id = $1 and reversed_at is null`, [companyId])).rows[0];
    const waiting = (await db.query(`select count(*)::int as n from app.orders where company_id = $1 and status = 'NEEDS_APPROVAL'`,
      [companyId])).rows[0].n as number;
    const days = (await db.query(
      `select d::date::text as day,
         (select coalesce(sum(o.total_kobo), 0) from app.orders o where o.company_id = $1 and o.status = 'CONFIRMED'
            and (o.created_at at time zone 'Africa/Lagos')::date = d::date)::text as kobo,
         (select coalesce(sum(p.amount_kobo), 0) from app.payments p where p.company_id = $1 and p.reversed_at is null
            and p.paid_on = d::date)::text as received
       from generate_series((now() at time zone 'Africa/Lagos')::date - 6, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d
       order by d`, [companyId])).rows;
    const owing = (await db.query(
      `select c.id, c.name, sum(o.total_kobo - o.paid_kobo)::text as "owedKobo", min(o.due_on)::text as "dueOn",
         (select max(r.sent_at) from app.reminders r where r.company_id = c.company_id and r.customer_id = c.id) as "remindedAt"
       from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       where o.company_id = $1 and o.status <> 'CANCELLED' and o.paid_kobo < o.total_kobo
       group by c.id, c.company_id, c.name order by sum(o.total_kobo - o.paid_kobo) desc limit 4`, [companyId])).rows;
    // Only approved orders count as sales.
    const recent = `o.company_id = $1 and o.status = 'CONFIRMED' and o.created_at >= now() - interval '30 days'`;
    const topProducts = (await db.query(
      `select l.product_id as id, min(l.name) as name, min(l.spec) as spec, min(l.unit) as unit, sum(l.quantity)::text as quantity,
         sum(l.total_kobo)::text as kobo
       from app.order_lines l join app.orders o on o.company_id = l.company_id and o.id = l.order_id and o.revision = l.revision
       where ${recent} group by l.product_id order by sum(l.total_kobo) desc limit 5`, [companyId])).rows;
    const topCustomers = (await db.query(
      `select c.id, c.name, count(*)::int as orders, sum(o.total_kobo)::text as kobo
       from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       where ${recent} group by c.id, c.name order by sum(o.total_kobo) desc limit 5`, [companyId])).rows;
    const latest = (await db.query(
      `select o.id, o.number, c.name as customer, o.created_at as "createdAt", o.total_kobo::text as "totalKobo",
         (o.total_kobo - o.paid_kobo)::text as "owedKobo", o.status, o.pay_first as "payFirst"
       from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       where o.company_id = $1 order by o.number desc limit 5`, [companyId])).rows;
    return { ...totals, ...received, waiting, days, owing, topProducts, topCustomers, latest };
  }
}
