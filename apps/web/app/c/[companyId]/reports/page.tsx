'use client';
import Link from 'next/link';
import { downloadExcel } from '@/lib/excel';
import { useSearchParams, useRouter } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { HowTo } from '@/components/help';
import { APP_NAME, Loading } from '@/components/ui';
import { amount, money, plural, productName } from '@/lib/catalogue';
import { roleName, useLoad, type Role } from '@/lib/client';
import { lagosToday, longDate, shortDate } from '@/lib/orders';

type Tab = 'sales' | 'money' | 'stock' | 'staff';
interface Period { from: string; to: string; days: number; step: 'day' | 'month'; before: { from: string; to: string }; today: string }
interface Totals { salesKobo: string; orders: number; productsKobo: string; vatKobo: string; transportKobo: string; givenKobo: string; customers: number; receivedKobo: string }
interface Sales { period: Period; now: Totals; then: Totals; buckets: { start: string; kobo: string; orders: number }[];
  products: { id: string; name: string; spec: string; unit: string; quantity: string; kobo: string; orders: number }[];
  customers: { id: string; name: string; orders: number; kobo: string }[]; waiting: { n: number; kobo: string } }
interface Money { period: Period; soldKobo: string; buckets: { start: string; kobo: string }[]; reversed: { n: number; kobo: string };
  received: { receivedKobo: string; payments: number; transferKobo: string; cashKobo: string; posKobo: string; chequeKobo: string; otherKobo: string };
  ages: { notDue: string; late30: string; late60: string; late90: string; lateMore: string; totalKobo: string };
  owing: { id: string; name: string; phone: string; owedKobo: string; lateKobo: string; oldestDue: string; orders: number; lastPaid: string | null }[] }
interface Stock { period: Period; products: { id: string; name: string; spec: string; unit: string; trackStock: boolean; active: boolean; inStore: string;
  priceKobo: string; promised: string; valueKobo: string; low: boolean; cameIn: string; corrected: string; sent: string; returned: string; sold: string }[] }
interface Staff { period: Period; people: { id: string; name: string; role: Role; active: boolean; orders: number; salesKobo: string; waiting: number;
  payments: number; collectedKobo: string; deliveries: number }[] }

