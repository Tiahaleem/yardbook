import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Role, type User } from './database.js';
import { id, notFound, parse, Problem } from './problem.js';
import { ensureLink } from './share.controller.js';
import { orderNo, showMoney } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];

/** A customer's approved orders that still have money owing, oldest due first. Drafts and cancelled orders are never chased. */
async function unpaid(db: pg.PoolClient, companyId: string, customerId: string) {
  return (await db.query<{ id: string; number: number; owedKobo: string; dueOn: string; daysLate: number }>(
    `select id, number, (total_kobo - paid_kobo)::text as "owedKobo", due_on::text as "dueOn",
       greatest(0, (now() at time zone 'Africa/Lagos')::date - due_on)::int as "daysLate"
     from app.orders where company_id = $1 and customer_id = $2 and status = 'CONFIRMED' and paid_kobo < total_kobo
     order by due_on, number`, [companyId, customerId])).rows;
}

@Controller('v1/companies/:companyId/customers/:customerId')
@UseGuards(SignedIn)
export class RemindersController {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Everything the reminder message needs, plus when this customer was last reminded. */
  @Get('reminder')
  prepare(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const customer = (await db.query(
        'select id, name, contact_name as "contactName", phone from app.customers where company_id = $1 and id = $2', [companyId, id(customerId)])).rows[0];
      if (!customer) throw notFound();
      const company = (await db.query(
        `select name, bank_name as "bankName", account_name as "accountName", account_number as "accountNumber" from app.companies where id = $1`,
        [companyId])).rows[0];
      const orders = await unpaid(db, companyId, customerId);
      const last = (await db.query(
        `select sent_at as at, sent_by_name as by from app.reminders where company_id = $1 and customer_id = $2 order by sent_at desc limit 1`,
        [companyId, customerId])).rows[0] ?? null;
      return {
        customer, company, prefix: me.prefix, orders, last,
        owedKobo: orders.reduce((sum, o) => sum + BigInt(o.owedKobo), 0n).toString(),
        late: orders.some((o) => o.daysLate > 0),
      };
    });
  }

  /**
   * Pressed "Open WhatsApp": records the reminder and gives a private link to each unpaid invoice
   * (at most 10, the oldest due first), to put at the end of the message.
   */
  @Post('reminders')
  @HttpCode(200)
  send(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string, @Body() body: unknown) {
    const input = parse(z.object({ tone: z.enum(['FRIENDLY', 'PAST_DUE']), links: z.boolean().default(true) }), body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const customer = (await db.query<{ name: string }>('select name from app.customers where company_id = $1 and id = $2',
        [companyId, id(customerId)])).rows[0];
      if (!customer) throw notFound();
      const orders = await unpaid(db, companyId, customerId);
      if (!orders.length) throw new Problem(409, 'NOTHING_OWED', `${customer.name} does not owe anything right now.`);
      const owed = orders.reduce((sum, o) => sum + BigInt(o.owedKobo), 0n);
      await db.query(
        `insert into app.reminders (company_id, customer_id, owed_kobo, tone, sent_by, sent_by_name) values ($1, $2, $3, $4, $5, $6)`,
        [companyId, customerId, owed.toString(), input.tone, me.membershipId, me.name]);
      await this.database.addHistory(db, companyId, me, 'REMINDER_SENT',
        `${input.tone === 'PAST_DUE' ? 'Past-due' : 'Friendly'} WhatsApp reminder to ${customer.name} for ${showMoney(owed)}`);
      const links: { number: number; token: string }[] = [];
      if (input.links) {
        for (const o of orders.slice(0, 10)) {
          links.push({ number: o.number, token: await ensureLink(this.database, db, me, companyId, 'INVOICE', o.id, `invoice ${orderNo(me.prefix, o.number)}`) });
        }
      }
      return { links };
    });
  }
}
