import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Role, type User } from './database.js';
import { Problem, id, notFound, parse } from './problem.js';
import { amount, fits, isPositive, lagosToday, likePattern, naira, optionalAmount, optionalText, showMoney, showQuantity } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const LEADERS: Role[] = ['OWNER', 'MANAGER'];
const LOW = 'track_stock and alert_at is not null and in_store <= alert_at';
const COLUMNS = `id, name, spec, unit, decimals, price_kobo::text as "priceKobo", track_stock as "trackStock",
  in_store::text as "inStore", alert_at::text as "alertAt", active, version, (${LOW}) as low,
  coalesce((select pr.quantity from app.promised pr where pr.company_id = products.company_id and pr.product_id = products.id), 0)::numeric(18, 3)::text as promised`;

const details = z.object({
  name: z.string().trim().min(1, 'Enter the product name.').max(120, 'That name is too long.'),
  spec: optionalText(120),
  unit: z.string().trim().min(1, 'Enter how you sell it, such as piece or bag.').max(30, 'That is too long.'),
  partAmounts: z.boolean().default(false),
  price: naira('Enter the price for one, such as 21000.'),
  trackStock: z.boolean().default(true),
  alertAt: optionalAmount('Enter a number, such as 15.').default(null),
});
const newProduct = details.extend({ requestId: z.uuid(), inStore: optionalAmount('Enter a number, such as 30.').default(null) });
const note = optionalText(300);
const stockChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ADDED'), requestId: z.uuid(), quantity: amount('Enter how many came in.'),
    date: z.iso.date('Choose a date.').optional(), note }),
  z.object({ kind: z.literal('CORRECTED'), requestId: z.uuid(), counted: amount('Enter how many you counted.'),
    expected: amount('Reload the page and try again.'),
    reason: z.string().trim().min(1, 'Choose why it is different.').max(120, 'That is too long.'), note }),
], 'Choose what you are doing.');

function checkAmounts(input: { partAmounts: boolean; alertAt: string | null; inStore?: string | null }) {
  const decimals = input.partAmounts ? 3 : 0;
  const fields: Record<string, string> = {};
  const whole = 'Use a whole number, or tick “Allow part amounts”.';
  if (input.inStore && !fits(input.inStore, decimals)) fields.inStore = whole;
  if (input.alertAt && !fits(input.alertAt, decimals)) fields.alertAt = whole;
  if (Object.keys(fields).length) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', fields);
  return decimals;
}

const label = (p: { name: string; spec: string }) => (p.spec ? `${p.name}, ${p.spec}` : p.name);
const isDuplicateName = (e: unknown) => (e as { constraint?: string }).constraint === 'products_unique_name';
const duplicateName = () => new Problem(409, 'DUPLICATE', 'This product is already on your list. Search for it, or use another size or type.',
  { name: 'Already on your list.' });

