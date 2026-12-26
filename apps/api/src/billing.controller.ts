import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { config } from './config.js';
import { Database, type User } from './database.js';
import { checkPayment, fromPaystack, liveKey, paystackOn, startPayment } from './paystack.js';
import { FOUNDING_PLACES, PLANS, foundingPrice, offer, placesLeft, planStatus, type Interval, type Plan } from './plans.js';
import { Problem, id, notFound, parse } from './problem.js';

const PLAN_KEYS = Object.keys(PLANS) as Plan[];
const checkout = z.object({
  plan: z.enum(PLAN_KEYS as [Plan, ...Plan[]], 'Choose a plan.'),
  interval: z.enum(['MONTH', 'YEAR'], 'Choose monthly or yearly.'),
});
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newReference = () => `SB-${[...randomBytes(12)].map((b) => ALPHABET[b % ALPHABET.length]).join('')}`;

@Controller('v1/companies/:companyId/billing')
@UseGuards(SignedIn)
export class BillingController {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Everything on the "Plan and billing" page. Owner only. */
  @Get()
  page(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db) => {
      const status = await planStatus(db, companyId);
      const founding = await foundingPrice(db, companyId, status);
      const offers = PLAN_KEYS.flatMap((p) => (['MONTH', 'YEAR'] as Interval[]).map((i) => offer(status, p, i, founding)));
      const payments = (await db.query(
        `select b.reference, b.plan, b.interval, b.kind, b.amount_kobo::text as "amountKobo", b.founding, b.paid_at as "paidAt",
           b.channel, p.starts_at as "startsAt", p.ends_at as "endsAt"
         from app.billing_payments b left join app.plan_periods p on p.company_id = b.company_id and p.payment_id = b.id
         where b.company_id = $1 and b.status = 'PAID' order by b.paid_at desc limit 50`, [companyId])).rows;
      return { status, founding, foundingPlaces: FOUNDING_PLACES, foundingLeft: await placesLeft(db), offers, payments,
        paymentsOn: paystackOn() };
    });
  }

  /** Starts a Paystack payment and returns the page to send the owner to. */
  @Post('checkout')
  start(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(checkout, body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const status = await planStatus(db, companyId);
      if (status.practice) throw new Problem(409, 'PRACTICE', 'A practice company is free. There is nothing to pay.');
      if (!paystackOn()) throw new Problem(503, 'PAYMENTS_OFF', 'Online payment is not switched on yet. Please try again later.');
      const founding = await foundingPrice(db, companyId, status);
      const deal = offer(status, input.plan, input.interval, founding);
      if (!deal.allowed) throw new Problem(409, 'STAFF_LIMIT', deal.reason ?? 'This plan does not fit your staff.');
      const email = (await db.query('select email from app.memberships where id = $1', [me.membershipId])).rows[0].email as string;
      const reference = newReference();
      await db.query(
        `insert into app.billing_payments (company_id, reference, plan, interval, kind, amount_kobo, founding, live, email, created_by, created_by_name)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [companyId, reference, deal.plan, deal.interval, deal.kind, deal.amountKobo, founding, liveKey(), email, me.membershipId, me.name]);
      const started = await startPayment({
        email, amountKobo: BigInt(deal.amountKobo), reference,
        callbackUrl: `${config.WEB_ORIGIN}/c/${companyId}/settings/billing`,
        metadata: { company_id: companyId, plan: deal.plan, interval: deal.interval, kind: deal.kind },
      });
      return { url: started.authorization_url, reference };
    });
  }

  /** Paystack sends the owner back with a reference. We ask Paystack itself whether it was paid. */
  @Post('verify')
  @HttpCode(200)
  verify(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const { reference } = parse(z.object({ reference: z.string().regex(/^SB-[A-Z0-9]{12}$/, 'Unknown payment.') }), body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db) => {
      const mine = (await db.query('select amount_kobo::text as amount, status from app.billing_payments where company_id = $1 and reference = $2',
        [companyId, reference])).rows[0];
      if (!mine) throw notFound();
      if (mine.status !== 'PAID') {
        const paid = await checkPayment(reference);
        if (paid.status !== 'success') return { result: 'NOT_PAID', status: await planStatus(db, companyId) };
        if (paid.currency !== 'NGN' || String(paid.amount) !== mine.amount) {
          throw new Problem(409, 'WRONG_AMOUNT', 'Paystack shows a different amount for this payment. Please contact us before paying again.');
        }
        await db.query('select app.apply_billing_payment($1, $2, $3, $4)', [reference, paid.amount, paid.channel, paid.paid_at]);
      }
      return { result: 'PAID', status: await planStatus(db, companyId) };
    });
  }
}

/** Paystack tells us about payments here too, in case the owner closes the page before coming back. */
@Controller('v1/paystack')
export class PaystackWebhookController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() request: RawBodyRequest<Request>, @Headers() headers: Record<string, string>) {
    if (!request.rawBody || !fromPaystack(request.rawBody, headers)) throw new Problem(401, 'BAD_SIGNATURE', 'Not from Paystack.');
    const event = request.body as { event?: string; data?: { reference?: string } };
    const reference = event.data?.reference ?? '';
    if (event.event !== 'charge.success' || !/^SB-[A-Z0-9]{12}$/.test(reference)) return { ok: true };
    // Ask Paystack directly rather than trusting the message alone.
    const paid = await checkPayment(reference);
    if (paid.status === 'success' && paid.currency === 'NGN') {
      await this.database.asSystem((db) => db.query('select app.apply_billing_payment($1, $2, $3, $4)',
        [reference, paid.amount, paid.channel, paid.paid_at]));
    }
    return { ok: true };
  }
}
