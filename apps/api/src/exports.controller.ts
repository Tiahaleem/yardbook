import { Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type User } from './database.js';
import { id, Problem } from './problem.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Full lists for "Download for Excel". Owner and managers only: a whole customer list with phone
 * numbers, or every payment, should not leave with someone who only takes orders.
 */
@Controller('v1/companies/:companyId/export')
@UseGuards(SignedIn)
export class ExportsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get(':what')
  list(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('what') what: string,
    @Query('from') fromText?: string, @Query('to') toText?: string) {
    const from = fromText && DAY.test(fromText) ? fromText : '2000-01-01';
    const to = toText && DAY.test(toText) ? toText : '2100-12-31';
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER'], async (db, me) => {
      const prefix = me.prefix;
      if (what === 'orders') {
        return { prefix, rows: (await db.query(
          `select o.number, (o.created_at at time zone 'Africa/Lagos')::date::text as day, c.name as customer, c.phone, o.status,
             (select string_agg(l.name || case when l.spec <> '' then ' ' || l.spec else '' end || ' × ' || trim(trailing '.' from trim(trailing '0' from l.quantity::text)), ', ' order by l.position)
              from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision) as products,
             o.total_kobo::text as "totalKobo", o.paid_kobo::text as "paidKobo", (o.total_kobo - o.paid_kobo)::text as "owedKobo",
             o.due_on::text as "dueOn", o.created_by_name as "takenBy", coalesce(s.address, 'Collected at the store') as "deliverTo"
           from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
           left join app.customer_sites s on s.company_id = o.company_id and s.id = o.site_id
           where o.company_id = $1 and (o.created_at at time zone 'Africa/Lagos')::date between $2 and $3
           order by o.number`, [companyId, from, to])).rows };
      }
      if (what === 'payments') {
        return { prefix, rows: (await db.query(
          `select p.number, p.paid_on::text as "paidOn", c.name as customer, p.amount_kobo::text as "amountKobo", p.method, p.reference,
             (select string_agg(o.number::text, ' ' order by o.number) from app.payment_parts pp join app.orders o
                on o.company_id = pp.company_id and o.id = pp.order_id where pp.company_id = p.company_id and pp.payment_id = p.id) as orders,
             p.recorded_by_name as "recordedBy", p.reversed_at is not null as reversed
           from app.payments p join app.customers c on c.company_id = p.company_id and c.id = p.customer_id
           where p.company_id = $1 and p.paid_on between $2 and $3 order by p.number`, [companyId, from, to])).rows };
      }
      if (what === 'customers') {
        return { prefix, rows: (await db.query(
          `select c.name, c.contact_name as "contactName", c.phone, c.email, c.credit_limit_kobo::text as "creditLimitKobo",
             coalesce(sum(o.total_kobo - o.paid_kobo) filter (where o.status <> 'CANCELLED'), 0)::text as "owedKobo",
             coalesce(sum(o.total_kobo - o.paid_kobo) filter (where o.status <> 'CANCELLED' and o.paid_kobo < o.total_kobo
               and o.due_on < (now() at time zone 'Africa/Lagos')::date), 0)::text as "lateKobo",
             count(o.id) filter (where o.status <> 'CANCELLED')::int as orders,
             max((o.created_at at time zone 'Africa/Lagos')::date)::text as "lastOrder"
           from app.customers c left join app.orders o on o.company_id = c.company_id and o.customer_id = c.id
           where c.company_id = $1 group by c.id order by c.name`, [companyId])).rows };
      }
      if (what === 'products') {
        return { prefix, rows: (await db.query(
          `select p.name, p.spec, p.unit, p.price_kobo::text as "priceKobo", p.track_stock as "trackStock",
             trim(trailing '.' from trim(trailing '0' from p.in_store::text)) as "inStore",
             trim(trailing '.' from trim(trailing '0' from coalesce(p.alert_at::text, ''))) as "alertAt", p.active
           from app.products p where p.company_id = $1 order by p.active desc, p.name, p.spec`, [companyId])).rows };
      }
      throw new Problem(404, 'NOT_FOUND', 'There is no such list to download.');
    });
  }
}