@Controller('v1/companies/:companyId/products')
@UseGuards(SignedIn)
export class ProductsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  list(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('q') q?: string, @Query('show') show?: string) {
    const view = ['low', 'made', 'archived'].includes(show ?? '') ? show! : 'all';
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const { rows } = await db.query(
        `select ${COLUMNS} from app.products
         where company_id = $1 and ($2::text is null or name ilike $2 or spec ilike $2)
           and active = ($3 <> 'archived') and ($3 <> 'low' or (${LOW})) and ($3 <> 'made' or not track_stock)
         order by lower(name), lower(spec), id limit 201`, [companyId, likePattern(q), view]);
      return { items: rows.slice(0, 200), more: rows.length > 200 };
    });
  }

  @Post()
  create(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(newProduct, body);
    const decimals = checkAmounts(input);
    const inStore = input.trackStock && input.inStore && isPositive(input.inStore) ? input.inStore : null;
    return this.database.inCompany(user, id(companyId), LEADERS, async (db, me) => {
      let rows;
      try {
        ({ rows } = await db.query(
          `insert into app.products (company_id, name, spec, unit, decimals, price_kobo, track_stock, alert_at, request_id, created_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (company_id, request_id) do nothing returning id`,
          [companyId, input.name, input.spec, input.unit, decimals, input.price, input.trackStock,
            input.trackStock ? input.alertAt : null, input.requestId, me.membershipId]));
      } catch (error) {
        throw isDuplicateName(error) ? duplicateName() : error;
      }
      if (!rows[0]) {
        // The same tap arrived twice. Give back the product the first one made.
        const again = await db.query('select id from app.products where company_id = $1 and request_id = $2', [companyId, input.requestId]);
        return { id: again.rows[0].id as string };
      }
      const productId = rows[0].id as string;
      if (inStore) {
        await db.query(
          `insert into app.stock_moves (company_id, product_id, kind, change, happened_on, actor_id, actor_name, request_id)
           values ($1, $2, 'OPENING', $3, $4, $5, $6, $7)`,
          [companyId, productId, inStore, lagosToday(), me.membershipId, me.name, input.requestId]);
      }
      await this.database.addHistory(db, companyId, me, 'PRODUCT_ADDED',
        `${label(input)}, ${showMoney(input.price)} per ${input.unit}${inStore ? `. ${showQuantity(inStore)} in store` : ''}`);
      return { id: productId };
    });
  }

  @Get(':productId')
  one(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('productId') productId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const product = (await db.query(`select ${COLUMNS} from app.products where company_id = $1 and id = $2`,
        [companyId, id(productId)])).rows[0];
      if (!product) throw notFound();
      const moves = (await db.query(
        `select id, kind, change::text, after::text, reason, note, happened_on::text as date, actor_name as who
         from app.stock_moves where company_id = $1 and product_id = $2 order by id desc limit 30`, [companyId, productId])).rows;
      return { product, moves };
    });
  }

  @Patch(':productId')
  edit(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('productId') productId: string, @Body() body: unknown) {
    const input = parse(details.extend({ version: z.number().int().positive() }), body);
    const decimals = checkAmounts(input);
    return this.database.inCompany(user, id(companyId), LEADERS, async (db, me) => {
      const before = await this.lock(db, companyId, productId, input.version);
      if (decimals === 0 && !fits(before.inStore, 0)) {
        throw new Problem(409, 'PART_AMOUNTS', 'Some of this product is in part amounts, so it must keep “Allow part amounts”.',
          { partAmounts: 'Needed for the stock you have.' });
      }
      try {
        await db.query(
          `update app.products set name = $3, spec = $4, unit = $5, decimals = $6, price_kobo = $7, track_stock = $8,
             alert_at = $9, version = version + 1 where company_id = $1 and id = $2`,
          [companyId, productId, input.name, input.spec, input.unit, decimals, input.price, input.trackStock,
            input.trackStock ? input.alertAt : null]);
      } catch (error) {
        throw isDuplicateName(error) ? duplicateName() : error;
      }
      await this.database.addHistory(db, companyId, me, 'PRODUCT_EDITED', label(input));
      if (before.priceKobo !== input.price) {
        await this.database.addHistory(db, companyId, me, 'PRICE_CHANGED',
          `${label(input)}: ${showMoney(before.priceKobo)} to ${showMoney(input.price)}`);
      }
      return { done: true };
    });
  }

  @Post(':productId/archive')
  @HttpCode(200)
  archive(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('productId') productId: string, @Body() body: unknown) {
    const input = parse(z.object({ version: z.number().int().positive(), archived: z.boolean() }), body);
    return this.database.inCompany(user, id(companyId), LEADERS, async (db, me) => {
      const before = await this.lock(db, companyId, productId, input.version);
      await db.query('update app.products set active = $3, version = version + 1 where company_id = $1 and id = $2',
        [companyId, productId, !input.archived]);
      await this.database.addHistory(db, companyId, me, input.archived ? 'PRODUCT_ARCHIVED' : 'PRODUCT_RESTORED', label(before));
      return { done: true };
    });
  }

  @Post(':productId/stock')
  @HttpCode(200)
  async stock(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('productId') productId: string, @Body() body: unknown) {
    const input = parse(stockChange, body);
    if (input.kind === 'ADDED') {
      if (!isPositive(input.quantity)) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', { quantity: 'Enter a number above zero.' });
      if (input.date && input.date > lagosToday()) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', { date: 'The date cannot be in the future.' });
    }
    try {
      return await this.database.inCompany(user, id(companyId), LEADERS, async (db, me) => {
        const product = (await db.query('select name, spec, unit, in_store::text as "inStore" from app.products where company_id = $1 and id = $2',
          [companyId, id(productId)])).rows[0];
        if (!product) throw notFound();
        const { rows } = await db.query(
          `insert into app.stock_moves (company_id, product_id, kind, change, counted, expected, reason, note, happened_on, actor_id, actor_name, request_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning change::text, after::text`,
          [companyId, productId, input.kind, input.kind === 'ADDED' ? input.quantity : 0,
            input.kind === 'CORRECTED' ? input.counted : null, input.kind === 'CORRECTED' ? input.expected : null,
            input.kind === 'CORRECTED' ? input.reason : '', input.note,
            input.kind === 'ADDED' && input.date ? input.date : lagosToday(), me.membershipId, me.name, input.requestId]);
        const { change, after } = rows[0] as { change: string; after: string };
        const unit = ` ${product.unit}`;
        await this.database.addHistory(db, companyId, me, input.kind === 'ADDED' ? 'STOCK_ADDED' : 'STOCK_CORRECTED',
          input.kind === 'ADDED'
            ? `${label(product)}: ${showQuantity(change)}${unit} came in. Now ${showQuantity(after)}`
            : `${label(product)}: ${showQuantity(product.inStore)} to ${showQuantity(after)}${unit}. Reason: ${input.reason}`);
        return { change, after };
      });
    } catch (error) {
      if ((error as { constraint?: string }).constraint !== 'stock_moves_company_id_request_id_key') throw error;
      // A second tap of the same button. Show what the first one did instead of adding it twice.
      return this.database.inCompany(user, companyId, LEADERS, async (db) => (await db.query(
        'select change::text, after::text from app.stock_moves where company_id = $1 and request_id = $2',
        [companyId, input.requestId])).rows[0]);
    }
  }

  private async lock(db: pg.PoolClient, companyId: string, productId: string, version: number) {
    const { rows } = await db.query(
      `select name, spec, price_kobo::text as "priceKobo", in_store::text as "inStore", version
       from app.products where company_id = $1 and id = $2 for update`, [companyId, id(productId)]);
    if (!rows[0]) throw notFound();
    if (rows[0].version !== version) throw new Problem(412, 'CHANGED', 'Someone else just changed this product. Look again, then retry.');
    return rows[0] as { name: string; spec: string; priceKobo: string; inStore: string };
  }
}
