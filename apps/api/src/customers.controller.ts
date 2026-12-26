import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Role, type User } from './database.js';
import { Problem, id, notAllowed, notFound, parse } from './problem.js';
import { likePattern, naira, optionalText, phone, showMoney } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const version = z.number().int().positive();

const contact = z.object({
  name: z.string().trim().min(1, 'Enter the company or person’s name.').max(120, 'That name is too long.'),
  contactName: optionalText(120),
  phone: phone(),
  email: z.union([z.literal(''), z.string().trim().toLowerCase().pipe(z.email('Enter a correct email, or leave it empty.'))]).default(''),
});
const site = z.object({
  address: z.string().trim().min(3, 'Enter where we deliver.').max(300, 'That is too long.'),
  landmark: optionalText(200),
  receiverName: z.string().trim().min(1, 'Enter who will receive the goods.').max(120, 'That name is too long.'),
  receiverPhone: phone('Enter their phone number.'),
});
const newCustomer = contact.extend({
  requestId: z.uuid(),
  address: site.shape.address,
  landmark: site.shape.landmark,
  receiverIsContact: z.boolean().default(true),
  receiverName: optionalText(120),
  receiverPhone: z.string().trim().max(32).default(''),
  creditLimit: naira('Enter an amount, or 0.', { zeroAllowed: true }).default('0'),
});
const SITE_COLUMNS = `id, address, landmark, receiver_name as "receiverName", receiver_phone as "receiverPhone", version`;

