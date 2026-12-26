'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useCompany, type PlanStatus } from '@/components/company-context';
import { HowTo } from '@/components/help';
import { Alert, Loading } from '@/components/ui';
import { money } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { longDate } from '@/lib/orders';

type Plan = 'STARTER' | 'BUSINESS' | 'ENTERPRISE';
type Interval = 'MONTH' | 'YEAR';
interface Offer { plan: Plan; interval: Interval; kind: 'NEW' | 'RENEW' | 'UPGRADE'; amountKobo: string; fullKobo: string; priceKobo: string; startsAt: string | null; allowed: boolean; reason: string | null }
interface Page {
  status: PlanStatus; founding: boolean; foundingPlaces: number; foundingLeft: number; offers: Offer[]; paymentsOn: boolean;
  payments: { reference: string; plan: Plan; interval: Interval; kind: string; amountKobo: string; founding: boolean; paidAt: string; channel: string | null;
    startsAt: string | null; endsAt: string | null }[];
}
const PLANS: { key: Plan; name: string; who: string; popular?: boolean }[] = [
  { key: 'STARTER', name: 'Starter', who: 'You plus 2 staff' },
  { key: 'BUSINESS', name: 'Business', who: 'Up to 10 staff', popular: true },
  { key: 'ENTERPRISE', name: 'Enterprise', who: 'As many staff as you need' },
];
const EVERYTHING = ['Orders, invoices and receipts', 'Stock, deliveries and delivery notes', 'Credit limits and approvals', 'All reports and Excel downloads'];
const channelName: Record<string, string> = { card: 'Card', bank: 'Bank', bank_transfer: 'Bank transfer', ussd: 'USSD', mobile_money: 'Mobile money', qr: 'QR' };

