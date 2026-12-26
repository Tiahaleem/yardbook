import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { notify } from './notifications.js';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Me, type Role, type User } from './database.js';
import { Problem, id, notFound, parse } from './problem.js';
import { amount, deliveryNo, fits, optionalText, orderNo, showQuantity, thousandths } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const SHOW = ['send', 'way', 'done'];

const newDelivery = z.object({
  requestId: z.uuid(),
  orderId: z.uuid(),
  collected: z.boolean().default(false),
  driverName: optionalText(80),
  driverPhone: optionalText(30),
  vehicle: optionalText(40),
  note: optionalText(300),
  lines: z.array(z.object({ productId: z.uuid(), quantity: amount('Enter how many, such as 12.') }), 'Choose what to load.')
    .min(1, 'Choose what to load.').max(100),
});
const confirmBody = z.object({
  receivedBy: optionalText(80),
  note: optionalText(300),
  lines: z.array(z.object({
    productId: z.uuid(),
    arrived: amount('Enter a number, or 0.'),
    broken: amount('Enter a number, or 0.'),
    returned: amount('Enter a number, or 0.'),
  })).min(1).max(100),
});

interface PlanLine { productId: string; name: string; spec: string; unit: string; decimals: number; ordered: string; taken: string;
  left: string; trackStock: boolean; inStore: string }
const label = (l: { name: string; spec: string }) => (l.spec ? `${l.name}, ${l.spec}` : l.name);
const units = (unit: string, quantity: string) => (Number(quantity) === 1 || unit.endsWith('s') ? unit : `${unit}s`);
const many = (q: string, l: { unit: string; name: string; spec: string }) => `${showQuantity(q)} ${units(l.unit, q)} ${label(l)}`;
const check = (fields: Record<string, string>) => {
  if (Object.keys(fields).length) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', fields);
};

