import { Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type User } from './database.js';
import { id, notFound } from './problem.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A customer's statement for any dates: balance brought forward, every order and payment, running balance. */
@Controller('v1/companies/:companyId/customers/:customerId/statement')
@UseGuards(SignedIn)
export class StatementController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  show(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('customerId') customerId: string,
    @Query('from') from?: string, @Query('to') to?: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER', 'SALES'], async (db, me) => {
      const statement = (await db.query('select app.customer_statement($1, $2, $3) as s',
        [id(customerId), from && DAY.test(from) ? from : null, to && DAY.test(to) ? to : null])).rows[0]?.s;
      if (!statement) throw notFound();
      return { ...statement, prefix: me.prefix };
    });
  }
}

/** The price list: every product still sold, for anyone in the company to see, print or share. */
@Controller('v1/companies/:companyId/prices')
@UseGuards(SignedIn)
export class PricesController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  list(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER', 'MANAGER', 'SALES'], async (db) => {
      const company = (await db.query('select name, phone, address from app.companies where id = $1', [companyId])).rows[0];
      const products = (await db.query(
        `select id, name, spec, unit, price_kobo::text as "priceKobo" from app.products where company_id = $1 and active order by name, spec`,
        [companyId])).rows;
      return { company, products, asOf: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date()) };
    });
  }
}
