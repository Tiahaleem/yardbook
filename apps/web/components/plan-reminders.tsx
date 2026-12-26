'use client';
// Keeping the plan in sight for the owner: a badge in the menu, and a bar on the dashboard.
import Link from 'next/link';
import { useCompany } from '@/components/company-context';
import { shortDate } from '@/lib/orders';

export const planNames = { STARTER: 'Starter', BUSINESS: 'Business', ENTERPRISE: 'Enterprise' } as const;
type Tone = 'calm' | 'good' | 'soon' | 'ended';
const days = (n: number) => (n <= 0 ? 'ends today' : n === 1 ? '1 day left' : `${n} days left`);

/** What the badge says, and its colour. Null where there is nothing to show (staff, practice). */
export function usePlanBadge(): { text: string; tone: Tone; href: string } | null {
  const { company, me, plan } = useCompany();
  if (me.role !== 'OWNER' || plan.practice) return null;
  const href = `/c/${company.id}/settings/billing`;
  if (plan.status === 'ENDED') return { text: 'Plan ended · choose a plan', tone: 'ended', href };
  if (plan.status === 'TRIAL') return { text: `Free trial · ${days(plan.daysLeft)}`, tone: plan.daysLeft <= 3 ? 'soon' : 'calm', href };
  return { text: `${plan.plan ? planNames[plan.plan] : 'Paid'} plan · paid until ${shortDate(plan.paidUntil!)}`, tone: plan.daysLeft <= 7 ? 'soon' : 'good', href };
}

export function PlanChip({ className = '' }: { className?: string }) {
  const badge = usePlanBadge();
  if (!badge) return null;
  return <Link className={`plan-chip ${badge.tone} ${className}`} href={badge.href} title="Plan and billing"><span className="dot" aria-hidden="true" />{badge.text}</Link>;
}

/** On the owner's dashboard: all through the trial, in the last week of a paid plan, and once it has ended. */
export function PlanBar() {
  const { company, me, plan, founding } = useCompany();
  if (me.role !== 'OWNER' || plan.practice) return null;
  const href = `/c/${company.id}/settings/billing`;
  const offer = founding && founding.left > 0
    ? <span className="plan-offer">Founding offer: 50% off your first year, for the first 20 companies. {founding.left === 1 ? 'Only 1 place left.' : `${founding.left} places left.`}</span>
    : null;
  if (plan.status === 'ENDED') {
    return (
      <section className="plan-bar ended no-print" aria-label="Your plan">
        <p><b>Your plan has ended.</b> Your records are safe, but new orders and staff wait until you choose a plan.{offer && <> {offer}</>}</p>
        <Link className="button" href={href}>Choose a plan</Link>
      </section>
    );
  }
  if (plan.status === 'TRIAL') {
    return (
      <section className={`plan-bar ${plan.daysLeft <= 3 ? 'soon' : 'calm'} no-print`} aria-label="Your plan">
        <p><b>Free trial: {days(plan.daysLeft)}.</b> Choose a plan to keep going after it ends.{offer && <> {offer}</>}</p>
        <Link className={plan.daysLeft <= 3 ? 'button' : 'button second'} href={href}>See plans</Link>
      </section>
    );
  }
  if (plan.daysLeft > 7) return null;
  return (
    <section className="plan-bar soon no-print" aria-label="Your plan">
      <p><b>Your {plan.plan ? planNames[plan.plan] : ''} plan {plan.daysLeft <= 0 ? 'ends today' : plan.daysLeft === 1 ? 'ends tomorrow' : `ends in ${plan.daysLeft} days`}</b> ({shortDate(plan.paidUntil!)}). Pay again to keep going without a break.</p>
      <Link className="button" href={href}>Renew</Link>
    </section>
  );
}
