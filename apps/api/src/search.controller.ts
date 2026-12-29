import { Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Role, type User } from './database.js';
import { id } from './problem.js';
import { likePattern } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const EACH = 5;

/**
 * One search box for the whole company: orders, customers, products, payments and deliveries.
 * It runs as the signed-in person, so the database's own rules decide what they may find:
 * nobody can find anything their role cannot already open.
 */
@Controller('v1/companies/:companyId/search')
@UseGuards(SignedIn)
export class SearchController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  search(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('q') q?: string) {
    const text = typeof q === 'string' ? q.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
    const none = { items: [], more: false };
    const empty = { orders: none, customers: none, products: none, payments: none, deliveries: none };
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      if (text.length < 2 && !/^\d$/.test(text)) return { q: text, ...empty };
      const like = likePattern(text);
      // "LE-1042", "le1042" or "1042" all mean order 1042. "R-0004" is a receipt, "WB-0003" a waybill (older ones said "D-0003").
      const waybill = /^wb-?\d/i.test(text) && me.prefix !== 'WB';
      const orderNumber = waybill ? undefined : /^(?:[a-z]{2,4}-?)?(\d{1,9})$/i.exec(text)?.[1];
      const receipt = /^(?:r-?)?(\d{1,9})$/i.exec(text)?.[1];
      const delivery = /^(?:wb-?|d-?)?(\d{1,9})$/i.exec(text)?.[1];
      const digits = text.replace(/\D/g, '');
      const num = (s?: string) => (s ? Number(s) : null);

      const orders = (await db.query(
        `select o.id, o.number, o.status, c.name as customer, o.total_kobo::text as "totalKobo", o.created_at as "createdAt"
         from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         where o.company_id = $1 and (o.number = $3 or c.name ilike $2)
         order by (o.number = $3) desc nulls last, o.number desc limit $4`, [companyId, like, num(orderNumber), EACH + 1])).rows;
      const customers = (await db.query(
        `select c.id, c.name, c.contact_name as "contactName", c.phone
         from app.customers c
         where c.company_id = $1 and (c.name ilike $2 or c.contact_name ilike $2
           or (length($3) >= 3 and regexp_replace(c.phone, '\\D', '', 'g') like '%' || $3 || '%'))
         order by (lower(c.name) like lower($4) || '%') desc, lower(c.name) limit $5`, [companyId, like, digits, text, EACH + 1])).rows;
      const products = (await db.query(
        `select p.id, p.name, p.spec, p.unit, p.price_kobo::text as "priceKobo"
         from app.products p
         where p.company_id = $1 and p.active and (p.name ilike $2 or p.spec ilike $2 or (p.name || ' ' || p.spec) ilike $2)
         order by (lower(p.name) like lower($3) || '%') desc, lower(p.name), lower(p.spec) limit $4`, [companyId, like, text, EACH + 1])).rows;
      const payments = (await db.query(
        `select p.id, p.number, p.amount_kobo::text as "amountKobo", p.paid_on::text as "paidOn", c.name as customer,
           p.reversed_at is not null as reversed
         from app.payments p join app.customers c on c.company_id = p.company_id and c.id = p.customer_id
         where p.company_id = $1 and (p.number = $3 or (length($4) >= 3 and p.reference ilike $2) or c.name ilike $2)
         order by (p.number = $3) desc nulls last, p.number desc limit $5`,
        [companyId, like, /^r/i.test(text) || /^\d+$/.test(text) ? num(receipt) : null, text, EACH + 1])).rows;
      const deliveries = (await db.query(
        `select d.id, d.number, d.status, o.number as "orderNumber", c.name as customer, d.driver_name as driver, d.vehicle
         from app.deliveries d join app.orders o on o.company_id = d.company_id and o.id = d.order_id
           join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         where d.company_id = $1 and (d.number = $3 or d.driver_name ilike $2 or d.vehicle ilike $2
           or replace(d.vehicle, ' ', '') ilike replace($2, ' ', '') or c.name ilike $2)
         order by (d.number = $3) desc nulls last, d.number desc limit $4`,
        [companyId, like, /^(?:d|wb)/i.test(text) || /^\d+$/.test(text) ? num(delivery) : null, EACH + 1])).rows;

      const cut = <T>(rows: T[]) => ({ items: rows.slice(0, EACH), more: rows.length > EACH });
      return { q: text, orders: cut(orders), customers: cut(customers), products: cut(products), payments: cut(payments), deliveries: cut(deliveries) };
    });
  }
}
