import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Me, type Role, type User } from './database.js';
import { checkGoals } from './goals.controller.js';
import { notify, teamOf } from './notifications.js';
import { planStatus } from './plans.js';
import { Problem, id, notAllowed, notFound, parse } from './problem.js';
import {
  addDays, amount, fits, isPositive, lagosToday, lineTotal, naira, optionalText, orderNo, showMoney, showQuantity, vatOn,
} from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];

const line = z.object({
  productId: z.uuid('Choose a product.'),
  quantity: amount('Enter how many, such as 12.'),
  price: naira('Enter the price for one.', { zeroAllowed: true }),
});
const orderFields = z.object({
  siteId: z.uuid('Choose where it goes.').nullable(),
  lines: z.array(line, 'Add at least one product.').min(1, 'Add at least one product.').max(100, 'One order can have up to 100 products.'),
  discount: naira('Enter an amount, or 0.', { zeroAllowed: true }).default('0'),
  transport: naira('Enter an amount, or 0.', { zeroAllowed: true }).default('0'),
  note: optionalText(500),
  // The total the person saw. If prices or settings changed meanwhile, we ask them to look again.
  expectedTotal: z.string().regex(/^\d{1,15}$/, 'Reload the page and try again.'),
});
// onBoard: put it on the order board. Left out, the company's own choice in Settings decides.
const newOrder = orderFields.extend({ requestId: z.uuid(), customerId: z.uuid('Choose a customer.'), onBoard: z.boolean().optional() });
const editOrder = orderFields.extend({ revision: z.number().int().positive() });
const revisionOnly = z.object({ revision: z.number().int().positive() });

type Fields = z.infer<typeof orderFields>;
interface Product { id: string; name: string; spec: string; unit: string; decimals: number; priceKobo: string; active: boolean;
  trackStock: boolean; inStore: string; promised: string; taken: string }
interface Line { productId: string; name: string; spec: string; unit: string; decimals: number; quantity: string;
  listPriceKobo: bigint; priceKobo: bigint; totalKobo: bigint }
interface OrderRow { id: string; number: number; customerId: string; siteId: string | null; status: string; revision: number;
  createdBy: string; customer: string; vatRateBp: number; listKobo: string; totalKobo: string; discountKobo: string;
  transportKobo: string; approvalReasons: string[]; approvedBy: string | null; approvedByName: string | null; approvedAt: Date | null;
  payFirst: boolean; dueOn: string; note: string; paidKobo: string }

const label = (p: { name: string; spec: string }) => (p.spec ? `${p.name}, ${p.spec}` : p.name);
/** "6 bag" reads "6 bags"; "1 bag" and "2.5 tonnes" stay right. */
const units = (unit: string, quantity: string) => (Number(quantity) === 1 || unit.endsWith('s') ? unit : `${unit}s`);
const check = (fields: Record<string, string>) => {
  if (Object.keys(fields).length) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', fields);
};
const reasonWords: Record<string, string> = { DISCOUNT: 'discount above your limit', CREDIT: 'over their credit limit' };
const SHOW = ['approval', 'unpaid', 'late', 'cancelled'];

