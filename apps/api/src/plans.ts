import type pg from 'pg';
import { lagosToday } from './values.js';

/** Prices are for the whole company, per month or per year, in kobo. Plans differ only in how many staff they allow. */
export const PLANS = {
  STARTER: { name: 'Starter', staff: 2 as number | null, MONTH: 1_500_000n, YEAR: 15_000_000n },
  BUSINESS: { name: 'Business', staff: 10 as number | null, MONTH: 3_500_000n, YEAR: 35_000_000n },
  ENTERPRISE: { name: 'Enterprise', staff: null as number | null, MONTH: 7_500_000n, YEAR: 75_000_000n },
};
export type Plan = keyof typeof PLANS;
export type Interval = 'MONTH' | 'YEAR';
export const RANK: Record<Plan, number> = { STARTER: 1, BUSINESS: 2, ENTERPRISE: 3 };
export const TRIAL_DAYS = 14;
export const FOUNDING_PLACES = 20;
/** During the trial, a company can have as many staff as the Business plan allows. */
const TRIAL_PLAN: Plan = 'BUSINESS';
const INTERVAL_MS: Record<Interval, number> = { MONTH: 30.4375 * 86_400_000, YEAR: 365.25 * 86_400_000 };
/** Paystack's smallest charge we ask for: ₦100. */
const SMALLEST = 10_000n;

export interface PlanStatus {
  status: 'TRIAL' | 'ACTIVE' | 'ENDED';
  /** A practice company: free, never billed, no staff. */
  practice: boolean;
  plan: Plan | null;
  interval: Interval | null;
  /** The end of everything paid for so far. */
  paidUntil: string | null;
  trialEndsAt: string;
  daysLeft: number;
  staffLimit: number | null;
  staffUsed: number;
  foundingUntil: string | null;
  canWork: boolean;
  current: { plan: Plan; interval: Interval; startsAt: string; endsAt: string } | null;
}

/** Where a company stands today: trial, paid, or ended, and how many staff it may have. */
export async function planStatus(db: pg.PoolClient, companyId: string): Promise<PlanStatus> {
  const row = (await db.query(
    `select c.created_at + make_interval(days => $2) as "trialEndsAt", c.founding_until::text as "foundingUntil",
       (select json_build_object('plan', p.plan, 'interval', p.interval, 'startsAt', p.starts_at, 'endsAt', p.ends_at)
        from app.plan_periods p where p.company_id = c.id and p.starts_at <= now() and p.ends_at > now()
        order by case p.plan when 'ENTERPRISE' then 3 when 'BUSINESS' then 2 else 1 end desc, p.ends_at desc limit 1) as current,
       (select max(ends_at) from app.plan_periods where company_id = c.id and ends_at > now()) as "paidUntil",
       app.staff_count(c.id) as "staffUsed", c.practice
     from app.companies c where c.id = $1`, [companyId, TRIAL_DAYS])).rows[0];
  const trialEndsAt = new Date(row.trialEndsAt);
  if (row.practice) {
    return { status: 'ACTIVE', practice: true, current: null, plan: null, interval: null, paidUntil: null, trialEndsAt: trialEndsAt.toISOString(),
      daysLeft: 0, staffLimit: 0, staffUsed: row.staffUsed, foundingUntil: null, canWork: true };
  }
  const current = row.current as PlanStatus['current'];
  const status = current ? 'ACTIVE' : trialEndsAt.getTime() > Date.now() ? 'TRIAL' : 'ENDED';
  const until = current ? new Date(row.paidUntil) : trialEndsAt;
  const limitPlan = current ? current.plan : status === 'TRIAL' ? TRIAL_PLAN : null;
  return {
    status, current, practice: false,
    plan: current?.plan ?? null,
    interval: current?.interval ?? null,
    paidUntil: row.paidUntil ? new Date(row.paidUntil).toISOString() : null,
    trialEndsAt: trialEndsAt.toISOString(),
    daysLeft: status === 'ENDED' ? 0 : Math.max(0, Math.ceil((until.getTime() - Date.now()) / 86_400_000)),
    staffLimit: limitPlan ? PLANS[limitPlan].staff : 0,
    staffUsed: row.staffUsed,
    foundingUntil: row.foundingUntil,
    canWork: status !== 'ENDED',
  };
}

/** Does this company pay the founding half price on its next payment? */
export async function foundingPrice(db: pg.PoolClient, companyId: string, status: PlanStatus) {
  if (status.foundingUntil) return status.foundingUntil >= lagosToday();
  const paidBefore = (await db.query(`select 1 from app.billing_payments where company_id = $1 and status = 'PAID' limit 1`, [companyId])).rowCount;
  if (paidBefore) return false;
  return (await placesLeft(db)) > 0;
}

export async function placesLeft(db: pg.PoolClient) {
  const taken = (await db.query('select app.founding_taken() as n')).rows[0].n as number;
  return Math.max(0, FOUNDING_PLACES - taken);
}

export const price = (plan: Plan, interval: Interval, founding: boolean) => (founding ? PLANS[plan][interval] / 2n : PLANS[plan][interval]);

export interface Offer {
  plan: Plan; interval: Interval;
  kind: 'NEW' | 'RENEW' | 'UPGRADE';
  amountKobo: string;
  fullKobo: string;
  /** The plan's normal price for this company: half during the founding offer. */
  priceKobo: string;
  /** For RENEW: the new period starts when the paid time ends. */
  startsAt: string | null;
  allowed: boolean;
  reason: string | null;
}

/** What the owner would pay today for a plan, and what kind of payment it would be. */
export function offer(status: PlanStatus, plan: Plan, interval: Interval, founding: boolean): Offer {
  const full = PLANS[plan][interval];
  const limit = PLANS[plan].staff;
  const tooMany = limit !== null && status.staffUsed > limit
    ? `You have ${status.staffUsed} staff. ${PLANS[plan].name} allows ${limit}. Remove some first.` : null;
  const base = { plan, interval, fullKobo: full.toString(), priceKobo: price(plan, interval, founding).toString(), allowed: !tooMany, reason: tooMany };
  const cur = status.current;
  if (status.status !== 'ACTIVE' || !cur) {
    return { ...base, kind: 'NEW', amountKobo: price(plan, interval, founding).toString(), startsAt: null };
  }
  if (RANK[plan] > RANK[cur.plan]) {
    // Move up now: pay the difference for the time already paid for, at the current billing length.
    const left = Math.max(0, new Date(status.paidUntil!).getTime() - Date.now());
    const diff = price(plan, cur.interval, founding) - price(cur.plan, cur.interval, founding);
    // Measure against the real length of the period being paid (months are 28 to 31 days), so the
    // difference is never more than a full period's difference. Rounded to whole naira.
    const length = new Date(cur.endsAt).getTime() - new Date(cur.startsAt).getTime();
    const unit = length > 0 ? length : INTERVAL_MS[cur.interval];
    let amount = (diff * BigInt(Math.round(left))) / BigInt(Math.round(unit));
    amount = ((amount + 50n) / 100n) * 100n;
    if (amount < SMALLEST) amount = SMALLEST;
    return { ...base, interval: cur.interval, fullKobo: PLANS[plan][cur.interval].toString(), priceKobo: price(plan, cur.interval, founding).toString(), kind: 'UPGRADE', amountKobo: amount.toString(), startsAt: null, allowed: true, reason: null };
  }
  return { ...base, kind: 'RENEW', amountKobo: price(plan, interval, founding).toString(), startsAt: status.paidUntil };
}