const TABS: [Tab, string][] = [['sales', 'Sales'], ['money', 'Money'], ['stock', 'Stock'], ['staff', 'Staff']];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const shift = (day: string, days: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const monthStart = (day: string) => `${day.slice(0, 8)}01`;
function presets(today: string): [string, string, string][] {
  const lastMonthEnd = shift(monthStart(today), -1);
  return [['This month', monthStart(today), today], ['Last month', monthStart(lastMonthEnd), lastMonthEnd],
    ['Last 7 days', shift(today, -6), today], ['This year', `${today.slice(0, 4)}-01-01`, today]];
}
const range = (from: string, to: string) => {
  const f = new Date(`${from}T12:00:00Z`);
  const t = new Date(`${to}T12:00:00Z`);
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
  if (from === to) return fmt(f, { day: 'numeric', month: 'short', year: 'numeric' });
  if (from.slice(0, 7) === to.slice(0, 7)) return `${fmt(f, { day: 'numeric' })} to ${fmt(t, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return `${fmt(f, { day: 'numeric', month: 'short', year: from.slice(0, 4) === to.slice(0, 4) ? undefined : 'numeric' })} to ${fmt(t, { day: 'numeric', month: 'short', year: 'numeric' })}`;
};
const big = (k: string) => BigInt(k);
const pct = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 1000n) / whole) / 10 : null);
const change = (now: bigint, then: bigint) => (then > 0n ? Math.round(Number(((now - then) * 1000n) / then) / 10) : null);
const naira = (kobo: string) => (Number(big(kobo)) / 100).toFixed(2);

/** Saves the report as an Excel file. */
function download(name: string, rows: (string | number)[][]) {
  downloadExcel(name, name.split('-')[1] ?? 'Report', rows);
}

function Reports() {
  const { me } = useCompany();
  // Sales staff never ask for the figures at all.
  if (me.role === 'SALES') return <section className="card narrow"><h1>Reports</h1><p className="muted">Reports are for the owner and managers.</p></section>;
  return <ReportsFor />;
}

function ReportsFor() {
  const { company } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const today = lagosToday();
  const tab = (TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'sales') as Tab;
  const from = DAY.test(params.get('from') ?? '') ? params.get('from')! : monthStart(today);
  const to = DAY.test(params.get('to') ?? '') ? params.get('to')! : today;
  const [choosing, setChoosing] = useState(false);
  const [own, setOwn] = useState({ from, to });
  const go = (next: { tab?: Tab; from?: string; to?: string }) =>
    router.replace(`/c/${company.id}/reports?tab=${next.tab ?? tab}&from=${next.from ?? from}&to=${next.to ?? to}`, { scroll: false });
  const { data, error, reload } = useLoad<Sales | Money | Stock | Staff>(`/companies/${company.id}/reports?tab=${tab}&from=${from}&to=${to}`, { keep: true });
  const ready = data && data.period.from === from && data.period.to === to && ((tab === 'sales' && 'now' in data) || (tab === 'money' && 'ages' in data)
    || (tab === 'stock' && 'products' in data && !('now' in data)) || (tab === 'staff' && 'people' in data));

  const file = `${APP_NAME}-${tab}-${from}-to-${to}.xlsx`;

  return (
    <>
      <div className="page-top">
        <div><h1>Reports</h1><p className="lead">How {company.name} is doing, for any dates you choose.</p>
          <HowTo topic="reports" label="How do I read these reports?" /></div>
        <div className="quick no-print">
          <button type="button" className="button second" disabled={!ready} onClick={() => window.print()}>Print or save as PDF</button>
          <button type="button" className="button second" disabled={!ready} onClick={() => ready && download(file, csv(tab, data!))}>Download for Excel</button>
        </div>
      </div>

      <div className="tabs no-print" role="group" aria-label="Report">
        {TABS.map(([k, name]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => go({ tab: k })}>{name}</button>)}
      </div>
      <div className="period no-print" role="group" aria-label="Dates">
        {presets(today).map(([name, f, t]) => (
          <button key={name} type="button" className="chip-button" aria-pressed={from === f && to === t} onClick={() => { setChoosing(false); go({ from: f, to: t }); }}>{name}</button>
        ))}
        <button type="button" className="chip-button" aria-pressed={choosing || !presets(today).some(([, f, t]) => f === from && t === to)}
          onClick={() => { setOwn({ from, to }); setChoosing(true); }}>Choose dates</button>
        {choosing && (
          <form className="own-dates" onSubmit={(e) => { e.preventDefault(); if (own.from && own.to && own.from <= own.to) { go(own); setChoosing(false); } }}>
            <label>From <input type="date" value={own.from} max={today} onChange={(e) => setOwn({ ...own, from: e.target.value })} /></label>
            <label>To <input type="date" value={own.to} max={today} onChange={(e) => setOwn({ ...own, to: e.target.value })} /></label>
            <button type="submit" className="button" disabled={!own.from || !own.to || own.from > own.to}>Show</button>
            {own.from > own.to && <span className="field-error">The start must be before the end.</span>}
          </form>
        )}
      </div>
      <p className="report-dates"><b>{TABS.find(([k]) => k === tab)![1]}</b> · {range(from, to)}{tab === 'money' ? ' · money owed is as of today' : tab === 'stock' ? ' · stock and value are as of today' : ''}</p>

      {!ready ? <Loading error={error} retry={reload} /> : tab === 'sales' ? <SalesTab r={data as Sales} /> : tab === 'money' ? <MoneyTab r={data as Money} />
        : tab === 'stock' ? <StockTab r={data as Stock} /> : <StaffTab r={data as Staff} />}
    </>
  );
}

function Change({ now, then, before }: { now: bigint; then: bigint; before: Period['before'] }) {
  const c = change(now, then);
  if (c === null) return <small>Nothing to compare with {range(before.from, before.to)}</small>;
  return <small><span className={c >= 0 ? 'up' : 'down'}>{c >= 0 ? '↑' : '↓'} {Math.abs(c)}%</span> vs {range(before.from, before.to)}</small>;
}

function Bars({ buckets, step, label }: { buckets: { start: string; kobo: string }[]; step: 'day' | 'month'; label: string }) {
  const top = buckets.reduce((m, b) => (big(b.kobo) > m ? big(b.kobo) : m), 0n);
  const every = Math.ceil(buckets.length / 8);
  const name = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...(step === 'day' ? { day: 'numeric', month: buckets.length > 7 ? undefined : 'short' } : { month: 'short' }) })
    .format(new Date(`${d}T12:00:00Z`));
  return (
    <div className="bars" role="img" aria-label={`${label}: ${buckets.map((b) => `${name(b.start)} ${money(b.kobo)}`).join(', ')}`}>
      {buckets.map((b, i) => (
        <div key={b.start} title={`${step === 'day' ? longDate(b.start) : name(b.start)}: ${money(b.kobo)}`}>
          <span style={{ height: `${top > 0n ? Math.max(Number((big(b.kobo) * 100n) / top), b.kobo === '0' ? 1 : 3) : 1}%` }} />
          <small>{i % every === 0 ? name(b.start) : ''}</small>
        </div>
      ))}
    </div>
  );
}

function Share({ part, whole }: { part: string; whole: bigint }) {
  const p = pct(big(part), whole) ?? 0;
  return <span className="share"><span className="bar"><span style={{ width: `${Math.max(p, 1)}%` }} /></span><small>{p}%</small></span>;
}

function SalesTab({ r }: { r: Sales }) {
  const { company } = useCompany();
  const base = `/c/${company.id}`;
  const sales = big(r.now.salesKobo);
  const avg = r.now.orders ? sales / BigInt(r.now.orders) : 0n;
  const avgThen = r.then.orders ? big(r.then.salesKobo) / BigInt(r.then.orders) : 0n;
  const best = r.buckets.reduce<Sales['buckets'][number] | null>((m, b) => (b.kobo !== '0' && (!m || big(b.kobo) > big(m.kobo)) ? b : m), null);
  const lineSum = r.products.reduce((s, p) => s + big(p.kobo), 0n);
  const top = r.products.slice(0, 10);
  const rest = r.products.slice(10);
  const restKobo = rest.reduce((s, p) => s + big(p.kobo), 0n);
  return (
    <>
      <section className="stats" aria-label="Key numbers">
        <div className="stat dark"><span>Sales</span><b>{money(r.now.salesKobo)}</b><Change now={sales} then={big(r.then.salesKobo)} before={r.period.before} /></div>
        <div className="stat"><span>Money received</span><b>{money(r.now.receivedKobo)}</b>
          <small>{pct(big(r.now.receivedKobo), sales) === null ? 'In these dates' : `${pct(big(r.now.receivedKobo), sales)}% of sales`}</small></div>
        <div className="stat"><span>Orders</span><b>{r.now.orders}</b><small>{r.now.orders ? `About ${Math.round((r.now.orders / r.period.days) * 10) / 10} a day · ${r.now.customers} ${r.now.customers === 1 ? 'customer' : 'customers'}` : 'None in these dates'}</small></div>
        <div className="stat"><span>Average order</span><b>{money(avg.toString())}</b><Change now={avg} then={avgThen} before={r.period.before} /></div>
      </section>
      {r.waiting.n > 0 && (
        <p className="note">{r.waiting.n} {r.waiting.n === 1 ? 'order' : 'orders'} ({money(r.waiting.kobo)}) {r.waiting.n === 1 ? 'is' : 'are'} waiting for approval and not counted yet.{' '}
          <Link href={`${base}/orders?show=approval`}>See {r.waiting.n === 1 ? 'it' : 'them'}</Link></p>
      )}
      <section className="card">
        <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Sales by {r.period.step}</h2>
          {best && <span className="muted small">Best {r.period.step}: {r.period.step === 'day' ? longDate(best.start) : new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${best.start}T12:00:00Z`))}, {money(best.kobo)}</span>}</div>
        {sales === 0n ? <p className="muted">No approved orders in these dates.</p> : <Bars buckets={r.buckets} step={r.period.step} label="Sales" />}
      </section>
      <div className="home-grid even">
        <section className="card">
          <h2>By product</h2>
          {top.length === 0 ? <p className="muted">Nothing sold in these dates.</p> : (
            <div className="table-scroll"><table className="report">
              <thead><tr><th>Product</th><th>Sold</th><th>Sales</th><th>Share</th></tr></thead>
              <tbody>
                {top.map((p) => <tr key={p.id}><td data-label="Product"><Link href={`${base}/products/${p.id}`}>{productName(p)}</Link></td><td data-label="Sold">{amount(p.quantity)} {plural(p.unit, p.quantity)}</td><td data-label="Sales">{money(p.kobo)}</td><td data-label="Share"><Share part={p.kobo} whole={lineSum} /></td></tr>)}
                {rest.length > 0 && <tr><td data-label="Product" className="muted">{rest.length} other {rest.length === 1 ? 'product' : 'products'}</td><td data-label="Sold">–</td><td data-label="Sales">{money(restKobo.toString())}</td><td data-label="Share"><Share part={restKobo.toString()} whole={lineSum} /></td></tr>}
              </tbody>
            </table></div>
          )}
          <p className="hint">Product sales are before order discounts, VAT and transport.</p>
        </section>
        <section className="card">
          <h2>By customer</h2>
          {r.customers.length === 0 ? <p className="muted">No customers bought in these dates.</p> : (
            <div className="table-scroll"><table className="report">
              <thead><tr><th>Customer</th><th>Orders</th><th>Bought</th><th>Share</th></tr></thead>
              <tbody>{r.customers.slice(0, 10).map((c) => <tr key={c.id}><td data-label="Customer"><Link href={`${base}/customers/${c.id}`}>{c.name}</Link></td><td data-label="Orders">{c.orders}</td><td data-label="Bought">{money(c.kobo)}</td><td data-label="Share"><Share part={c.kobo} whole={sales} /></td></tr>)}</tbody>
            </table></div>
          )}
          {r.customers.length > 10 && <p className="hint">Showing the top 10 of {r.customers.length}. Download for Excel to see them all.</p>}
        </section>
      </div>
      <section className="card">
        <h2>What the sales are made of</h2>
        <dl className="sum wide left">
          <dt>Products, after discounts</dt><dd>{money(r.now.productsKobo)}</dd>
          <dt>VAT</dt><dd>{money(r.now.vatKobo)}</dd>
          <dt>Transport</dt><dd>{money(r.now.transportKobo)}</dd>
          <dt className="total">Sales</dt><dd className="total">{money(r.now.salesKobo)}</dd>
          <dt className="muted">Discounts and lower prices given</dt><dd className="muted">{money(r.now.givenKobo)}</dd>
        </dl>
      </section>
    </>
  );
}