function Billing() {
  const { company, me, plan, refresh } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const returned = params.get('reference') ?? params.get('trxref');
  const { data, error, reload } = useLoad<Page>(`/companies/${company.id}/billing`);
  const [interval, setInterval] = useState<Interval>('MONTH');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const checked = useRef(false);

  // Back from Paystack: ask the backend to check with Paystack, then tidy the address.
  useEffect(() => {
    if (!returned || checked.current) return;
    checked.current = true;
    void (async () => {
      try {
        const r = await api<{ result: string; status: PlanStatus }>(`/companies/${company.id}/billing/verify`, 'POST', { reference: returned });
        setResult(r.result === 'PAID'
          ? { ok: true, text: `Payment received, thank you. You are on the ${r.status.plan ? planName(r.status.plan) : ''} plan until ${longDate(r.status.paidUntil!)}.` }
          : { ok: false, text: 'The payment was not completed, so nothing was charged. You can try again.' });
        await Promise.all([reload(), refresh()]);
      } catch (e) { setProblem(asApiError(e).message); }
      router.replace(`/c/${company.id}/settings/billing`, { scroll: false });
    })();
  }, [returned, company.id, reload, refresh, router]);

  if (me.role !== 'OWNER') return <section className="card narrow"><h1>Plan and billing</h1><p className="muted">Only the owner can see this.</p></section>;
  if (plan.practice) return <section className="card narrow"><h1>Plan and billing</h1><p>A practice company is free, so there is nothing to pay here. Plans are chosen in your real company.</p><Link href="/companies?choose&real">Go to my company</Link></section>;
  if (!data) return <Loading error={error} retry={reload} />;
  const { status: s } = data;
  const offers = data.offers.filter((o) => o.interval === interval || o.kind === 'UPGRADE');

  async function pay(o: Offer) {
    setBusy(o.plan);
    setProblem('');
    try {
      const { url } = await api<{ url: string }>(`/companies/${company.id}/billing/checkout`, 'POST', { plan: o.plan, interval: o.interval });
      window.location.assign(url);
    } catch (e) {
      setProblem(asApiError(e).message);
      setBusy('');
    }
  }

  return (
    <>
      <div className="page-top">
        <div><Link href={`/c/${company.id}/settings`}>← Settings</Link><h1>Plan and billing</h1>
          <HowTo topic="billing" label="How does paying for the app work?" /></div>
      </div>
      {result && <p className={result.ok ? 'good' : 'note'} role="status">{result.text}</p>}
      {returned && !result && !problem && <p className="note" role="status">Checking your payment with Paystack…</p>}
      <Alert>{problem}</Alert>

      <section className={s.status === 'ENDED' ? 'card plan-now ended' : 'card plan-now'}>
        <div>
          <span className={`tag ${s.status === 'ACTIVE' ? 'ok' : s.status === 'TRIAL' ? 'blue' : 'bad'}`}>
            {s.status === 'ACTIVE' ? `${planName(s.plan!)} plan` : s.status === 'TRIAL' ? 'Free trial' : 'Plan ended'}</span>
          <h2>{s.status === 'ACTIVE' ? `Paid until ${longDate(s.paidUntil!)}` : s.status === 'TRIAL' ? `${s.daysLeft} ${s.daysLeft === 1 ? 'day' : 'days'} left on your trial` : 'Your plan has ended'}</h2>
          <p className="muted">
            {s.status === 'ACTIVE' ? `${s.interval === 'YEAR' ? 'Yearly' : 'Monthly'}. Pay again any time to add more time; it starts when this ends.`
              : s.status === 'TRIAL' ? `Your trial ends on ${longDate(s.trialEndsAt)}. Choose a plan any time before then. Nothing you have added will be lost.`
              : 'Everything you added is safe and you can still look at it. New orders and new staff wait until you choose a plan.'}
          </p>
        </div>
        <div className="staff-use">
          <small>Staff</small>
          <b>{s.staffUsed} of {s.staffLimit === null ? 'unlimited' : s.staffLimit}</b>
          {s.staffLimit !== null && s.staffLimit > 0 && <span className={s.staffUsed >= s.staffLimit ? 'bar full' : 'bar'}><span style={{ width: `${Math.min(100, Math.round((s.staffUsed / s.staffLimit) * 100))}%` }} /></span>}
          <small>Owners are free and do not count.</small>
        </div>
      </section>

      {data.founding && (
        <p className="founding">
          <b>%</b>
          <span>{s.foundingUntil ? <>You pay the <b>founding price</b>, half of the normal price, until {longDate(s.foundingUntil)}.</>
            : <><b>Founding customer offer:</b> half price for your whole first year. Only for the first {data.foundingPlaces} companies, and {data.foundingLeft} {data.foundingLeft === 1 ? 'place is' : 'places are'} left.</>}</span>
        </p>
      )}
      {!data.paymentsOn && <p className="note">Online payment is not switched on yet, so plans cannot be paid for here today.</p>}

      <div className="period" role="group" aria-label="How often to pay">
        <button type="button" className="chip-button" aria-pressed={interval === 'MONTH'} onClick={() => setInterval('MONTH')}>Monthly</button>
        <button type="button" className="chip-button" aria-pressed={interval === 'YEAR'} onClick={() => setInterval('YEAR')}>Yearly · 2 months free</button>
      </div>

      <div className="plans">
        {PLANS.map((p) => {
          const o = offers.find((x) => x.plan === p.key && (x.kind === 'UPGRADE' || x.interval === interval));
          if (!o) return null;
          const current = s.status === 'ACTIVE' && s.plan === p.key;
          const cheaper = o.priceKobo !== o.fullKobo;
          return (
            <section key={p.key} className={p.popular ? 'card plan popular' : 'card plan'}>
              <div className="plan-head"><h2>{p.name}</h2>{current ? <span className="tag ok">Your plan</span> : p.popular && <span className="tag navy">Most popular</span>}</div>
              <p className="muted">{p.who}</p>
              <p className="price">
                {cheaper && <s>{money(o.fullKobo)}</s>}
                <b>{money(o.priceKobo)}</b>
                <span>per {o.interval === 'YEAR' ? 'year' : 'month'}{o.kind === 'UPGRADE' && interval !== o.interval ? ' (your current billing)' : ''}</span>
              </p>
              <ul className="ticks">{EVERYTHING.map((f) => <li key={f}>{f}</li>)}</ul>
              {o.reason && <p className="field-error">{o.reason}</p>}
              <button type="button" className={current || o.kind === 'UPGRADE' || s.status !== 'ACTIVE' ? 'button' : 'button second'}
                disabled={!o.allowed || !data.paymentsOn || !!busy} onClick={() => pay(o)}>
                {busy === p.key ? 'Opening Paystack…' : action(o, current)}
              </button>
              <small className="muted">{hint(o, current)}</small>
            </section>
          );
        })}
      </div>
      <p className="muted small">Pay with Paystack by card, bank transfer or USSD. Prices are for the whole company, not per person. Paystack emails you a receipt.</p>

      <section className="card">
        <h2>Billing history</h2>
        {data.payments.length === 0 ? <p className="muted">No payments yet. When you pay, each payment shows here.</p> : (
          <div className="table-scroll"><table className="report">
            <thead><tr><th>Paid on</th><th>Plan</th><th>Covers</th><th>Amount</th><th>Paid by</th></tr></thead>
            <tbody>{data.payments.map((p) => (
              <tr key={p.reference}>
                <td data-label="Paid on">{longDate(p.paidAt)}<small className="block">{p.reference}</small></td>
                <td data-label="Plan">{planName(p.plan)}, {p.interval === 'YEAR' ? 'yearly' : 'monthly'}{p.kind === 'UPGRADE' ? ' (move up)' : ''}{p.founding ? ' · founding' : ''}</td>
                <td data-label="Covers">{p.startsAt && p.endsAt ? `${longDate(p.startsAt)} to ${longDate(p.endsAt)}` : '–'}</td>
                <td data-label="Amount">{money(p.amountKobo)}</td>
                <td data-label="Paid by">{p.channel ? channelName[p.channel] ?? p.channel : 'Paystack'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card faq">
        <h2>Questions</h2>
        <details><summary>What if my plan runs out?</summary><p>Everything stays safe. You can still see your records, but new orders and new staff wait until you choose a plan again.</p></details>
        <details><summary>Do I pay for each staff member?</summary><p>No. One price for the whole company. Each plan allows a number of staff, and owners are free.</p></details>
        <details><summary>Can I change plan later?</summary><p>Yes. Moving to a bigger plan starts at once, and you only pay the difference for the time you have already paid for. A smaller plan starts when your paid time ends.</p></details>
        <details><summary>Is it paid automatically every month?</summary><p>No. You pay when you choose, so nothing is taken from your account by surprise. We show a reminder near the end of your paid time.</p></details>
      </section>
    </>
  );
}

const planName = (p: Plan) => ({ STARTER: 'Starter', BUSINESS: 'Business', ENTERPRISE: 'Enterprise' })[p];
function action(o: Offer, current: boolean) {
  const amount = money(o.amountKobo);
  if (o.kind === 'UPGRADE') return `Move up now · pay ${amount}`;
  if (o.kind === 'NEW') return `Choose ${planName(o.plan)} · pay ${amount}`;
  return current ? `Pay for another ${o.interval === 'YEAR' ? 'year' : 'month'} · ${amount}` : `Switch when this ends · ${amount}`;
}
function hint(o: Offer, current: boolean) {
  if (o.kind === 'UPGRADE') return 'Starts today. You pay only the difference for the time already paid for.';
  if (o.kind === 'NEW') return `Starts today, for one ${o.interval === 'YEAR' ? 'year' : 'month'}.`;
  return `${current ? 'Adds' : 'Starts'} one ${o.interval === 'YEAR' ? 'year' : 'month'} from ${o.startsAt ? longDate(o.startsAt) : 'the end of your paid time'}.`;
}

export default function BillingPage() {
  return <Suspense><Billing /></Suspense>;
}