@Controller('v1/companies/:companyId/orders')
@UseGuards(SignedIn)
export class OrdersController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  list(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('show') show?: string, @Query('q') q?: string,
    @Query('before') before?: string) {
    const view = SHOW.includes(show ?? '') ? show! : 'all';
    const text = typeof q === 'string' ? q.trim().slice(0, 80) : '';
    const number = /^([a-z]{2,4}-?)?\d{1,9}$/i.test(text) ? Number(text.replace(/\D/g, '')) : null;
    const from = before && /^\d{1,9}$/.test(before) ? Number(before) : null;
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const { rows } = await db.query(
        `select o.id, o.number, o.status, o.pay_first as "payFirst", o.approval_reasons as "approvalReasons", c.name as customer,
           o.created_at as "createdAt", o.total_kobo::text as "totalKobo", (o.total_kobo - o.paid_kobo)::text as "owedKobo",
           o.created_by_name as "takenBy", o.due_on::text as "dueOn",
           case when o.status = 'CANCELLED' then null else (select case
             when exists (select 1 from app.deliveries d where d.company_id = o.company_id and d.order_id = o.id and d.status = 'ON_THE_WAY') then 'ON_THE_WAY'
             when not exists (select 1 from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision
                                and l.quantity > app.taken(l.company_id, l.order_id, l.product_id)) then 'DELIVERED'
             when exists (select 1 from app.deliveries d where d.company_id = o.company_id and d.order_id = o.id and d.status = 'DELIVERED') then 'PART'
             else 'WAITING' end) end as delivery
         from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         where o.company_id = $1
           and ($2 <> 'approval' or o.status = 'NEEDS_APPROVAL')
           and ($2 <> 'unpaid' or (o.status <> 'CANCELLED' and o.paid_kobo < o.total_kobo))
           and ($2 <> 'cancelled' or o.status = 'CANCELLED')
           and ($2 <> 'late' or (o.status <> 'CANCELLED' and o.paid_kobo < o.total_kobo and o.due_on < (now() at time zone 'Africa/Lagos')::date))
           and ($3::text = '' or c.name ilike '%' || $3 || '%' or o.number = $4)
           and ($5::int is null or o.number < $5)
         order by o.number desc limit 51`,
        [companyId, view, text.replace(/[\\%_]/g, (c) => `\\${c}`), number, from]);
      const summary = (await db.query(
        `select count(*) filter (where created_at >= date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'
                                   and status <> 'CANCELLED')::int as "thisMonth",
                count(*) filter (where status = 'NEEDS_APPROVAL')::int as waiting,
                count(*) filter (where status <> 'CANCELLED' and paid_kobo < total_kobo)::int as unpaid,
                count(*) filter (where status <> 'CANCELLED' and paid_kobo < total_kobo
                                   and due_on < (now() at time zone 'Africa/Lagos')::date)::int as late,
                coalesce(sum(total_kobo - paid_kobo) filter (where status <> 'CANCELLED'), 0)::text as "owedKobo"
         from app.orders where company_id = $1`, [companyId])).rows[0];
      return { items: rows.slice(0, 50), more: rows.length > 50, summary };
    });
  }

  @Post()
  async create(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(newOrder, body);
    try {
      return await this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
        const again = await db.query('select id from app.orders where company_id = $1 and request_id = $2', [companyId, input.requestId]);
        if (again.rows[0]) return { id: again.rows[0].id as string };
        if (!(await planStatus(db, companyId)).canWork) {
          throw new Problem(402, 'PLAN_ENDED', 'Your plan has ended, so new orders are paused. Your records are safe. The owner can renew in Settings, under Plan and billing.');
        }

        const settings = await this.settings(db, companyId);
        const priced = await this.price(db, companyId, me, input, input.customerId, settings.vatOn ? settings.vatRateBp : 0);
        const decision = this.decide(priced.reasons, me);
        const number = (await db.query('select app.take_order_number($1) as n', [companyId])).rows[0].n as number;
        const today = lagosToday();
        const { rows } = await db.query(
          `insert into app.orders (company_id, number, customer_id, site_id, status, approval_reasons, approved_by, approved_by_name,
             approved_at, pay_first, list_kobo, products_kobo, discount_kobo, transport_kobo, vat_rate_bp, vat_kobo, total_kobo,
             due_on, note, created_by, created_by_name, request_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) returning id`,
          [companyId, number, input.customerId, input.siteId, decision.status, priced.reasons, decision.approvedBy,
            decision.approvedByName, decision.approvedAt, priced.payFirst, priced.listKobo, priced.productsKobo, priced.discountKobo,
            priced.transportKobo, priced.vatRateBp, priced.vatKobo, priced.totalKobo,
            priced.payFirst ? today : addDays(today, settings.payDays), input.note, me.membershipId, me.name, input.requestId]);
        const orderId = rows[0].id as string;
        await this.saveLines(db, companyId, orderId, 1, priced.lines);
        const board = (await db.query(
          `select c.board_on as on, c.board_default as "defaultOn",
             (select s.id from app.board_stages s where s.company_id = c.id and s.active order by s.position limit 1) as first,
             (select s.name from app.board_stages s where s.company_id = c.id and s.active order by s.position limit 1) as "firstName"
           from app.companies c where c.id = $1`, [companyId])).rows[0];
        if (board.on && board.first && (input.onBoard ?? board.defaultOn)) {
          await db.query(`update app.orders set board_stage_id = $3, board_since = now(), board_moved_by_name = $4 where company_id = $1 and id = $2`,
            [companyId, orderId, board.first, me.name]);
          // Approved orders reach the first stage's team now; ones waiting do when they are approved.
          if (decision.status === 'CONFIRMED') await this.tellStage(db, companyId, me, orderId, number, priced.customer, board.first, board.firstName);
        }
        const what = `${priced.lines.length} product${priced.lines.length === 1 ? '' : 's'}, ${showMoney(priced.totalKobo)}`;
        await this.event(db, companyId, orderId, me, 'CREATED', what);
        if (decision.status === 'NEEDS_APPROVAL') {
          await this.event(db, companyId, orderId, me, 'NEEDS_APPROVAL', this.why(priced.reasons));
          await notify(db, companyId, { kind: 'APPROVAL', roles: ['OWNER'], link: `orders/${orderId}`,
            text: `${orderNo(me.prefix, number)} for ${priced.customer}, ${showMoney(priced.totalKobo)}, needs your approval: ${this.why(priced.reasons)}` });
        }
        await this.database.addHistory(db, companyId, me, 'ORDER_CREATED', `${orderNo(me.prefix, number)} for ${priced.customer}, ${showMoney(priced.totalKobo)}`);
        await checkGoals(db, companyId);
        return { id: orderId, status: decision.status, short: priced.short };
      });
    } catch (error) {
      if ((error as { constraint?: string }).constraint !== 'orders_company_id_request_id_key') throw error;
      // The same save arrived twice at the same moment. Give back the order the first one made.
      return this.database.inCompany(user, companyId, EVERYONE, async (db) => ({
        id: (await db.query('select id from app.orders where company_id = $1 and request_id = $2', [companyId, input.requestId])).rows[0].id as string,
      }));
    }
  }

  @Get(':orderId')
  one(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const order = (await db.query(
        `select o.id, o.number, o.status, o.revision, o.pay_first as "payFirst", o.approval_reasons as "approvalReasons",
           o.approved_by_name as "approvedByName", o.approved_at as "approvedAt", o.list_kobo::text as "listKobo",
           o.products_kobo::text as "productsKobo", o.discount_kobo::text as "discountKobo", o.transport_kobo::text as "transportKobo",
           o.vat_rate_bp as "vatRateBp", o.vat_kobo::text as "vatKobo", o.total_kobo::text as "totalKobo",
           o.paid_kobo::text as "paidKobo", (o.total_kobo - o.paid_kobo)::text as "owedKobo", o.due_on::text as "dueOn",
           o.paid_on::text as "paidOn",
           o.note, o.cancel_reason as "cancelReason", o.created_by_name as "takenBy", o.created_at as "createdAt",
           (o.created_by = $3) as mine, o.customer_id as "customerId", o.site_id as "siteId", o.board_urgent as "boardUrgent",
           (select s.name from app.board_stages s where s.company_id = o.company_id and s.id = o.board_stage_id) as "boardStage",
           (select c.board_on from app.companies c where c.id = o.company_id) as "boardOn",
           case when o.status = 'CANCELLED' then null else (select case
             when exists (select 1 from app.deliveries d where d.company_id = o.company_id and d.order_id = o.id and d.status = 'ON_THE_WAY') then 'ON_THE_WAY'
             when not exists (select 1 from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision
                                and l.quantity > app.taken(l.company_id, l.order_id, l.product_id)) then 'DELIVERED'
             when exists (select 1 from app.deliveries d where d.company_id = o.company_id and d.order_id = o.id and d.status = 'DELIVERED') then 'PART'
             else 'WAITING' end) end as delivery
         from app.orders o where o.company_id = $1 and o.id = $2`, [companyId, id(orderId), me.membershipId])).rows[0];
      if (!order) throw notFound();
      const lines = (await db.query(
        `select l.product_id as "productId", l.name, l.spec, l.unit, l.decimals, l.quantity::text, l.list_price_kobo::text as "listPriceKobo",
           l.price_kobo::text as "priceKobo", l.total_kobo::text as "totalKobo", p.active, p.track_stock as "trackStock",
           p.in_store::text as "inStore", coalesce(pr.quantity, 0)::numeric(18, 3)::text as promised, p.price_kobo::text as "nowPriceKobo",
           app.taken(l.company_id, l.order_id, l.product_id)::text as taken
         from app.order_lines l join app.products p on p.company_id = l.company_id and p.id = l.product_id
         left join app.promised pr on pr.company_id = l.company_id and pr.product_id = l.product_id
         where l.company_id = $1 and l.order_id = $2 and l.revision = $3 order by l.position`,
        [companyId, orderId, order.revision])).rows;
      const customer = (await db.query(
        `select c.id, c.name, c.contact_name as "contactName", c.phone, c.credit_limit_kobo::text as "creditLimitKobo",
           (select coalesce(sum(total_kobo - paid_kobo), 0) from app.orders
            where company_id = c.company_id and customer_id = c.id and status <> 'CANCELLED')::text as "owedKobo"
         from app.customers c where c.company_id = $1 and c.id = $2`, [companyId, order.customerId])).rows[0];
      const site = order.siteId ? (await db.query(
        `select id, address, landmark, receiver_name as "receiverName", receiver_phone as "receiverPhone"
         from app.customer_sites where company_id = $1 and id = $2`, [companyId, order.siteId])).rows[0] : null;
      const events = (await db.query(
        `select id, actor_name as who, action, details, created_at as "when" from app.order_events
         where company_id = $1 and order_id = $2 order by id desc limit 100`, [companyId, orderId])).rows;
      const payments = (await db.query(
        `select p.id, p.number, pp.amount_kobo::text as "amountKobo", p.amount_kobo::text as "receiptKobo", p.method,
           p.paid_on::text as "paidOn", p.recorded_by_name as "recordedBy", p.reversed_at is not null as reversed
         from app.payment_parts pp join app.payments p on p.company_id = pp.company_id and p.id = pp.payment_id
         where pp.company_id = $1 and pp.order_id = $2 order by p.number desc`, [companyId, orderId])).rows;
      const deliveries = (await db.query(
        `select d.id, d.number, d.status, d.collected, d.driver_name as "driverName", d.vehicle, d.created_at as "createdAt",
           d.confirmed_at as "confirmedAt", d.received_by as "receivedBy",
           (select json_agg(json_build_object('name', dl.name, 'spec', dl.spec, 'unit', dl.unit, 'loaded', dl.loaded::text,
                     'broken', dl.broken::text, 'returned', dl.returned::text) order by dl.id)
            from app.delivery_lines dl where dl.company_id = d.company_id and dl.delivery_id = d.id) as items
         from app.deliveries d where d.company_id = $1 and d.order_id = $2 order by d.number desc`, [companyId, orderId])).rows;
      const open = order.status !== 'CANCELLED';
      const canChange = open && (me.role !== 'SALES' || order.mine);
      const sent = deliveries.some((d) => d.status !== 'CANCELLED');
      return { order, lines, customer, site, events, payments, deliveries,
        can: { edit: canChange, cancel: canChange && order.paidKobo === '0' && !sent, pay: open && order.owedKobo !== '0',
          deliver: order.status === 'CONFIRMED' && lines.some((l) => Number(l.quantity) > Number(l.taken))
            && !(order.payFirst && order.owedKobo !== '0'),
          approve: order.status === 'NEEDS_APPROVAL' && me.role === 'OWNER' } };
    });
  }

  @Patch(':orderId')
  edit(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string, @Body() body: unknown) {
    const input = parse(editOrder, body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const before = await this.lock(db, companyId, orderId, input.revision, me);
      const oldLines = (await db.query(
        `select product_id as "productId", name, spec, unit, quantity::text, price_kobo::text as "priceKobo" from app.order_lines
         where company_id = $1 and order_id = $2 and revision = $3 order by position`, [companyId, orderId, before.revision])).rows;
      const priced = await this.price(db, companyId, me, input, before.customerId, before.vatRateBp, before.id,
        oldLines.map((l) => l.productId as string));
      const gone = (await db.query(
        `select l.name, l.spec from app.order_lines l where l.company_id = $1 and l.order_id = $2 and l.revision = $3
           and app.taken(l.company_id, l.order_id, l.product_id) > 0 and not (l.product_id = any($4::uuid[]))`,
        [companyId, orderId, before.revision, priced.lines.map((l) => l.productId)])).rows;
      if (gone.length) {
        throw new Problem(409, 'ALREADY_SENT', `${gone.map(label).join(', ')} already left the store for this order, so it cannot be removed.`);
      }

      if (priced.totalKobo < BigInt(before.paidKobo)) {
        throw new Problem(409, 'BELOW_PAID', `${showMoney(before.paidKobo)} is already paid on this order, so the total cannot go below that. Reverse a payment first.`);
      }
      const changes = this.describe(before, oldLines, priced, input);
      if (!changes.length) throw new Problem(422, 'NO_CHANGE', 'Nothing was changed.');
      const moneyChanged = priced.totalKobo !== BigInt(before.totalKobo) || priced.listKobo !== BigInt(before.listKobo)
        || changes.some((c) => !c.startsWith('delivery') && !c.startsWith('note'));
      // Only the delivery place or note changed: an approval already given still stands.
      const keep = !moneyChanged;
      const decision = keep ? { status: before.status, approvedBy: null, approvedByName: null, approvedAt: null } : this.decide(priced.reasons, me);
      const reasons = keep ? before.approvalReasons : priced.reasons;
      const revision = before.revision + 1;
      await db.query(
        `update app.orders set site_id = $3, status = $4, approval_reasons = $5,
           approved_by = case when $18 then approved_by else $6 end, approved_by_name = case when $18 then approved_by_name else $7 end,
           approved_at = case when $18 then approved_at else $8::timestamptz end, pay_first = $9, revision = $10, list_kobo = $11, products_kobo = $12, discount_kobo = $13,
           transport_kobo = $14, vat_kobo = $15, total_kobo = $16, note = $17
         where company_id = $1 and id = $2`,
        [companyId, orderId, input.siteId, decision.status, reasons, decision.approvedBy, decision.approvedByName, decision.approvedAt,
          priced.payFirst, revision, priced.listKobo, priced.productsKobo, priced.discountKobo, priced.transportKobo,
          priced.vatKobo, priced.totalKobo, input.note, keep]);
      await this.saveLines(db, companyId, orderId, revision, priced.lines);
      await this.event(db, companyId, orderId, me, 'EDITED', changes.join('; '));
      if (decision.status === 'NEEDS_APPROVAL' && before.status !== 'NEEDS_APPROVAL') {
        await this.event(db, companyId, orderId, me, 'NEEDS_APPROVAL', this.why(reasons));
        await notify(db, companyId, { kind: 'APPROVAL', roles: ['OWNER'], link: `orders/${orderId}`,
          text: `${orderNo(me.prefix, before.number)} for ${before.customer} was changed and needs your approval: ${this.why(reasons)}` });
      }
      await this.database.addHistory(db, companyId, me, 'ORDER_EDITED', `${orderNo(me.prefix, before.number)}: ${changes.join('; ')}`);
      await checkGoals(db, companyId);
      return { status: decision.status, short: priced.short };
    });
  }

  @Post(':orderId/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string, @Body() body: unknown) {
    const input = parse(revisionOnly, body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const before = await this.lock(db, companyId, orderId, input.revision, me);
      if (before.status !== 'NEEDS_APPROVAL') throw new Problem(409, 'NOT_WAITING', 'This order is not waiting for approval.');
      await db.query(
        `update app.orders set status = 'CONFIRMED', approved_by = $3, approved_by_name = $4, approved_at = now(),
           board_since = case when board_stage_id is null then null else now() end
         where company_id = $1 and id = $2`, [companyId, orderId, me.membershipId, me.name]);
      await this.event(db, companyId, orderId, me, 'APPROVED', this.why(before.approvalReasons));
      await this.database.addHistory(db, companyId, me, 'ORDER_APPROVED', `${orderNo(me.prefix, before.number)} for ${before.customer}`);
      await notify(db, companyId, { kind: 'APPROVED', people: [before.createdBy], link: `orders/${orderId}`,
        text: `Your order ${orderNo(me.prefix, before.number)} for ${before.customer} was approved. It now counts as a sale.` });
      const stage = (await db.query(
        `select s.id, s.name from app.orders o join app.board_stages s on s.company_id = o.company_id and s.id = o.board_stage_id
         where o.company_id = $1 and o.id = $2`, [companyId, orderId])).rows[0];
      if (stage) await this.tellStage(db, companyId, me, orderId, before.number, before.customer, stage.id, stage.name);
      await checkGoals(db, companyId);
      return { done: true };
    });
  }

  @Post(':orderId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string, @Body() body: unknown) {
    const input = parse(revisionOnly.extend({
      reason: z.string().trim().min(1, 'Say why it is cancelled.').max(200, 'That is too long.'),
    }), body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const before = await this.lock(db, companyId, orderId, input.revision, me);
      if (before.paidKobo !== '0') throw new Problem(409, 'HAS_PAYMENTS', 'This order has payments on it, so it cannot be cancelled. Reverse the payments first.');
      const sent = await db.query(`select 1 from app.deliveries where company_id = $1 and order_id = $2 and status <> 'CANCELLED'`, [companyId, orderId]);
      if (sent.rows[0]) throw new Problem(409, 'HAS_DELIVERIES', 'Goods have already left for this order, so it cannot be cancelled.');
      await db.query(`update app.orders set status = 'CANCELLED', cancel_reason = $3 where company_id = $1 and id = $2`,
        [companyId, orderId, input.reason]);
      await this.event(db, companyId, orderId, me, 'CANCELLED', input.reason);
      await this.database.addHistory(db, companyId, me, 'ORDER_CANCELLED',
        `${orderNo(me.prefix, before.number)} for ${before.customer}, ${showMoney(before.totalKobo)}. Reason: ${input.reason}`);
      return { done: true };
    });
  }

  // ---------------------------------------------------------------------------------

  private async settings(db: pg.PoolClient, companyId: string) {
    return (await db.query(
      `select vat_on as "vatOn", vat_rate_bp as "vatRateBp", discount_limit_bp as "discountLimitBp",
         credit_approval as "creditApproval", pay_days as "payDays" from app.companies where id = $1`, [companyId])).rows[0] as
      { vatOn: boolean; vatRateBp: number; discountLimitBp: number | null; creditApproval: boolean; payDays: number };
  }

  /** Works out every amount from the products' records, and whether the owner needs to approve. */
  private async price(db: pg.PoolClient, companyId: string, me: Me, input: Fields, customerId: string, vatRateBp: number,
    orderId: string | null = null, alreadyInOrder: string[] = []) {
    const fields: Record<string, string> = {};
    const ids = input.lines.map((l) => l.productId);
    ids.forEach((productId, i) => { if (ids.indexOf(productId) !== i) fields[`lines.${i}.productId`] = 'This product is already in the order.'; });
    check(fields);

    // Locking the customer makes two orders for them take turns, so both cannot slip under the credit limit.
    const customer = (await db.query(
      'select name, credit_limit_kobo::text as "limitKobo" from app.customers where company_id = $1 and id = $2 for update',
      [companyId, id(customerId)])).rows[0] as { name: string; limitKobo: string } | undefined;
    if (!customer) check({ customerId: 'We could not find this customer. Choose again.' });
    if (input.siteId) {
      const site = await db.query('select 1 from app.customer_sites where company_id = $1 and id = $2 and customer_id = $3 and active',
        [companyId, id(input.siteId), customerId]);
      if (!site.rows[0]) check({ siteId: 'This delivery place was removed. Choose another.' });
    }

    const products = new Map((await db.query<Product>(
      `select p.id, p.name, p.spec, p.unit, p.decimals, p.price_kobo::text as "priceKobo", p.active, p.track_stock as "trackStock",
         p.in_store::text as "inStore",
         coalesce((select sum(greatest(l.quantity - app.taken(l.company_id, l.order_id, l.product_id), 0)) from app.order_lines l
                   join app.orders o on o.company_id = l.company_id and o.id = l.order_id and o.revision = l.revision
                   where l.company_id = p.company_id and l.product_id = p.id and o.status <> 'CANCELLED'
                     and o.id is distinct from $3::uuid), 0)::text as promised,
         coalesce((select app.taken(p.company_id, $3::uuid, p.id) where $3::uuid is not null), 0)::text as taken
       from app.products p where p.company_id = $1 and p.id = any($2::uuid[])`, [companyId, ids, orderId])).rows.map((p) => [p.id, p]));

    const lines: Line[] = [];
    const short: { name: string; free: string; quantity: string; unit: string }[] = [];
    let listKobo = 0n;
    let productsKobo = 0n;
    input.lines.forEach((l, i) => {
      const p = products.get(l.productId);
      if (!p) { fields[`lines.${i}.productId`] = 'We could not find this product.'; return; }
      if (!p.active && !alreadyInOrder.includes(p.id)) { fields[`lines.${i}.productId`] = 'This product is no longer sold.'; return; }
      if (!isPositive(l.quantity)) { fields[`lines.${i}.quantity`] = 'Enter a number above zero.'; return; }
      if (!fits(l.quantity, p.decimals)) { fields[`lines.${i}.quantity`] = `${p.name} is sold in whole numbers.`; return; }
      if (Number(l.quantity) < Number(p.taken)) {
        fields[`lines.${i}.quantity`] = `${showQuantity(p.taken)} have already left the store for this order, so it cannot be less.`;
        return;
      }
      const listPriceKobo = BigInt(p.priceKobo);
      const priceKobo = BigInt(l.price);
      const totalKobo = lineTotal(l.quantity, priceKobo);
      listKobo += lineTotal(l.quantity, listPriceKobo);
      productsKobo += totalKobo;
      lines.push({ productId: p.id, name: p.name, spec: p.spec, unit: p.unit, decimals: p.decimals, quantity: l.quantity,
        listPriceKobo, priceKobo, totalKobo });
      if (p.trackStock) {
        const free = Number(p.inStore) - Number(p.promised);
        if (Number(l.quantity) - Number(p.taken) > free) short.push({ name: label(p), free: showQuantity(Math.max(free, 0).toFixed(3)), quantity: showQuantity(l.quantity), unit: p.unit });
      }
    });
    check(fields);

    const discountKobo = BigInt(input.discount);
    const transportKobo = BigInt(input.transport);
    if (discountKobo > productsKobo) check({ discount: 'The discount is more than the products cost.' });
    const vatKobo = vatOn(productsKobo - discountKobo, vatRateBp);
    const totalKobo = productsKobo - discountKobo + transportKobo + vatKobo;
    if (totalKobo >= 100000000000000n) check({ form: 'This order is too big for one order. Split it in two.' });
    if (totalKobo.toString() !== input.expectedTotal) {
      throw new Problem(409, 'TOTAL_CHANGED',
        `The total is now ${showMoney(totalKobo)} because a price or setting changed. Check it, then save again.`);
    }

    // Does the owner need to see this?
    const settings = await this.settings(db, companyId);
    const reasons: string[] = [];
    const given = listKobo - (productsKobo - discountKobo);
    if (settings.discountLimitBp !== null && listKobo > 0n && given * 10000n > BigInt(settings.discountLimitBp) * listKobo) reasons.push('DISCOUNT');
    const limitKobo = BigInt(customer!.limitKobo);
    const owedBefore = BigInt((await db.query(
      `select coalesce(sum(total_kobo - paid_kobo), 0)::text as owed from app.orders
       where company_id = $1 and customer_id = $2 and status <> 'CANCELLED' and id is distinct from $3::uuid`,
      [companyId, customerId, orderId])).rows[0].owed);
    const payFirst = limitKobo === 0n;
    if (!payFirst && settings.creditApproval && owedBefore + totalKobo > limitKobo) reasons.push('CREDIT');

    return { customer: customer!.name, lines, short, listKobo, productsKobo, discountKobo, transportKobo, vatRateBp, vatKobo, totalKobo,
      reasons, payFirst };
  }

  private decide(reasons: string[], me: Me) {
    if (!reasons.length) return { status: 'CONFIRMED', approvedBy: null, approvedByName: null, approvedAt: null };
    // The owner's own orders count as approved by them.
    if (me.role === 'OWNER') return { status: 'CONFIRMED', approvedBy: me.membershipId, approvedByName: me.name, approvedAt: new Date() };
    return { status: 'NEEDS_APPROVAL', approvedBy: null, approvedByName: null, approvedAt: null };
  }

  private why(reasons: string[]) {
    return reasons.map((r) => reasonWords[r] ?? r).join(' and ');
  }

  /** Plain words for what an edit changed, e.g. "Adhesive: 10 to 8 bags". */
  private describe(before: OrderRow, oldLines: { productId: string; name: string; spec: string; unit: string; quantity: string; priceKobo: string }[],
    priced: { lines: Line[]; discountKobo: bigint; transportKobo: bigint }, input: Fields) {
    const changes: string[] = [];
    for (const l of priced.lines) {
      const old = oldLines.find((o) => o.productId === l.productId);
      if (!old) { changes.push(`added ${label(l)}, ${showQuantity(l.quantity)} ${units(l.unit, l.quantity)}`); continue; }
      if (Number(old.quantity) !== Number(l.quantity)) changes.push(`${label(l)}: ${showQuantity(old.quantity)} to ${showQuantity(l.quantity)} ${units(l.unit, l.quantity)}`);
      if (BigInt(old.priceKobo) !== l.priceKobo) changes.push(`${label(l)} price: ${showMoney(old.priceKobo)} to ${showMoney(l.priceKobo)}`);
    }
    for (const old of oldLines) if (!priced.lines.some((l) => l.productId === old.productId)) changes.push(`removed ${label(old)}`);
    if (BigInt(before.discountKobo) !== priced.discountKobo) changes.push(`discount: ${showMoney(before.discountKobo)} to ${showMoney(priced.discountKobo)}`);
    if (BigInt(before.transportKobo) !== priced.transportKobo) changes.push(`transport: ${showMoney(before.transportKobo)} to ${showMoney(priced.transportKobo)}`);
    if (before.siteId !== input.siteId) changes.push(input.siteId ? 'delivery place changed' : 'delivery: customer collects');
    if (before.note !== input.note) changes.push('note changed');
    return changes;
  }

  private async saveLines(db: pg.PoolClient, companyId: string, orderId: string, revision: number, lines: Line[]) {
    await db.query(
      `insert into app.order_lines (company_id, order_id, revision, position, product_id, name, spec, unit, decimals, quantity,
         list_price_kobo, price_kobo, total_kobo)
       select $1, $2, $3, n, product_id, name, spec, unit, decimals, quantity, list_price_kobo, price_kobo, total_kobo
       from unnest($4::uuid[], $5::text[], $6::text[], $7::text[], $8::smallint[], $9::numeric[], $10::bigint[], $11::bigint[], $12::bigint[])
         with ordinality as t(product_id, name, spec, unit, decimals, quantity, list_price_kobo, price_kobo, total_kobo, n)`,
      [companyId, orderId, revision, lines.map((l) => l.productId), lines.map((l) => l.name), lines.map((l) => l.spec),
        lines.map((l) => l.unit), lines.map((l) => l.decimals), lines.map((l) => l.quantity),
        lines.map((l) => l.listPriceKobo.toString()), lines.map((l) => l.priceKobo.toString()), lines.map((l) => l.totalKobo.toString())]);
  }

  /** Tells the team that handles a stage that an order has reached it. */
  private async tellStage(db: pg.PoolClient, companyId: string, me: Me, orderId: string, number: number, customer: string, stageId: string, stageName: string) {
    const { team, people } = await teamOf(db, companyId, stageId);
    if (!team) return;
    await notify(db, companyId, { kind: 'MOVED', people, movesOnly: true, link: `board?order=${orderId}`,
      text: `${orderNo(me.prefix, number)} for ${customer} has reached ${stageName} (${team}).` });
  }

  private async event(db: pg.PoolClient, companyId: string, orderId: string, me: Me, action: string, details: string) {
    await db.query('insert into app.order_events (company_id, order_id, actor_id, actor_name, action, details) values ($1, $2, $3, $4, $5, $6)',
      [companyId, orderId, me.membershipId, me.name, action, details]);
  }

  /** Locks the order and checks nobody changed it since the person opened it, and that they may change it. */
  private async lock(db: pg.PoolClient, companyId: string, orderId: string, revision: number, me: Me) {
    const { rows } = await db.query<OrderRow>(
      `select o.id, o.number, o.customer_id as "customerId", o.site_id as "siteId", o.status, o.revision, o.created_by as "createdBy",
         c.name as customer, o.vat_rate_bp as "vatRateBp", o.list_kobo::text as "listKobo", o.total_kobo::text as "totalKobo",
         o.discount_kobo::text as "discountKobo", o.transport_kobo::text as "transportKobo", o.approval_reasons as "approvalReasons",
         o.approved_by as "approvedBy", o.approved_by_name as "approvedByName", o.approved_at as "approvedAt", o.pay_first as "payFirst",
         o.due_on::text as "dueOn", o.note, o.paid_kobo::text as "paidKobo"
       from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       where o.company_id = $1 and o.id = $2 for update of o`, [companyId, id(orderId)]);
    const order = rows[0];
    if (!order) throw notFound();
    if (order.status === 'CANCELLED') throw new Problem(409, 'ORDER_CANCELLED', 'This order was cancelled, so it cannot be changed.');
    if (me.role === 'SALES' && order.createdBy !== me.membershipId) throw notAllowed('the owner, a manager or the person who took the order');
    if (order.revision !== revision) throw new Problem(412, 'CHANGED', 'Someone else just changed this order. Look again, then retry.');
    return order;
  }
}