@Controller('v1/companies/:companyId/customers')
@UseGuards(SignedIn)
export class CustomersController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  list(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('q') q?: string) {
    const digits = typeof q === 'string' ? q.replace(/\D/g, '') : '';
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const { rows } = await db.query(
        `select c.id, c.name, c.contact_name as "contactName", c.phone, c.credit_limit_kobo::text as "creditLimitKobo",
           (select s.address from app.customer_sites s where s.company_id = c.company_id and s.customer_id = c.id and s.active
            order by s.created_at limit 1) as "mainAddress"
         from app.customers c
         where c.company_id = $1 and ($2::text is null or c.name ilike $2 or c.contact_name ilike $2
           or (length($3) >= 3 and regexp_replace(c.phone, '\\D', '', 'g') like '%' || $3 || '%'))
         order by lower(c.name), c.id limit 201`, [companyId, likePattern(q), digits]);
      return { items: rows.slice(0, 200), more: rows.length > 200 };
    });
  }

  @Post()
  create(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(newCustomer, body);
    const receiver = input.receiverIsContact
      ? { name: input.contactName || input.name, phone: input.phone }
      : { name: input.receiverName, phone: input.receiverPhone };
    const fields: Record<string, string> = {};
    if (!receiver.name) fields.receiverName = 'Enter who will receive the goods.';
    if (!phone().safeParse(receiver.phone).success) fields.receiverPhone = 'Enter their phone number.';
    if (Object.keys(fields).length) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', fields);

    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      if (input.creditLimit !== '0' && me.role !== 'OWNER') throw notAllowed('the owner');
      const { rows } = await db.query(
        `insert into app.customers (company_id, name, contact_name, phone, email, credit_limit_kobo, request_id, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (company_id, request_id) do nothing returning id`,
        [companyId, input.name, input.contactName, input.phone, input.email, input.creditLimit, input.requestId, me.membershipId]);
      if (!rows[0]) {
        const again = await db.query('select id from app.customers where company_id = $1 and request_id = $2', [companyId, input.requestId]);
        return { id: again.rows[0].id as string };
      }
      await db.query(
        `insert into app.customer_sites (company_id, customer_id, address, landmark, receiver_name, receiver_phone, request_id)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [companyId, rows[0].id, input.address, input.landmark, receiver.name, receiver.phone, input.requestId]);
      await this.database.addHistory(db, companyId, me, 'CUSTOMER_ADDED',
        input.creditLimit === '0' ? input.name : `${input.name}, credit limit ${showMoney(input.creditLimit)}`);
      return { id: rows[0].id as string };
    });
  }

  @Get(':customerId')
  one(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const customer = (await db.query(
        `select id, name, contact_name as "contactName", phone, email, credit_limit_kobo::text as "creditLimitKobo", version
         from app.customers where company_id = $1 and id = $2`, [companyId, id(customerId)])).rows[0];
      if (!customer) throw notFound();
      const sites = (await db.query(
        `select ${SITE_COLUMNS} from app.customer_sites where company_id = $1 and customer_id = $2 and active order by created_at, id`,
        [companyId, customerId])).rows;
      const money = (await db.query(
        `select coalesce(sum(total_kobo - paid_kobo), 0)::text as "owedKobo",
                coalesce(sum(total_kobo - paid_kobo) filter (where paid_kobo < total_kobo and due_on < (now() at time zone 'Africa/Lagos')::date), 0)::text as "lateKobo",
                coalesce(sum(total_kobo) filter (where created_at >= date_trunc('year', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'), 0)::text as "yearKobo",
                count(*)::int as orders
         from app.orders where company_id = $1 and customer_id = $2 and status <> 'CANCELLED'`, [companyId, customerId])).rows[0];
      const orders = (await db.query(
        `select o.id, o.number, o.status, o.created_at as "createdAt", o.total_kobo::text as "totalKobo",
           (o.total_kobo - o.paid_kobo)::text as "owedKobo", o.pay_first as "payFirst", o.due_on::text as "dueOn",
           (select string_agg(l.name || case when l.spec <> '' then ' ' || l.spec else '' end, ', ' order by l.position)
            from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision) as what
         from app.orders o where o.company_id = $1 and o.customer_id = $2 order by o.number desc limit 20`, [companyId, customerId])).rows;
      const payments = (await db.query(
        `select p.id, p.number, p.amount_kobo::text as "amountKobo", p.method, p.paid_on::text as "paidOn", p.reversed_at is not null as reversed,
           (select array_agg(o.number order by o.number) from app.payment_parts pp join app.orders o on o.company_id = pp.company_id
              and o.id = pp.order_id where pp.company_id = p.company_id and pp.payment_id = p.id) as orders
         from app.payments p where p.company_id = $1 and p.customer_id = $2 order by p.number desc limit 10`, [companyId, customerId])).rows;
      const lastReminder = (await db.query(
        'select sent_at as at, sent_by_name as by from app.reminders where company_id = $1 and customer_id = $2 order by sent_at desc limit 1',
        [companyId, customerId])).rows[0] ?? null;
      return { customer, sites, money, orders, payments, lastReminder };
    });
  }

  @Patch(':customerId')
  edit(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string, @Body() body: unknown) {
    const input = parse(contact.extend({ version }), body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      await this.lock(db, companyId, customerId, input.version);
      await db.query(
        `update app.customers set name = $3, contact_name = $4, phone = $5, email = $6, version = version + 1
         where company_id = $1 and id = $2`, [companyId, customerId, input.name, input.contactName, input.phone, input.email]);
      await this.database.addHistory(db, companyId, me, 'CUSTOMER_EDITED', input.name);
      return { done: true };
    });
  }

  @Post(':customerId/credit')
  @HttpCode(200)
  credit(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string, @Body() body: unknown) {
    const input = parse(z.object({ version, creditLimit: naira('Enter an amount, or 0.', { zeroAllowed: true }) }), body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const before = await this.lock(db, companyId, customerId, input.version);
      await db.query('update app.customers set credit_limit_kobo = $3, version = version + 1 where company_id = $1 and id = $2',
        [companyId, customerId, input.creditLimit]);
      await this.database.addHistory(db, companyId, me, 'CREDIT_LIMIT_CHANGED',
        `${before.name}: ${showMoney(before.creditLimitKobo)} to ${showMoney(input.creditLimit)}`);
      return { done: true };
    });
  }

  @Post(':customerId/sites')
  addSite(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string, @Body() body: unknown) {
    const input = parse(site.extend({ requestId: z.uuid() }), body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const customer = (await db.query('select name from app.customers where company_id = $1 and id = $2', [companyId, id(customerId)])).rows[0];
      if (!customer) throw notFound();
      const { rows } = await db.query(
        `insert into app.customer_sites (company_id, customer_id, address, landmark, receiver_name, receiver_phone, request_id)
         values ($1, $2, $3, $4, $5, $6, $7) on conflict (company_id, request_id) do nothing returning id`,
        [companyId, customerId, input.address, input.landmark, input.receiverName, input.receiverPhone, input.requestId]);
      if (rows[0]) await this.database.addHistory(db, companyId, me, 'SITE_ADDED', `${customer.name}: ${input.address}`);
      return { done: true };
    });
  }

  @Patch(':customerId/sites/:siteId')
  editSite(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string,
    @Param('siteId') siteId: string, @Body() body: unknown) {
    const input = parse(site.extend({ version }), body);
    return this.changeSite(user, companyId, customerId, siteId, input.version, async (db, name) => {
      await db.query(
        `update app.customer_sites set address = $3, landmark = $4, receiver_name = $5, receiver_phone = $6, version = version + 1
         where company_id = $1 and id = $2`, [companyId, siteId, input.address, input.landmark, input.receiverName, input.receiverPhone]);
      return ['SITE_EDITED', `${name}: ${input.address}`];
    });
  }

  @Post(':customerId/sites/:siteId/remove')
  @HttpCode(200)
  removeSite(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string,
    @Param('siteId') siteId: string, @Body() body: unknown) {
    const input = parse(z.object({ version }), body);
    return this.changeSite(user, companyId, customerId, siteId, input.version, async (db, name, address) => {
      const left = await db.query('select count(*)::int as n from app.customer_sites where company_id = $1 and customer_id = $2 and active',
        [companyId, customerId]);
      if (left.rows[0].n <= 1) throw new Problem(409, 'LAST_SITE', 'A customer needs at least one delivery place. Add another one first.');
      await db.query('update app.customer_sites set active = false, version = version + 1 where company_id = $1 and id = $2', [companyId, siteId]);
      return ['SITE_REMOVED', `${name}: ${address}`];
    });
  }

  private changeSite(user: User, companyId: string, customerId: string, siteId: string, expected: number,
    work: (db: pg.PoolClient, customer: string, address: string) => Promise<[string, string]>) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      // Locking the customer makes two people removing places take turns.
      const customer = (await db.query('select name from app.customers where company_id = $1 and id = $2 for update',
        [companyId, id(customerId)])).rows[0];
      if (!customer) throw notFound();
      const place = (await db.query(
        'select address, version from app.customer_sites where company_id = $1 and customer_id = $2 and id = $3 and active for update',
        [companyId, customerId, id(siteId)])).rows[0];
      if (!place) throw notFound();
      if (place.version !== expected) throw new Problem(412, 'CHANGED', 'Someone else just changed this place. Look again, then retry.');
      const [action, details] = await work(db, customer.name, place.address);
      await this.database.addHistory(db, companyId, me, action, details);
      return { done: true };
    });
  }

  private async lock(db: pg.PoolClient, companyId: string, customerId: string, expected: number) {
    const { rows } = await db.query(
      'select name, credit_limit_kobo::text as "creditLimitKobo", version from app.customers where company_id = $1 and id = $2 for update',
      [companyId, id(customerId)]);
    if (!rows[0]) throw notFound();
    if (rows[0].version !== expected) throw new Problem(412, 'CHANGED', 'Someone else just changed this customer. Look again, then retry.');
    return rows[0] as { name: string; creditLimitKobo: string };
  }
}
