'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Loading } from '@/components/ui';
import { amount, plural } from '@/lib/catalogue';
import { useLoad } from '@/lib/client';
import { clock, deliveryNo, items, orderNo, shortDate, type DeliveryStatus } from '@/lib/orders';
import { HowTo } from '@/components/help';

type Item = { name: string; spec: string; unit: string; quantity: string }[];
interface ToSend { orderId: string; orderNumber: number; status: string; createdAt: string; customer: string; address: string | null;
  collect: boolean; waitingPayment: boolean; sent: number; items: Item }
interface Trip { id: string; number: number; status: DeliveryStatus; collected: boolean; driverName: string; vehicle: string; createdAt: string;
  confirmedAt: string | null; orderId: string; orderNumber: number; customer: string; address: string | null; items: Item; problems: boolean }
interface Page { items: (ToSend | Trip)[]; counts: { send: number; way: number; doneToday: number } }
const VIEWS = [['send', 'To send'], ['way', 'On the way'], ['done', 'Delivered']] as const;
const list = (i: Item) => items(i, amount, plural);

function Deliveries() {
  const { company } = useCompany();
  const asked = useSearchParams().get('show');
  const [view, setView] = useState<(typeof VIEWS)[number][0]>(VIEWS.find(([k]) => k === asked)?.[0] ?? 'send');
  const { data, error, reload } = useLoad<Page>(`/companies/${company.id}/deliveries?show=${view}`, { keep: true });
  const base = `/c/${company.id}`;

  return (
    <>
      <div className="page-top">
        <div><h1>Deliveries</h1><p className="lead">What to load, what is on the road, and what arrived.</p>
          <HowTo topic="load-delivery" /></div>
      </div>
      {data && (
        <section className="stats" aria-label="Deliveries at a glance">
          <button type="button" className={view === 'send' ? 'stat as-button dark' : 'stat as-button'} onClick={() => setView('send')}>
            <span>Orders to send</span><b>{data.counts.send}</b><small>Goods ordered, not yet out of the store</small></button>
          <button type="button" className={view === 'way' ? 'stat as-button dark' : 'stat as-button'} onClick={() => setView('way')}>
            <span>On the way</span><b>{data.counts.way}</b><small>Confirm each one when it arrives</small></button>
          <button type="button" className={view === 'done' ? 'stat as-button dark' : 'stat as-button'} onClick={() => setView('done')}>
            <span>Arrived today</span><b>{data.counts.doneToday}</b><small>Confirmed deliveries</small></button>
        </section>
      )}
      <div className="tabs" role="group" aria-label="Show">
        {VIEWS.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
            {name}{key === 'send' && data?.counts.send ? ` ${data.counts.send}` : key === 'way' && data?.counts.way ? ` ${data.counts.way}` : ''}
          </button>
        ))}
      </div>

      {!data ? <Loading error={error} retry={reload} /> : (
        <section className="card" aria-live="polite">
          {data.items.length === 0 ? (
            <p className="empty">{view === 'send' ? 'Nothing waiting. Every order’s goods have left the store.' : view === 'way' ? 'Nothing on the road right now.' : 'No deliveries yet.'}</p>
          ) : view === 'send' ? (
            <ul className="list trips">
              {(data.items as ToSend[]).map((o, i) => (
                <li key={`${o.orderId}-${i}`}>
                  <div>
                    <Link href={`${base}/orders/${o.orderId}`}><b>{orderNo(o.orderNumber)}</b></Link> · <b>{o.customer}</b>
                    <small>{o.collect ? 'Customer collects from the store' : o.address}</small>
                    <small className="what">{o.sent ? 'Still to send: ' : ''}{list(o.items)}</small>
                  </div>
                  {o.status === 'NEEDS_APPROVAL' ? <span className="tag navy">Needs approval first</span>
                    : o.waitingPayment ? <span className="tag">Pays first: not paid yet</span>
                    : <Link className="button" href={`${base}/deliveries/new?order=${o.orderId}`}>{o.collect ? 'Hand over' : 'Load'}</Link>}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="list trips">
              {(data.items as Trip[]).map((d, i) => (
                <li key={d.id ?? `${d.orderId}-${i}`} className={d.status === 'CANCELLED' ? 'reversed' : undefined}>
                  <div>
                    <Link href={`${base}/deliveries/${d.id}`}><b>{deliveryNo(d.number)}</b></Link> · {orderNo(d.orderNumber)} · <b>{d.customer}</b>
                    <small>{d.collected ? 'Collected at the store' : `${d.address ?? ''}${d.driverName ? ` · ${d.driverName}` : ''}${d.vehicle ? `, ${d.vehicle}` : ''}`}</small>
                    <small className="what">{list(d.items)}</small>
                    <small>Loaded {shortDate(d.createdAt)}, {clock(d.createdAt)}{d.confirmedAt ? ` · arrived ${shortDate(d.confirmedAt)}, ${clock(d.confirmedAt)}` : ''}</small>
                  </div>
                  {d.status === 'ON_THE_WAY' ? <Link className="button" href={`${base}/deliveries/${d.id}`}>Confirm arrival</Link>
                    : d.status === 'CANCELLED' ? <span className="tag grey">Cancelled</span>
                    : d.problems ? <span className="tag bad">Broken or sent back</span> : <span className="tag ok">{d.collected ? 'Collected' : 'All arrived'}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

export default function DeliveriesPage() {
  return <Suspense><Deliveries /></Suspense>;
}
