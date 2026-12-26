'use client';
import Link from 'next/link';
import { ExportButton } from '@/components/export';
import { useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Loading } from '@/components/ui';
import { money, useTyped } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { methodName, orderNo, receiptNo, shortDate, type Method, type PaymentRow } from '@/lib/orders';
import { HowTo } from '@/components/help';

interface Page {
  items: PaymentRow[]; more: boolean;
  summary: { todayKobo: string; monthKobo: string; monthCount: number; cashKobo: string; transferKobo: string; posKobo: string; otherKobo: string;
    owedKobo: string; lateKobo: string; lateCustomers: number };
}
const VIEWS: [Method | '', string][] = [['', 'All'], ['TRANSFER', 'Transfer'], ['CASH', 'Cash'], ['POS', 'POS'], ['CHEQUE', 'Cheque']];

export default function PaymentsPage() {
  const { company } = useCompany();
  const [method, setMethod] = useState<Method | ''>('');
  const [search, setSearch] = useState('');
  // Opened from the search at the top ("See all"): start with that search.
  useEffect(() => { const asked = new URLSearchParams(location.search).get('q'); if (asked) setSearch(asked); }, []);
  const q = useTyped(search);
  const { data, error, reload } = useLoad<Page>(`/companies/${company.id}/payments?method=${method}&q=${encodeURIComponent(q)}`, { keep: true });
  const [older, setOlder] = useState<PaymentRow[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { setOlder([]); setMore(!!data?.more); }, [data]);
  const base = `/c/${company.id}`;
  const items = [...(data?.items ?? []), ...older];
  const month = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', month: 'long' }).format(new Date());

  return (
    <>
      <div className="page-top">
        <div><h1>Payments</h1><p className="lead">Money received, with a receipt for every payment.</p>
          <HowTo topic="part-payment" /></div>
        <div className="quick">
          <ExportButton what="payments" />
          <Link className="button" href={`${base}/payments/new`}>+ Record payment</Link>
        </div>
      </div>

      {data && (
        <section className="stats" aria-label="Money at a glance">
          <div className="stat dark"><span>Received in {month}</span><b>{money(data.summary.monthKobo)}</b>
            <small>{data.summary.monthCount} {data.summary.monthCount === 1 ? 'payment' : 'payments'} · {money(data.summary.todayKobo)} today</small></div>
          <div className="stat"><span>By method this month</span>
            <small className="methods">
              <span>Transfer <b>{money(data.summary.transferKobo)}</b></span><span>Cash <b>{money(data.summary.cashKobo)}</b></span>
              <span>POS <b>{money(data.summary.posKobo)}</b></span>{data.summary.otherKobo !== '0' && <span>Other <b>{money(data.summary.otherKobo)}</b></span>}
            </small></div>
          <Link className="stat" href={`${base}/orders?show=unpaid`} style={{ color: 'inherit', fontWeight: 400 }}>
            <span>Still owed to you</span><b>{money(data.summary.owedKobo)}</b>
            <small>{data.summary.lateKobo !== '0' ? <span style={{ color: 'var(--bad)', fontWeight: 600 }}>{money(data.summary.lateKobo)} late · {data.summary.lateCustomers} {data.summary.lateCustomers === 1 ? 'customer' : 'customers'}</span> : 'Nothing late'}</small>
          </Link>
        </section>
      )}

      <input className="search" type="search" aria-label="Search payments" placeholder="Search by customer, receipt number or reference"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="tabs" role="group" aria-label="Show">
        {VIEWS.map(([key, name]) => <button key={key || 'all'} type="button" aria-pressed={method === key} onClick={() => setMethod(key)}>{name}</button>)}
      </div>

      {!data ? <Loading error={error} retry={reload} /> : (
        <section className="card" aria-live="polite">
          {error && <p className="alert">{error.message}</p>}
          {items.length === 0 ? (
            <div className="empty">
              <p>{q ? `Nothing matches “${q}”.` : method ? 'No payments by this method yet.' : 'No payments yet. When a customer pays, record it here or on their order.'}</p>
              {!q && !method && <Link className="button" href={`${base}/payments/new`}>+ Record a payment</Link>}
            </div>
          ) : (
            <ul className="list rows payments">
              <li className="head" aria-hidden="true"><span>Receipt</span><span>Customer</span><span>Paid on</span><span>For</span><span>Method</span><span>Amount</span><span>Recorded by</span></li>
              {items.map((p) => (
                <li key={p.id} className={p.reversed ? 'reversed' : undefined}>
                  <Link href={`${base}/payments/${p.id}`}><b>{receiptNo(p.number)}</b></Link>
                  <span className="who">{p.customer}</span>
                  <span className="muted">{shortDate(p.paidOn)}</span>
                  <span className="muted small">{(p.orders ?? []).map(orderNo).join(', ')}</span>
                  <span>{methodName[p.method]}</span>
                  <b className="money">{p.reversed ? <span className="tag grey">Reversed</span> : money(p.amountKobo)}</b>
                  <span className="by muted">{p.recordedBy}</span>
                </li>
              ))}
            </ul>
          )}
          {more && (
            <button type="button" className="button second" disabled={busy} onClick={async () => {
              setBusy(true);
              setProblem('');
              try {
                const next = await api<Page>(`/companies/${company.id}/payments?method=${method}&q=${encodeURIComponent(q)}&before=${items.at(-1)!.number}`);
                setOlder((o) => [...o, ...next.items]);
                setMore(next.more);
              } catch (e) { setProblem(asApiError(e).message); }
              setBusy(false);
            }}>{busy ? 'Loading…' : 'Show older payments'}</button>
          )}
          {problem && <p className="alert">{problem}</p>}
        </section>
      )}
    </>
  );
}
