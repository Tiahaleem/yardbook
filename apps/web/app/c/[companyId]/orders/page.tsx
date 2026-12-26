'use client';
import Link from 'next/link';
import { ExportButton } from '@/components/export';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Loading } from '@/components/ui';
import { money, useTyped } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { deliveryTag, orderNo, shortDate, stateTag, type OrderRow } from '@/lib/orders';
import { HowTo } from '@/components/help';

interface Page { items: OrderRow[]; more: boolean; summary: { thisMonth: number; waiting: number; unpaid: number; late: number; owedKobo: string } }
const VIEWS = [['all', 'All'], ['approval', 'Needs approval'], ['unpaid', 'Not fully paid'], ['late', 'Late'], ['cancelled', 'Cancelled']] as const;

export default function OrdersPage() {
  return <Suspense><Orders /></Suspense>;
}

function Orders() {
  const { company, me } = useCompany();
  const asked = useSearchParams().get('show');
  const [view, setView] = useState<(typeof VIEWS)[number][0]>(VIEWS.find(([k]) => k === asked)?.[0] ?? 'all');
  const [search, setSearch] = useState('');
  // Opened from the search at the top ("See all"): start with that search.
  useEffect(() => { const asked = new URLSearchParams(location.search).get('q'); if (asked) setSearch(asked); }, []);
  const q = useTyped(search);
  const { data, error, reload } = useLoad<Page>(`/companies/${company.id}/orders?show=${view}&q=${encodeURIComponent(q)}`, { keep: true });
  const [older, setOlder] = useState<OrderRow[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { setOlder([]); setMore(!!data?.more); }, [data]);
  const base = `/c/${company.id}/orders`;
  const items = [...(data?.items ?? []), ...older];

  return (
    <>
      <div className="page-top">
        <div><h1>Orders</h1><p className="lead">Every order, who it is for and what is still owed.</p>
          <HowTo topic="take-order" /></div>
        <div className="quick">
          <ExportButton what="orders" />
          <Link className="button" href={`${base}/new`}>+ New order</Link>
        </div>
      </div>

      {data && (
        <section className="stats" aria-label="Orders at a glance">
          <div className="stat"><span>Orders this month</span><b>{data.summary.thisMonth}</b><small>Not counting cancelled ones</small></div>
          <button type="button" className="stat as-button" onClick={() => setView('unpaid')}>
            <span>Not fully paid</span><b>{data.summary.unpaid}</b><small>{money(data.summary.owedKobo)} still owed</small>
          </button>
          <button type="button" className={data.summary.waiting ? 'stat as-button dark' : 'stat as-button'} onClick={() => setView('approval')}>
            <span>Waiting for {me.role === 'OWNER' ? 'your' : 'the owner’s'} approval</span><b>{data.summary.waiting}</b>
            <small>{data.summary.waiting ? 'Tap to see them' : 'Nothing waiting'}</small>
          </button>
        </section>
      )}

      <input className="search" type="search" aria-label="Search orders" placeholder="Search by customer or order number, such as 1042"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="tabs" role="group" aria-label="Show">
        {VIEWS.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
            {name}{key === 'approval' && data?.summary.waiting ? ` ${data.summary.waiting}` : key === 'late' && data?.summary.late ? ` ${data.summary.late}` : ''}
          </button>
        ))}
      </div>

      {!data ? <Loading error={error} retry={reload} /> : (
        <section className="card" aria-live="polite">
          {error && <p className="alert">{error.message}</p>}
          {items.length === 0 ? (
            <div className="empty">
              {q ? <p>No order matches “{q}”.</p> : view === 'all' ? <p>No orders yet. Take your first one: choose the customer, then pick products from your list.</p> : <p>Nothing here.</p>}
              {view === 'all' && !q && <Link className="button" href={`${base}/new`}>+ Take your first order</Link>}
            </div>
          ) : (
            <ul className="list rows orders">
              <li className="head" aria-hidden="true"><span>Order</span><span>Customer</span><span>Date</span><span>Total</span><span>Still owed</span><span>Payment</span><span>Delivery</span></li>
              {items.map((o) => {
                const tag = stateTag(o);
                return (
                  <li key={o.id}>
                    <Link href={`${base}/${o.id}`}><b>{orderNo(o.number)}</b></Link>
                    <span className="who">{o.customer}</span>
                    <span><small className="label">Date </small>{shortDate(o.createdAt)}</span>
                    <b className="money">{money(o.totalKobo)}</b>
                    <span className="money"><small className="label">Owed </small>{o.status === 'CANCELLED' ? '—' : money(o.owedKobo)}</span>
                    <span><span className={`tag ${tag.tone}`}>{tag.text}</span></span>
                    <span>{o.delivery && o.status === 'CONFIRMED' ? <span className={`tag ${deliveryTag[o.delivery].tone}`}>{deliveryTag[o.delivery].text}</span> : <span className="muted">—</span>}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {more && (
            <button type="button" className="button second" disabled={busy} onClick={async () => {
              setBusy(true);
              setProblem('');
              try {
                const next = await api<Page>(`/companies/${company.id}/orders?show=${view}&q=${encodeURIComponent(q)}&before=${items.at(-1)!.number}`);
                setOlder((o) => [...o, ...next.items]);
                setMore(next.more);
              } catch (e) { setProblem(asApiError(e).message); }
              setBusy(false);
            }}>{busy ? 'Loading…' : 'Show older orders'}</button>
          )}
          {problem && <p className="alert">{problem}</p>}
        </section>
      )}
    </>
  );
}