@Controller('v1/companies/:companyId/deliveries')
@UseGuards(SignedIn)
export class DeliveriesController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  list(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('show') show?: string) {
    const view = SHOW.includes(show ?? '') ? show! : 'send';
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const items = view === 'send' ? await this.toSend(db, companyId) : (await db.query(
        `select d.id, d.number, d.status, d.collected, d.driver_name as "driverName", d.vehicle, d.created_at as "createdAt",
           d.confirmed_at as "confirmedAt", o.id as "orderId", o.number as "orderNumber", c.name as customer, s.address,
           (select json_agg(json_build_object('name', dl.name, 'spec', dl.spec, 'unit', dl.unit, 'quantity', dl.loaded::text) order by dl.id)
            from app.delivery_lines dl where dl.company_id = d.company_id and dl.delivery_id = d.id) as items,
           (select coalesce(sum(dl.broken + dl.returned), 0) > 0 from app.delivery_lines dl
            where dl.company_id = d.company_id and dl.delivery_id = d.id) as problems
         from app.deliveries d
         join app.orders o on o.company_id = d.company_id and o.id = d.order_id
         join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         left join app.customer_sites s on s.company_id = o.company_id and s.id = o.site_id
         where d.company_id = $1 and ($2 = 'way') = (d.status = 'ON_THE_WAY')
         order by d.number desc limit 60`, [companyId, view])).rows;
      return { items, counts: await this.counts(db, companyId) };
    });
  }

  /** What is left to deliver on an order, and what is in the store. Used by the "Load" page. */
  @Get('plan/:orderId')
  plan(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      const order = (await db.query(
        `select o.id, o.number, o.status, o.pay_first as "payFirst", (o.total_kobo - o.paid_kobo)::text as "owedKobo",
           o.site_id is null as collect, c.name as customer, c.phone, s.address, s.landmark, s.receiver_name as "receiverName",
           s.receiver_phone as "receiverPhone"
         from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         left join app.customer_sites s on s.company_id = o.company_id and s.id = o.site_id
         where o.company_id = $1 and o.id = $2`, [companyId, id(orderId)])).rows[0];
      if (!order) throw notFound();
      return { order, lines: await this.left(db, companyId, orderId) };
    });
  }

  @Post()
  async load(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(newDelivery, body);
    try {
      return await this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
        const again = await db.query('select id from app.deliveries where company_id = $1 and request_id = $2', [companyId, input.requestId]);
        if (again.rows[0]) return { id: again.rows[0].id as string };
        const order = (await db.query(
          `select o.id, o.number, o.status, o.pay_first as "payFirst", o.paid_kobo < o.total_kobo as unpaid, c.name as customer,
             c.contact_name as "contactName", o.site_id is null as collect
           from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
           where o.company_id = $1 and o.id = $2 for update of o`, [companyId, input.orderId])).rows[0];
        if (!order) throw notFound();
        if (order.status === 'CANCELLED') throw new Problem(409, 'ORDER_CANCELLED', 'This order was cancelled.');
        if (order.status !== 'CONFIRMED') throw new Problem(409, 'NOT_APPROVED_YET', 'This order is waiting for the owner’s approval, so it cannot be delivered yet.');
        if (order.payFirst && order.unpaid) throw new Problem(409, 'PAY_FIRST', 'This customer pays first. Record their payment before the goods leave.');

        // Check every line before anything is saved, so the person sees all problems at once.
        const plan = new Map((await this.left(db, companyId, input.orderId)).map((l) => [l.productId, l]));
        const fields: Record<string, string> = {};
        const lines = input.lines.filter((l) => /[1-9]/.test(l.quantity));
        if (!lines.length) check({ lines: 'Enter how many of at least one product.' });
        for (const l of lines) {
          const p = plan.get(l.productId);
          const key = `lines.${l.productId}`;
          if (!p) fields[key] = 'This product is not in the order.';
          else if (!fits(l.quantity, p.decimals)) fields[key] = 'Use a whole number.';
          else if (thousandths(l.quantity) > thousandths(p.left)) fields[key] = `Only ${showQuantity(p.left)} left to deliver.`;
          else if (p.trackStock && thousandths(l.quantity) > thousandths(p.inStore)) fields[key] = `Only ${showQuantity(p.inStore)} in the store.`;
        }
        check(fields);

        const number = (await db.query('select app.take_delivery_number($1) as n', [companyId])).rows[0].n as number;
        const deliveryId = (await db.query(
          `insert into app.deliveries (company_id, order_id, number, collected, driver_name, driver_phone, vehicle, note, loaded_by,
             loaded_by_name, request_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
          [companyId, input.orderId, number, input.collected || order.collect, input.collected || order.collect ? '' : input.driverName,
            input.collected || order.collect ? '' : input.driverPhone, input.collected || order.collect ? '' : input.vehicle, input.note,
            me.membershipId, me.name, input.requestId])).rows[0].id as string;
        for (const l of lines) {
          await db.query('insert into app.delivery_lines (company_id, delivery_id, product_id, loaded) values ($1, $2, $3, $4)',
            [companyId, deliveryId, l.productId, l.quantity]);
        }
        const what = lines.map((l) => many(l.quantity, plan.get(l.productId)!)).join(', ');
        if (input.collected || order.collect) {
          // Collected at the store: it has arrived the moment it is handed over.
          await db.query('update app.delivery_lines set arrived = loaded, broken = 0, returned = 0 where company_id = $1 and delivery_id = $2',
            [companyId, deliveryId]);
          await db.query(`update app.deliveries set status = 'DELIVERED', confirmed_by_name = $3, received_by = $4 where company_id = $1 and id = $2`,
            [companyId, deliveryId, me.name, order.contactName || order.customer]);
          await this.event(db, companyId, input.orderId, me, 'COLLECTED', `${deliveryNo(number)}: ${what}`);
          await this.database.addHistory(db, companyId, me, 'DELIVERY_COLLECTED', `${deliveryNo(number)} for ${orderNo(me.prefix, order.number)}, ${order.customer}: ${what}`);
        } else {
          const driver = [input.driverName, input.vehicle].filter(Boolean).join(', ');
          await this.event(db, companyId, input.orderId, me, 'LOADED', `${deliveryNo(number)}: ${what}${driver ? `. Driver: ${driver}` : ''}`);
          await this.database.addHistory(db, companyId, me, 'DELIVERY_LOADED', `${deliveryNo(number)} for ${orderNo(me.prefix, order.number)}, ${order.customer}: ${what}`);
        }
        return { id: deliveryId };
      });
    } catch (error) {
      if ((error as { constraint?: string }).constraint !== 'deliveries_company_id_request_id_key') throw error;
      return this.database.inCompany(user, companyId, EVERYONE, async (db) => ({
        id: (await db.query('select id from app.deliveries where company_id = $1 and request_id = $2', [companyId, input.requestId])).rows[0].id as string,
      }));
    }
  }

  /** Everything a delivery note shows. */
  @Get(':deliveryId')
  one(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('deliveryId') deliveryId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const delivery = (await db.query(
        `select d.id, d.number, d.status, d.collected, d.driver_name as "driverName", d.driver_phone as "driverPhone", d.vehicle, d.note,
           d.loaded_by_name as "loadedBy", d.created_at as "createdAt", d.received_by as "receivedBy", d.confirm_note as "confirmNote",
           d.confirmed_by_name as "confirmedBy", d.confirmed_at as "confirmedAt", d.cancel_reason as "cancelReason",
           d.cancelled_by_name as "cancelledBy", d.cancelled_at as "cancelledAt", (d.loaded_by = $3) as mine,
           o.id as "orderId", o.number as "orderNumber", c.name as customer, c.phone, c.contact_name as "contactName",
           s.address, s.landmark, s.receiver_name as "receiverName", s.receiver_phone as "receiverPhone"
         from app.deliveries d join app.orders o on o.company_id = d.company_id and o.id = d.order_id
         join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         left join app.customer_sites s on s.company_id = o.company_id and s.id = o.site_id
         where d.company_id = $1 and d.id = $2`, [companyId, id(deliveryId), me.membershipId])).rows[0];
      if (!delivery) throw notFound();
      const lines = (await db.query(
        `select product_id as "productId", name, spec, unit, decimals, loaded::text, arrived::text, broken::text, returned::text
         from app.delivery_lines where company_id = $1 and delivery_id = $2 order by id`, [companyId, deliveryId])).rows;
      const company = (await db.query('select name, phone, address, rc_number as "rcNumber" from app.companies where id = $1', [companyId])).rows[0];
      const open = delivery.status === 'ON_THE_WAY';
      return { delivery, lines, company, can: { confirm: open, cancel: open && (me.role !== 'SALES' || delivery.mine) } };
    });
  }

  @Post(':deliveryId/confirm')
  @HttpCode(200)
  confirm(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('deliveryId') deliveryId: string, @Body() body: unknown) {
    const input = parse(confirmBody, body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const d = await this.lock(db, companyId, deliveryId);
      const lines = (await db.query(
        `select product_id as "productId", name, spec, unit, decimals, loaded::text from app.delivery_lines
         where company_id = $1 and delivery_id = $2`, [companyId, deliveryId])).rows;
      const fields: Record<string, string> = {};
      for (const l of lines) {
        const got = input.lines.find((x) => x.productId === l.productId);
        const key = `lines.${l.productId}`;
        if (!got) { fields[key] = 'Say what happened to this product.'; continue; }
        if (![got.arrived, got.broken, got.returned].every((q) => fits(q, l.decimals))) { fields[key] = 'Use whole numbers.'; continue; }
        if (thousandths(got.arrived) + thousandths(got.broken) + thousandths(got.returned) !== thousandths(l.loaded)) {
          fields[key] = `Arrived, broken and sent back must add up to the ${showQuantity(l.loaded)} loaded.`;
        }
      }
      check(fields);
      const problems: string[] = [];
      for (const l of lines) {
        const got = input.lines.find((x) => x.productId === l.productId)!;
        await db.query('update app.delivery_lines set arrived = $3, broken = $4, returned = $5 where company_id = $1 and delivery_id = $2 and product_id = $6',
          [companyId, deliveryId, got.arrived, got.broken, got.returned, l.productId]);
        if (/[1-9]/.test(got.broken)) problems.push(`${many(got.broken, l)} broken`);
        if (/[1-9]/.test(got.returned)) problems.push(`${many(got.returned, l)} sent back`);
      }
      await db.query(`update app.deliveries set status = 'DELIVERED', confirmed_by_name = $3, received_by = $4, confirm_note = $5
                      where company_id = $1 and id = $2`, [companyId, deliveryId, me.name, input.receivedBy, input.note]);
      const summary = problems.length ? problems.join(', ') : 'everything arrived';
      await this.event(db, companyId, d.orderId, me, 'DELIVERED', `${deliveryNo(d.number)}: ${summary}${input.receivedBy ? `. Received by ${input.receivedBy}` : ''}`);
      await this.database.addHistory(db, companyId, me, 'DELIVERY_CONFIRMED', `${deliveryNo(d.number)} for ${orderNo(me.prefix, d.orderNumber)}, ${d.customer}: ${summary}`);
      await notify(db, companyId, { kind: 'DELIVERY', roles: ['OWNER', 'MANAGER'], link: `deliveries/${deliveryId}`,
        text: `${deliveryNo(d.number)} for ${orderNo(me.prefix, d.orderNumber)}, ${d.customer}: ${summary}` });
      return { done: true };
    });
  }

  @Post(':deliveryId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('deliveryId') deliveryId: string, @Body() body: unknown) {
    const input = parse(z.object({ reason: z.string().trim().min(1, 'Say why it is cancelled.').max(200, 'That is too long.') }), body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const d = await this.lock(db, companyId, deliveryId);
      if (me.role === 'SALES' && d.loadedBy !== me.membershipId) {
        throw new Problem(403, 'NOT_ALLOWED', 'Only the owner, a manager or the person who loaded it can cancel this delivery.');
      }
      await db.query(`update app.deliveries set status = 'CANCELLED', cancelled_by_name = $3, cancel_reason = $4 where company_id = $1 and id = $2`,
        [companyId, deliveryId, me.name, input.reason]);
      await this.event(db, companyId, d.orderId, me, 'DELIVERY_CANCELLED', `${deliveryNo(d.number)}. Goods back in the store. Reason: ${input.reason}`);
      await this.database.addHistory(db, companyId, me, 'DELIVERY_CANCELLED', `${deliveryNo(d.number)} for ${orderNo(me.prefix, d.orderNumber)}, ${d.customer}. Reason: ${input.reason}`);
      return { done: true };
    });
  }

  // ---------------------------------------------------------------------------------

  private async lock(db: pg.PoolClient, companyId: string, deliveryId: string) {
    const d = (await db.query(
      `select d.number, d.status, d.order_id as "orderId", d.loaded_by as "loadedBy", o.number as "orderNumber", c.name as customer
       from app.deliveries d join app.orders o on o.company_id = d.company_id and o.id = d.order_id
       join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       where d.company_id = $1 and d.id = $2 for update of d`, [companyId, id(deliveryId)])).rows[0];
    if (!d) throw notFound();
    if (d.status !== 'ON_THE_WAY') throw new Problem(409, 'DELIVERY_CLOSED', 'This delivery was already confirmed or cancelled.');
    return d as { number: number; status: string; orderId: string; loadedBy: string; orderNumber: number; customer: string };
  }

  /** Each product on an order: how many were ordered, how many have left the store, how many are left to send. */
  private async left(db: pg.PoolClient, companyId: string, orderId: string) {
    return (await db.query<PlanLine>(
      `select l.product_id as "productId", l.name, l.spec, l.unit, l.decimals, l.quantity::text as ordered,
         app.taken(l.company_id, l.order_id, l.product_id)::text as taken,
         greatest(l.quantity - app.taken(l.company_id, l.order_id, l.product_id), 0)::text as left,
         p.track_stock as "trackStock", p.in_store::text as "inStore"
       from app.order_lines l join app.orders o on o.company_id = l.company_id and o.id = l.order_id and o.revision = l.revision
       join app.products p on p.company_id = l.company_id and p.id = l.product_id
       where l.company_id = $1 and l.order_id = $2 order by l.position`, [companyId, orderId])).rows;
  }

  /** Orders with goods still to send, oldest first. */
  private async toSend(db: pg.PoolClient, companyId: string) {
    return (await db.query(
      `select o.id as "orderId", o.number as "orderNumber", o.status, o.created_at as "createdAt", c.name as customer, s.address,
         o.site_id is null as collect, (o.pay_first and o.paid_kobo < o.total_kobo) as "waitingPayment",
         (select count(*) from app.deliveries d where d.company_id = o.company_id and d.order_id = o.id and d.status <> 'CANCELLED')::int as sent,
         (select json_agg(json_build_object('name', l.name, 'spec', l.spec, 'unit', l.unit,
                   'quantity', (l.quantity - app.taken(l.company_id, l.order_id, l.product_id))::text) order by l.position)
          from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision
            and l.quantity > app.taken(l.company_id, l.order_id, l.product_id)) as items
       from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       left join app.customer_sites s on s.company_id = o.company_id and s.id = o.site_id
       where o.company_id = $1 and o.status <> 'CANCELLED'
         and exists (select 1 from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision
                       and l.quantity > app.taken(l.company_id, l.order_id, l.product_id))
       order by o.number limit 100`, [companyId])).rows;
  }

  private async counts(db: pg.PoolClient, companyId: string) {
    return deliveryCounts(db, companyId);
  }

  private async event(db: pg.PoolClient, companyId: string, orderId: string, me: Me, action: string, details: string) {
    await db.query('insert into app.order_events (company_id, order_id, actor_id, actor_name, action, details) values ($1, $2, $3, $4, $5, $6)',
      [companyId, orderId, me.membershipId, me.name, action, details]);
  }
}

/** How many orders have goods to send, how many deliveries are on the way, and how many arrived today. */
export async function deliveryCounts(db: pg.PoolClient, companyId: string) {
  return (await db.query(
    `select (select count(*) from app.orders o where o.company_id = $1 and o.status <> 'CANCELLED'
               and exists (select 1 from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id
                             and l.revision = o.revision and l.quantity > app.taken(l.company_id, l.order_id, l.product_id)))::int as send,
            (select count(*) from app.deliveries where company_id = $1 and status = 'ON_THE_WAY')::int as way,
            (select count(*) from app.deliveries where company_id = $1 and status = 'DELIVERED'
               and confirmed_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos')::int as "doneToday"`,
    [companyId])).rows[0] as { send: number; way: number; doneToday: number };
}
