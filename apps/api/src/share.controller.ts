import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Me, type Role, type User } from './database.js';
import { id, notFound, parse, Problem } from './problem.js';
import { deliveryNo, orderNo, receiptNo } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const KINDS = ['INVOICE', 'RECEIPT', 'DELIVERY', 'DELIVERY_INVOICE', 'PRICES', 'STATEMENT'] as const;
type Kind = (typeof KINDS)[number];
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-01.');
const which = z.object({ kind: z.enum(KINDS), id: z.string().uuid() });
// A statement link remembers the dates it covers. No "from" means from the start; no "to" means up to the day it is opened.
const making = which.extend({ from: DAY.nullable().optional(), to: DAY.nullable().optional() });
const TOKEN = /^[A-Za-z0-9_-]{24}$/;

/** The document a link points at, as named in History: "invoice LE-1042", "receipt R-0004", "waybill WB-0003". */
async function nameOf(db: pg.PoolClient, me: Me, companyId: string, kind: Kind, targetId: string) {
  if (kind === 'PRICES') {
    // The price list belongs to the company itself.
    if (targetId !== companyId) throw notFound();
    return 'the price list';
  }
  if (kind === 'STATEMENT') {
    const customer = (await db.query<{ name: string }>('select name from app.customers where company_id = $1 and id = $2', [companyId, targetId])).rows[0];
    if (!customer) throw notFound();
    return `the statement for ${customer.name}`;
  }
  const table = kind === 'INVOICE' ? 'orders' : kind === 'RECEIPT' ? 'payments' : 'deliveries';
  // Runs as the signed-in person, so they can only link a document they can already open.
  const row = (await db.query<{ number: number }>(`select number from app.${table} where company_id = $1 and id = $2`,
    [companyId, targetId])).rows[0];
  if (!row) throw notFound();
  return kind === 'INVOICE' ? `invoice ${orderNo(me.prefix, row.number)}`
    : kind === 'RECEIPT' ? `receipt ${receiptNo(row.number)}`
    : kind === 'DELIVERY_INVOICE' ? `invoice and waybill ${deliveryNo(row.number)}` : `waybill ${deliveryNo(row.number)}`;
}

/**
 * The document's working link, made the first time (and written in History then).
 * The caller must already have checked that the person can open the document.
 */
export async function ensureLink(database: Database, db: pg.PoolClient, me: Me, companyId: string, kind: Kind, targetId: string, name: string) {
  const made = await db.query(
    `insert into app.share_links (token, company_id, kind, target_id, created_by, created_by_name)
     values ($1, $2, $3, $4, $5, $6) on conflict (company_id, kind, target_id) where stopped_at is null and kind <> 'STATEMENT' do nothing`,
    [randomBytes(18).toString('base64url'), companyId, kind, targetId, me.membershipId, me.name]);
  if (made.rowCount) await database.addHistory(db, companyId, me, 'LINK_MADE', `Customer link for ${name}`);
  return (await db.query<{ token: string }>(
    'select token from app.share_links where company_id = $1 and kind = $2 and target_id = $3 and stopped_at is null',
    [companyId, kind, targetId])).rows[0]!.token;
}

const LINK = `select token, created_at as "createdAt", created_by_name as "createdBy", opened_count as opens,
  last_opened_at as "lastOpenedAt", period_from::text as "from", period_to::text as "to" from app.share_links
  where company_id = $1 and kind = $2 and target_id = $3 and stopped_at is null order by created_at desc limit 1`;

/** Staff make, look at and switch off the customer link for one document. */
@Controller('v1/companies/:companyId/links')
@UseGuards(SignedIn)
export class LinksController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  current(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query() query: unknown) {
    const input = parse(which, query);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      await nameOf(db, me, companyId, input.kind, input.id);
      return { link: (await db.query(LINK, [companyId, input.kind, input.id])).rows[0] ?? null };
    });
  }

  /** Gives the document's working link, making one the first time. */
  @Post()
  @HttpCode(200)
  make(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(making, body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      if (input.kind === 'STATEMENT') {
        // A new link for each statement sent, since each covers its own dates.
        const name = await nameOf(db, me, companyId, input.kind, input.id);
        await db.query(
          `insert into app.share_links (token, company_id, kind, target_id, created_by, created_by_name, period_from, period_to)
           values ($1, $2, 'STATEMENT', $3, $4, $5, $6, $7)`,
          [randomBytes(18).toString('base64url'), companyId, input.id, me.membershipId, me.name, input.from ?? null, input.to ?? null]);
        await this.database.addHistory(db, companyId, me, 'LINK_MADE', `Customer link for ${name}`);
        return { link: (await db.query(LINK, [companyId, input.kind, input.id])).rows[0] };
      }
      await ensureLink(this.database, db, me, companyId, input.kind, input.id, await nameOf(db, me, companyId, input.kind, input.id));
      return { link: (await db.query(LINK, [companyId, input.kind, input.id])).rows[0] };
    });
  }

  /** Switches the link off. Anyone who has it sees "this link was switched off" from now on. */
  @Post('stop')
  @HttpCode(200)
  stop(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(which, body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const name = await nameOf(db, me, companyId, input.kind, input.id);
      const stopped = await db.query(
        `update app.share_links set stopped_at = now(), stopped_by_name = $4
         where company_id = $1 and kind = $2 and target_id = $3 and stopped_at is null`,
        [companyId, input.kind, input.id, me.name]);
      if (stopped.rowCount) await this.database.addHistory(db, companyId, me, 'LINK_STOPPED', `Customer link for ${name}`);
      return { link: null };
    });
  }
}

/** For the customer: no account needed. The code from the link opens that one document and nothing else. */
@Controller('v1/shared')
export class SharedController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Post()
  @HttpCode(200)
  async open(@Body() body: unknown) {
    const token = (body as { token?: unknown } | null)?.token;
    const gone = new Problem(404, 'LINK_GONE', 'This link does not work. It may have been switched off. Ask the seller to send it again.');
    if (typeof token !== 'string' || !TOKEN.test(token)) throw gone;
    const doc = await this.database.asSystem(async (db) =>
      (await db.query<{ doc: unknown }>('select app.open_shared($1) as doc', [token])).rows[0]?.doc);
    if (!doc) throw gone;
    return doc;
  }
}
