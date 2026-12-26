import { Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type User } from './database.js';
import { Problem, id } from './problem.js';
import { addDays, lagosToday } from './values.js';

const TABS = ['sales', 'money', 'stock', 'staff'] as const;
type Tab = (typeof TABS)[number];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// A Lagos calendar day as a moment in time: '2026-12-01' → midnight in Lagos.
const START = (p: string) => `(${p}::date)::timestamp at time zone 'Africa/Lagos'`;
const END = (p: string) => `(${p}::date + 1)::timestamp at time zone 'Africa/Lagos'`;
// Only approved orders count as sales. Orders waiting for approval and cancelled ones do not.
const SOLD = `o.status = 'CONFIRMED'`;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;

/**
 * Reports for the owner and managers. Every figure is for the dates chosen (Lagos time),
 * and the main ones are compared with the same number of days just before.
 */
@Controller('v1/companies/:companyId/reports')
@UseGuards(SignedIn)
export class ReportsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  report(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('tab') tab?: string,
    @Query('from') from?: string, @Query('to') to?: string) {
    const which: Tab = TABS.includes(tab as Tab) ? (tab as Tab) : 'sales';
    const today = lagosToday();
    const end = to && DAY.test(to) ? to : today;
    const start = from && DAY.test(from) ? from : `${end.slice(0, 8)}01`;
    if (Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) throw new Problem(422, 'BAD_DATES', 'Choose real dates.');
    if (start > end) throw new Problem(422, 'BAD_DATES', 'The start date must be before the end date.');
    const days = daysBetween(start, end);
    if (days > 366 * 3) throw new Problem(422, 'BAD_DATES', 'Choose up to three years at a time.');
    // The same number of days just before, to compare with.
    const before = { from: addDays(start, -days), to: addDays(start, -1) };
    // Up to two months: one bar a day. Longer: one bar a month.
    const step = days <= 62 ? 'day' : 'month';
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER'], async (db) => {
      const period = { from: start, to: end, days, step, before, today };
      if (which === 'sales') return { period, ...(await this.sales(db, companyId, start, end, before, step)) };
      if (which === 'money') return { period, ...(await this.money(db, companyId, start, end, step, today)) };
      if (which === 'stock') return { period, ...(await this.stock(db, companyId, start, end)) };
      return { period, ...(await this.staff(db, companyId, start, end)) };
    });
  }

  private async totals(db: pg.PoolClient, companyId: string, from: string, to: string) {
    const sold = (await db.query(
      `select coalesce(sum(o.total_kobo), 0)::text as "salesKobo", count(*)::int as orders,
              coalesce(sum(o.products_kobo - o.discount_kobo), 0)::text as "productsKobo", coalesce(sum(o.vat_kobo), 0)::text as "vatKobo",
              coalesce(sum(o.transport_kobo), 0)::text as "transportKobo", coalesce(sum(o.discount_kobo + o.list_kobo - o.products_kobo), 0)::text as "givenKobo",
              count(distinct o.customer_id)::int as customers
       from app.orders o where o.company_id = $1 and ${SOLD} and o.created_at >= ${START('$2')} and o.created_at < ${END('$3')}`,
      [companyId, from, to])).rows[0];
    const received = (await db.query(
      `select coalesce(sum(amount_kobo), 0)::text as "receivedKobo" from app.payments
       where company_id = $1 and reversed_at is null and paid_on between $2::date and $3::date`, [companyId, from, to])).rows[0];
    return { ...sold, ...received };
  }

  private async sales(db: pg.PoolClient, companyId: string, from: string, to: string, before: { from: string; to: string }, step: string) {
    const now = await this.totals(db, companyId, from, to);
    const then = await this.totals(db, companyId, before.from, before.to);
    const buckets = (await db.query(
      `select b::date::text as start,
         (select coalesce(sum(o.total_kobo), 0) from app.orders o where o.company_id = $1 and ${SOLD}
            and o.created_at >= greatest(b, $2::date)::timestamp at time zone 'Africa/Lagos'
            and o.created_at < least(b + ('1 ' || $4)::interval, $3::date + 1)::timestamp at time zone 'Africa/Lagos')::text as kobo,
         (select count(*) from app.orders o where o.company_id = $1 and ${SOLD}
            and o.created_at >= greatest(b, $2::date)::timestamp at time zone 'Africa/Lagos'
            and o.created_at < least(b + ('1 ' || $4)::interval, $3::date + 1)::timestamp at time zone 'Africa/Lagos')::int as orders
       from generate_series(date_trunc($4, $2::date), $3::date, ('1 ' || $4)::interval) b order by b`,
      [companyId, from, to, step])).rows;
    const lines = `from app.order_lines l join app.orders o on o.company_id = l.company_id and o.id = l.order_id and o.revision = l.revision
       where l.company_id = $1 and ${SOLD} and o.created_at >= ${START('$2')} and o.created_at < ${END('$3')}`;
    const products = (await db.query(
      `select l.product_id as id, min(l.name) as name, min(l.spec) as spec, min(l.unit) as unit, sum(l.quantity)::text as quantity,
         sum(l.total_kobo)::text as kobo, count(distinct o.id)::int as orders
       ${lines} group by l.product_id order by sum(l.total_kobo) desc, min(l.name)`, [companyId, from, to])).rows;
    const customers = (await db.query(
      `select c.id, c.name, count(*)::int as orders, sum(o.total_kobo)::text as kobo
       from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       where o.company_id = $1 and ${SOLD} and o.created_at >= ${START('$2')} and o.created_at < ${END('$3')}
       group by c.id, c.name order by sum(o.total_kobo) desc, c.name`, [companyId, from, to])).rows;
    const waiting = (await db.query(
      `select count(*)::int as n, coalesce(sum(total_kobo), 0)::text as kobo from app.orders o
       where o.company_id = $1 and o.status = 'NEEDS_APPROVAL' and o.created_at >= ${START('$2')} and o.created_at < ${END('$3')}`,
      [companyId, from, to])).rows[0];
    return { now, then, buckets, products, customers, waiting };
  }

  private async money(db: pg.PoolClient, companyId: string, from: string, to: string, step: string, today: string) {
    const received = (await db.query(
      `select coalesce(sum(amount_kobo), 0)::text as "receivedKobo", count(*)::int as payments,
         coalesce(sum(amount_kobo) filter (where method = 'TRANSFER'), 0)::text as "transferKobo",
         coalesce(sum(amount_kobo) filter (where method = 'CASH'), 0)::text as "cashKobo",
         coalesce(sum(amount_kobo) filter (where method = 'POS'), 0)::text as "posKobo",
         coalesce(sum(amount_kobo) filter (where method = 'CHEQUE'), 0)::text as "chequeKobo",
         coalesce(sum(amount_kobo) filter (where method = 'OTHER'), 0)::text as "otherKobo"
       from app.payments where company_id = $1 and reversed_at is null and paid_on between $2::date and $3::date`,
      [companyId, from, to])).rows[0];
    const reversed = (await db.query(
      `select count(*)::int as n, coalesce(sum(amount_kobo), 0)::text as kobo from app.payments
       where company_id = $1 and reversed_at is not null and paid_on between $2::date and $3::date`, [companyId, from, to])).rows[0];
    const sold = (await db.query(
      `select coalesce(sum(o.total_kobo), 0)::text as kobo from app.orders o
       where o.company_id = $1 and ${SOLD} and o.created_at >= ${START('$2')} and o.created_at < ${END('$3')}`, [companyId, from, to])).rows[0].kobo;
    const buckets = (await db.query(
      `select b::date::text as start,
         (select coalesce(sum(p.amount_kobo), 0) from app.payments p where p.company_id = $1 and p.reversed_at is null
            and p.paid_on >= greatest(b, $2::date) and p.paid_on < least(b + ('1 ' || $4)::interval, $3::date + 1))::text as kobo
       from generate_series(date_trunc($4, $2::date), $3::date, ('1 ' || $4)::interval) b order by b`, [companyId, from, to, step])).rows;
    // What is owed today, by how late it is. Not tied to the dates chosen.
    const owed = `from app.orders o where o.company_id = $1 and ${SOLD} and o.paid_kobo < o.total_kobo`;
    const ages = (await db.query(
      `select coalesce(sum(o.total_kobo - o.paid_kobo) filter (where o.due_on >= $2::date), 0)::text as "notDue",
              coalesce(sum(o.total_kobo - o.paid_kobo) filter (where $2::date - o.due_on between 1 and 30), 0)::text as "late30",
              coalesce(sum(o.total_kobo - o.paid_kobo) filter (where $2::date - o.due_on between 31 and 60), 0)::text as "late60",
              coalesce(sum(o.total_kobo - o.paid_kobo) filter (where $2::date - o.due_on between 61 and 90), 0)::text as "late90",
              coalesce(sum(o.total_kobo - o.paid_kobo) filter (where $2::date - o.due_on > 90), 0)::text as "lateMore",
              coalesce(sum(o.total_kobo - o.paid_kobo), 0)::text as "totalKobo"
       ${owed}`, [companyId, today])).rows[0];
    const owing = (await db.query(
      `select c.id, c.name, c.phone, sum(o.total_kobo - o.paid_kobo)::text as "owedKobo",
         coalesce(sum(o.total_kobo - o.paid_kobo) filter (where o.due_on < $2::date), 0)::text as "lateKobo",
         min(o.due_on)::text as "oldestDue", count(*)::int as orders,
         (select max(p.paid_on)::text from app.payments p where p.company_id = c.company_id and p.customer_id = c.id and p.reversed_at is null) as "lastPaid"
       ${owed.replace('from app.orders o', 'from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id')}
       group by c.id, c.name, c.phone order by sum(o.total_kobo - o.paid_kobo) filter (where o.due_on < $2::date) desc nulls last,
         sum(o.total_kobo - o.paid_kobo) desc limit 50`, [companyId, today])).rows;
    return { received, reversed, soldKobo: sold, buckets, ages, owing };
  }

  private async stock(db: pg.PoolClient, companyId: string, from: string, to: string) {
    const products = (await db.query(
      `select p.id, p.name, p.spec, p.unit, p.track_stock as "trackStock", p.active, p.in_store::text as "inStore",
         p.price_kobo::text as "priceKobo", coalesce(pr.quantity, 0)::numeric(18, 3)::text as promised,
         case when p.track_stock then (p.in_store * p.price_kobo)::bigint else 0 end::text as "valueKobo",
         (p.track_stock and p.alert_at is not null and p.in_store <= p.alert_at) as low,
         coalesce(m.came_in, 0)::text as "cameIn", coalesce(m.corrected, 0)::text as corrected,
         coalesce(m.sent, 0)::text as sent, coalesce(m.returned, 0)::text as returned,
         coalesce(s.sold, 0)::text as sold
       from app.products p
       left join app.promised pr on pr.company_id = p.company_id and pr.product_id = p.id
       left join lateral (
         select sum(change) filter (where kind in ('OPENING', 'ADDED')) as came_in,
                sum(change) filter (where kind = 'CORRECTED') as corrected,
                -sum(change) filter (where kind in ('LOADED', 'UNLOADED')) as sent,
                sum(change) filter (where kind = 'RETURNED') as returned
         from app.stock_moves sm where sm.company_id = p.company_id and sm.product_id = p.id
           and sm.happened_on between $2::date and $3::date) m on true
       left join lateral (
         select sum(l.quantity) as sold from app.order_lines l
         join app.orders o on o.company_id = l.company_id and o.id = l.order_id and o.revision = l.revision
         where l.company_id = p.company_id and l.product_id = p.id and ${SOLD}
           and o.created_at >= ${START('$2')} and o.created_at < ${END('$3')}) s on true
       where p.company_id = $1 and (p.active or m.came_in is not null or m.sent is not null or s.sold is not null)
       order by p.active desc, (p.track_stock and p.in_store * p.price_kobo > 0) desc, p.in_store * p.price_kobo desc, p.name, p.spec`,
      [companyId, from, to])).rows;
    return { products };
  }

  private async staff(db: pg.PoolClient, companyId: string, from: string, to: string) {
    const people = (await db.query(
      `select m.id, m.display_name as name, m.role, m.active,
         coalesce(o.orders, 0)::int as orders, coalesce(o.kobo, 0)::text as "salesKobo", coalesce(o.waiting, 0)::int as waiting,
         coalesce(p.payments, 0)::int as payments, coalesce(p.kobo, 0)::text as "collectedKobo",
         coalesce(d.loaded, 0)::int as deliveries
       from app.memberships m
       left join lateral (
         select count(*) filter (where ${SOLD}) as orders, sum(o.total_kobo) filter (where ${SOLD}) as kobo,
                count(*) filter (where o.status = 'NEEDS_APPROVAL') as waiting
         from app.orders o where o.company_id = m.company_id and o.created_by = m.id
           and o.created_at >= ${START('$2')} and o.created_at < ${END('$3')}) o on true
       left join lateral (
         select count(*) as payments, sum(amount_kobo) as kobo from app.payments p
         where p.company_id = m.company_id and p.recorded_by = m.id and p.reversed_at is null
           and p.paid_on between $2::date and $3::date) p on true
       left join lateral (
         select count(*) as loaded from app.deliveries d
         where d.company_id = m.company_id and d.loaded_by = m.id and d.status <> 'CANCELLED'
           and d.created_at >= ${START('$2')} and d.created_at < ${END('$3')}) d on true
       where m.company_id = $1 and (m.active or o.orders > 0 or p.payments > 0 or d.loaded > 0)
       order by coalesce(o.kobo, 0) desc, m.display_name`, [companyId, from, to])).rows;
    return { people };
  }
}
