'use client';
import Link from 'next/link';
import { useCompany } from '@/components/company-context';
import { Icon } from '@/components/icons';
import { GettingStarted, StaffWelcome } from '@/components/getting-started';
import { PlanBar } from '@/components/plan-reminders';
import { GoalCard } from '@/components/goals';
import { InstallCard } from '@/components/app-install';
import { RemindButton, remindedText } from '@/components/reminder';
import { amount, money, plural, productName } from '@/lib/catalogue';
import { longDate, orderNo, shortDate, stateTag } from '@/lib/orders';

const greeting = () => {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: 'numeric', hour12: false }).format(new Date()));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
};

export default function HomePage() {
  const { company, me, counts, stock, sales, deliveries, refresh } = useCompany();
  const base = `/c/${company.id}`;
  const leader = me.role !== 'SALES';
  const firstName = me.name.split(' ')[0];
  const month = BigInt(sales.monthKobo);
  const last = BigInt(sales.lastMonthKobo);
  const change = last > 0n ? Number(((month - last) * 100n) / last) : null;
  const top = sales.days.reduce((m, d) => [BigInt(d.kobo), BigInt(d.received)].reduce((a, b) => (b > a ? b : a), m), 0n);
  const height = (k: string) => (top > 0n ? Math.max(Number((BigInt(k) * 100n) / top), k === '0' ? 1 : 4) : 1);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());

  return (
    <>
      <div className="page-top">
        <div><h1>{greeting()}, {firstName}</h1><p className="lead">{leader ? `Here is how ${company.name} is doing.` : `You are part of ${company.name}.`}</p></div>
        <div className="quick">
          {leader && <Link className="button second" href={`${base}/products/stock?kind=add`}>Add new stock</Link>}
          <Link className="button" href={`${base}/orders/new`}>+ New order</Link>
        </div>
      </div>

      <PlanBar />
      <GettingStarted />
      <StaffWelcome />
      <InstallCard />

      {me.role === 'OWNER' && sales.waiting > 0 && (
        <Link className="approval-strip" href={`${base}/orders?show=approval`}>
          <b>{sales.waiting} {sales.waiting === 1 ? 'order is' : 'orders are'} waiting for your approval</b><span>See {sales.waiting === 1 ? 'it' : 'them'} ›</span>
        </Link>
      )}

      {!sales.hidden ? (
        <section className="stats" aria-label="Key numbers">
          <div className="stat dark">
            <span>Sales this month</span><b>{money(sales.monthKobo)}</b>
            <small>{sales.monthOrders} {sales.monthOrders === 1 ? 'order' : 'orders'}{change !== null ? ` · ${change >= 0 ? '↑' : '↓'} ${Math.abs(change)}% on last month so far` : ''}</small>
          </div>
          <Link className="stat" href={`${base}/payments`} style={{ color: 'inherit', fontWeight: 400 }}>
            <span>Money received this month</span><b>{money(sales.receivedMonthKobo)}</b>
            <small>{sales.receivedMonthCount} {sales.receivedMonthCount === 1 ? 'payment' : 'payments'}</small>
          </Link>
          <Link className="stat" href={`${base}/orders?show=${sales.late ? 'late' : 'unpaid'}`} style={{ color: 'inherit', fontWeight: 400 }}>
            <span>Money owed to you</span><b>{money(sales.owedKobo)}</b>
            <small>{sales.owingCustomers} {sales.owingCustomers === 1 ? 'customer' : 'customers'}{sales.lateKobo !== '0' ? <> · <span style={{ color: 'var(--bad)', fontWeight: 600 }}>{money(sales.lateKobo)} late</span></> : ''}</small>
          </Link>
          <Link className="stat" href={`${base}/products`} style={{ color: 'inherit', fontWeight: 400 }}>
            <span>Stock value</span><b>{money(stock.valueKobo)}</b>
            <small>{counts.products} {counts.products === 1 ? 'product' : 'products'}{stock.low ? <> · <span style={{ color: 'var(--warn)', fontWeight: 600 }}>{stock.low} running low</span></> : ''}</small>
          </Link>
        </section>
      ) : (
        <section className="stats" aria-label="Key numbers">
          <Link className="stat" href={`${base}/products`} style={{ color: 'inherit', fontWeight: 400 }}>
            <span>Products</span><b>{counts.products}</b><small>{stock.low ? `${stock.low} running low` : 'Nothing running low'}</small>
          </Link>
          <Link className="stat" href={`${base}/customers`} style={{ color: 'inherit', fontWeight: 400 }}>
            <span>Customers</span><b>{counts.customers}</b><small>Saved for quick orders</small>
          </Link>
        </section>
      )}

      <GoalCard />

      <div className="home-grid">
        {!sales.hidden ? (
          <section className="card">
            <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Sales and money received</h2>
              <span className="legend"><i className="s" />Sales <i className="r" />Received</span></div>
            <div className="chart two-bars" role="img"
              aria-label={`Last 7 days: ${sales.days.map((d) => `${shortDate(d.day)} sales ${money(d.kobo)}, received ${money(d.received)}`).join('; ')}`}>
              {sales.days.map((d) => (
                <div key={d.day} className={d.day === today ? 'on' : undefined} title={`${longDate(d.day)}: sales ${money(d.kobo)}, received ${money(d.received)}`}>
                  <small>{d.kobo === '0' ? '' : compact(d.kobo)}</small>
                  <div className="pair"><span className="s" style={{ height: `${height(d.kobo)}%` }} /><span className="r" style={{ height: `${height(d.received)}%` }} /></div>
                  <small>{new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d.day}T12:00:00Z`))}</small>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <section className="card">
            <h2>Recent orders</h2>
            <RecentOrders base={base} />
          </section>
        )}

        {!sales.hidden ? (
          <section className="card">
            <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Who owes you</h2><Link className="small" href={`${base}/orders?show=unpaid`}>See all</Link></div>
            {sales.owing.length === 0 ? <p className="muted">Nobody owes you anything right now.</p> : (
              <ul className="list owing">
                {sales.owing.map((c) => {
                  const late = c.dueOn < today;
                  return (
                    <li key={c.id}>
                      <Link href={`${base}/customers/${c.id}`}><b>{c.name}</b></Link>
                      <b>{money(c.owedKobo)}</b>
                      <small className={late ? 'late' : undefined}>{late ? `Late since ${shortDate(c.dueOn)}` : `Due ${shortDate(c.dueOn)}`}
                        {c.remindedAt && <span className="muted"> · {remindedText(c.remindedAt)}</span>}</small>
                      <RemindButton customerId={c.id} label="Remind" ariaLabel={`Remind ${c.name} on WhatsApp`} className="text-button remind" onSent={() => void refresh()} />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : <LowStock base={base} leader={leader} />}
      </div>

      {!sales.hidden && (
        <div className="home-grid even">
          <section className="card">
            <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Top products</h2><span className="muted small">Last 30 days</span></div>
            {sales.topProducts.length === 0 ? <p className="muted">Your best sellers show here once you take orders.</p> : (
              <ul className="list rows top">
                <li className="head" aria-hidden="true"><span>Product</span><span>Sold</span><span>Sales</span></li>
                {sales.topProducts.map((p) => (
                  <li key={p.id}><Link href={`${base}/products/${p.id}`}>{productName(p)}</Link><span>{amount(p.quantity)} {plural(p.unit, p.quantity)}</span><b>{money(p.kobo)}</b></li>
                ))}
              </ul>
            )}
          </section>
          <section className="card">
            <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Top customers</h2><span className="muted small">Last 30 days</span></div>
            {sales.topCustomers.length === 0 ? <p className="muted">Your biggest buyers show here once you take orders.</p> : (
              <ul className="list rows top">
                <li className="head" aria-hidden="true"><span>Customer</span><span>Orders</span><span>Bought</span></li>
                {sales.topCustomers.map((c) => (
                  <li key={c.id}><Link href={`${base}/customers/${c.id}`}>{c.name}</Link><span>{c.orders} {c.orders === 1 ? 'order' : 'orders'}</span><b>{money(c.kobo)}</b></li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {!sales.hidden && (
        <div className="home-grid">
          <section className="card">
            <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Recent orders</h2><Link className="small" href={`${base}/orders`}>See all orders</Link></div>
            <RecentOrders base={base} />
          </section>
          <LowStock base={base} leader={leader} />
        </div>
      )}

      {(deliveries.send > 0 || deliveries.way > 0) && (
        <section className="card coming">
          <span className="badge" aria-hidden="true"><Icon name="deliveries" /></span>
          <div>
            <b>{deliveries.send} {deliveries.send === 1 ? 'order has' : 'orders have'} goods to send · {deliveries.way} on the way</b>
            <p className="muted">{deliveries.doneToday ? `${deliveries.doneToday} arrived today. ` : ''}Load the next ones, and confirm what arrived when drivers get back.</p>
          </div>
          <Link className="button soft" href={`${base}/deliveries${deliveries.way && !deliveries.send ? '?show=way' : ''}`}>Open deliveries</Link>
        </section>
      )}
    </>
  );
}

/** ₦1,440,000 → ₦1.4m, ₦96,000 → ₦96k, for small chart labels. */
function compact(kobo: string) {
  const naira = Number(BigInt(kobo) / 100n);
  if (naira >= 1_000_000) return `₦${(naira / 1_000_000).toFixed(naira >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}m`;
  if (naira >= 1_000) return `₦${Math.round(naira / 1_000)}k`;
  return `₦${naira}`;
}

function RecentOrders({ base }: { base: string }) {
  const { sales } = useCompany();
  if (sales.latest.length === 0) return <p className="muted">No orders yet. <Link href={`${base}/orders/new`}>Take your first one</Link>.</p>;
  return (
    <ul className="list rows recent">
      <li className="head" aria-hidden="true"><span>Order</span><span>Customer</span><span>Date</span><span>Total</span><span>State</span></li>
      {sales.latest.map((o) => {
        const tag = stateTag(o);
        return (
          <li key={o.id}>
            <Link href={`${base}/orders/${o.id}`}><b>{orderNo(o.number)}</b></Link>
            <span className="who">{o.customer}</span>
            <span className="muted">{shortDate(o.createdAt)}</span>
            <b>{money(o.totalKobo)}</b>
            <span><span className={`tag ${tag.tone}`}>{tag.text}</span></span>
          </li>
        );
      })}
    </ul>
  );
}

function LowStock({ base, leader }: { base: string; leader: boolean }) {
  const { counts, stock } = useCompany();
  return (
    <section className="card">
      <div className="page-top" style={{ alignItems: 'baseline' }}>
        <h2>Running low</h2>
        {stock.low > 0 && <span className="tag">{stock.low} {stock.low === 1 ? 'product' : 'products'}</span>}
      </div>
      {stock.lowItems.length === 0 ? (
        <p className="muted">{counts.products ? 'Everything is above its reminder number.' : 'Add products and set a reminder number to see what is running low.'}</p>
      ) : (
        <div className="low-list">
          {stock.lowItems.map((p) => {
            const alert = Number(p.alertAt);
            const share = alert > 0 ? Math.min(100, Math.round((Number(p.inStore) / alert) * 100)) : 0;
            return (
              <Link key={p.id} href={`${base}/products/${p.id}`} style={{ color: 'inherit', fontWeight: 400 }}>
                <div className="row"><span style={{ fontWeight: 500 }}>{productName(p)}</span><span><b>{amount(p.inStore)}</b> <span className="muted">/ alert at {amount(p.alertAt)}</span></span></div>
                <div className="bar" style={{ marginTop: 6 }}><span className={share < 50 ? 'red' : undefined} style={{ width: `${Math.max(share, 4)}%` }} /></div>
              </Link>
            );
          })}
        </div>
      )}
      {leader && stock.low > 0 && <Link className="button soft" href={`${base}/products/stock?kind=add`}>Add new stock</Link>}
    </section>
  );
}