function MoneyTab({ r }: { r: Money }) {
  const { company } = useCompany();
  const base = `/c/${company.id}`;
  const got = big(r.received.receivedKobo);
  const late = big(r.ages.late30) + big(r.ages.late60) + big(r.ages.late90) + big(r.ages.lateMore);
  const methods: [string, string][] = [['Bank transfer', r.received.transferKobo], ['Cash', r.received.cashKobo], ['POS', r.received.posKobo],
    ['Cheque', r.received.chequeKobo], ['Other', r.received.otherKobo]];
  const ages: [string, string, string][] = [['Not due yet', r.ages.notDue, ''], ['1 to 30 days late', r.ages.late30, 'warn'], ['31 to 60 days late', r.ages.late60, 'bad'],
    ['61 to 90 days late', r.ages.late90, 'bad'], ['Over 90 days late', r.ages.lateMore, 'bad']];
  const owedTotal = big(r.ages.totalKobo);
  return (
    <>
      <section className="stats" aria-label="Key numbers">
        <div className="stat dark"><span>Money received</span><b>{money(r.received.receivedKobo)}</b><small>{r.received.payments} {r.received.payments === 1 ? 'payment' : 'payments'}</small></div>
        <div className="stat"><span>Compared with sales</span><b>{pct(got, big(r.soldKobo)) === null ? '–' : `${pct(got, big(r.soldKobo))}%`}</b><small>Sales in these dates: {money(r.soldKobo)}</small></div>
        <div className="stat"><span>Owed to you today</span><b>{money(r.ages.totalKobo)}</b><small>{r.owing.length} {r.owing.length === 1 ? 'customer' : 'customers'}</small></div>
        <div className="stat"><span>Late today</span><b style={late ? { color: 'var(--bad)' } : undefined}>{money(late.toString())}</b><small>{pct(late, owedTotal) === null ? 'Nothing owed' : `${pct(late, owedTotal)}% of what is owed`}</small></div>
      </section>
      {r.reversed.n > 0 && <p className="hint">{r.reversed.n} reversed {r.reversed.n === 1 ? 'payment' : 'payments'} ({money(r.reversed.kobo)}) {r.reversed.n === 1 ? 'is' : 'are'} not counted.</p>}
      <div className="home-grid">
        <section className="card">
          <h2>Received by {r.period.step}</h2>
          {got === 0n ? <p className="muted">No payments in these dates.</p> : <Bars buckets={r.buckets} step={r.period.step} label="Money received" />}
        </section>
        <section className="card">
          <h2>How they paid</h2>
          <ul className="list split">
            {methods.filter(([, k], i) => i < 3 || k !== '0').map(([name, k]) => (
              <li key={name}><span>{name}</span><b>{money(k)}</b><Share part={k} whole={got} /></li>
            ))}
          </ul>
        </section>
      </div>
      <section className="card">
        <h2>What is owed, by how late it is</h2>
        <ul className="list split">
          {ages.map(([name, k, tone]) => <li key={name}><span>{name}</span><b className={k !== '0' ? tone : undefined}>{money(k)}</b><Share part={k} whole={owedTotal} /></li>)}
        </ul>
      </section>
      <section className="card">
        <h2>Who owes you</h2>
        {r.owing.length === 0 ? <p className="muted">Nobody owes you anything right now.</p> : (
          <div className="table-scroll"><table className="report">
            <thead><tr><th>Customer</th><th>Owes</th><th>Late</th><th>Oldest due</th><th>Last paid</th></tr></thead>
            <tbody>{r.owing.map((c) => (
              <tr key={c.id}>
                <td data-label="Customer"><Link href={`${base}/customers/${c.id}`}>{c.name}</Link><small className="block">{c.orders} {c.orders === 1 ? 'order' : 'orders'} · {c.phone}</small></td>
                <td data-label="Owes">{money(c.owedKobo)}</td><td data-label="Late" className={c.lateKobo !== '0' ? 'bad' : 'muted'}>{c.lateKobo === '0' ? '–' : money(c.lateKobo)}</td>
                <td data-label="Oldest due">{shortDate(c.oldestDue)}</td><td data-label="Last paid">{c.lastPaid ? shortDate(c.lastPaid) : 'Never'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

function StockTab({ r }: { r: Stock }) {
  const { company } = useCompany();
  const base = `/c/${company.id}`;
  const value = r.products.reduce((s, p) => s + big(p.valueKobo), 0n);
  const low = r.products.filter((p) => p.low);
  const counted = r.products.filter((p) => p.trackStock && p.active).length;
  const q = (v: string) => (Number(v) ? amount(v) : '–');
  return (
    <>
      <section className="stats" aria-label="Key numbers">
        <div className="stat dark"><span>Stock value today</span><b>{money(value.toString())}</b><small>At your selling prices</small></div>
        <div className="stat"><span>Running low</span><b style={low.length ? { color: 'var(--warn)' } : undefined}>{low.length}</b><small>{low.length ? low.slice(0, 2).map(productName).join(', ') : 'Nothing running low'}</small></div>
        <div className="stat"><span>Products counted</span><b>{counted}</b><small>{r.products.length - counted} made to order or no longer sold</small></div>
      </section>
      <section className="card">
        <h2>Every product</h2>
        <p className="muted small">“Came in”, “Left on deliveries”, “Sent back” and “Sold” are for the dates chosen. The rest is today.</p>
        <div className="table-scroll"><table className="report wide-table">
          <thead><tr><th>Product</th><th>In store</th><th>Promised</th><th>Free to sell</th><th>Value</th><th>Came in</th><th>Corrected</th><th>Left on deliveries</th><th>Sent back</th><th>Sold</th></tr></thead>
          <tbody>{r.products.map((p) => {
            const free = Number(p.inStore) - Number(p.promised);
            return (
              <tr key={p.id} className={p.active ? undefined : 'muted'}>
                <td data-label="Product"><Link href={`${base}/products/${p.id}`}>{productName(p)}</Link>{p.low && <span className="tag"> Low</span>}{!p.active && <small className="block">No longer sold</small>}</td>
                <td data-label="In store">{p.trackStock ? `${amount(p.inStore)} ${plural(p.unit, p.inStore)}` : 'Made to order'}</td>
                <td data-label="Promised">{q(p.promised)}</td>
                <td data-label="Free to sell" className={p.trackStock && free < 0 ? 'bad' : undefined}>{p.trackStock ? amount(free.toFixed(3)) : '–'}</td>
                <td data-label="Value">{p.trackStock ? money(p.valueKobo) : '–'}</td>
                <td data-label="Came in">{q(p.cameIn)}</td><td data-label="Corrected">{Number(p.corrected) > 0 ? `+${amount(p.corrected)}` : q(p.corrected)}</td><td data-label="Left on deliveries">{q(p.sent)}</td><td data-label="Sent back">{q(p.returned)}</td><td data-label="Sold">{q(p.sold)}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </section>
    </>
  );
}

function StaffTab({ r }: { r: Staff }) {
  const total = r.people.reduce((s, p) => s + big(p.salesKobo), 0n);
  return (
    <section className="card">
      <h2>By staff member</h2>
      {r.people.length === 0 ? <p className="muted">Nobody yet.</p> : (
        <div className="table-scroll"><table className="report wide-table">
          <thead><tr><th>Person</th><th>Orders</th><th>Sales</th><th>Share</th><th>Waiting for approval</th><th>Money collected</th><th>Deliveries loaded</th></tr></thead>
          <tbody>{r.people.map((p) => (
            <tr key={p.id}>
              <td data-label="Person"><b>{p.name}</b><small className="block">{roleName[p.role]}{p.active ? '' : ' · removed'}</small></td>
              <td data-label="Orders">{p.orders}</td><td data-label="Sales">{money(p.salesKobo)}</td><td data-label="Share"><Share part={p.salesKobo} whole={total} /></td>
              <td data-label="Waiting for approval">{p.waiting || '–'}</td><td data-label="Money collected">{p.payments ? `${money(p.collectedKobo)} · ${p.payments}` : '–'}</td><td data-label="Deliveries loaded">{p.deliveries || '–'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="hint">Orders and sales count approved orders taken by each person. Money collected is the payments they recorded.</p>
    </section>
  );
}

/** The same report as rows for Excel. Money is in naira, with no ₦ sign, so it can be added up. */
function csv(tab: Tab, data: Sales | Money | Stock | Staff): (string | number)[][] {
  const head = [[`${tab[0]!.toUpperCase()}${tab.slice(1)} report`, `${data.period.from} to ${data.period.to}`], []];
  if (tab === 'sales') {
    const r = data as Sales;
    return [...head, ['Sales (₦)', naira(r.now.salesKobo)], ['Orders', r.now.orders], ['Money received (₦)', naira(r.now.receivedKobo)],
      ['Products after discounts (₦)', naira(r.now.productsKobo)], ['VAT (₦)', naira(r.now.vatKobo)], ['Transport (₦)', naira(r.now.transportKobo)], [],
      [r.period.step === 'day' ? 'Day' : 'Month', 'Orders', 'Sales (₦)'], ...r.buckets.map((b) => [b.start, b.orders, naira(b.kobo)]), [],
      ['Product', 'Size or type', 'Quantity', 'Unit', 'Sales before discounts (₦)'], ...r.products.map((p) => [p.name, p.spec, p.quantity, p.unit, naira(p.kobo)]), [],
      ['Customer', 'Orders', 'Bought (₦)'], ...r.customers.map((c) => [c.name, c.orders, naira(c.kobo)])];
  }
  if (tab === 'money') {
    const r = data as Money;
    return [...head, ['Money received (₦)', naira(r.received.receivedKobo)], ['Bank transfer (₦)', naira(r.received.transferKobo)], ['Cash (₦)', naira(r.received.cashKobo)],
      ['POS (₦)', naira(r.received.posKobo)], ['Cheque (₦)', naira(r.received.chequeKobo)], ['Other (₦)', naira(r.received.otherKobo)], [],
      [r.period.step === 'day' ? 'Day' : 'Month', 'Received (₦)'], ...r.buckets.map((b) => [b.start, naira(b.kobo)]), [],
      [`Owed as of ${data.period.today}`, '₦'], ['Not due yet', naira(r.ages.notDue)], ['1 to 30 days late', naira(r.ages.late30)], ['31 to 60 days late', naira(r.ages.late60)],
      ['61 to 90 days late', naira(r.ages.late90)], ['Over 90 days late', naira(r.ages.lateMore)], ['Total', naira(r.ages.totalKobo)], [],
      ['Customer', 'Phone', 'Owes (₦)', 'Late (₦)', 'Oldest due', 'Last paid'], ...r.owing.map((c) => [c.name, c.phone, naira(c.owedKobo), naira(c.lateKobo), c.oldestDue, c.lastPaid ?? ''])];
  }
  if (tab === 'stock') {
    const r = data as Stock;
    return [...head, ['Product', 'Size or type', 'Unit', 'Counted', 'In store today', 'Promised', 'Price (₦)', 'Value today (₦)', 'Came in', 'Corrected', 'Left on deliveries', 'Sent back', 'Sold'],
      ...r.products.map((p) => [p.name, p.spec, p.unit, p.trackStock ? 'Yes' : 'No', p.inStore, p.promised, naira(p.priceKobo), naira(p.valueKobo), p.cameIn, p.corrected, p.sent, p.returned, p.sold])];
  }
  const r = data as Staff;
  return [...head, ['Person', 'Role', 'Orders', 'Sales (₦)', 'Waiting for approval', 'Payments recorded', 'Money collected (₦)', 'Deliveries loaded'],
    ...r.people.map((p) => [p.name, roleName[p.role], p.orders, naira(p.salesKobo), p.waiting, p.payments, naira(p.collectedKobo), p.deliveries])];
}

export default function ReportsPage() {
  return <Suspense><Reports /></Suspense>;
}
