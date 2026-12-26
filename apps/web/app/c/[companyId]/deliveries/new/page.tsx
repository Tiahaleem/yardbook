'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Field, Loading, Tick } from '@/components/ui';
import { amount, newRequestId, plural, productName } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { orderNo, quantityOf } from '@/lib/orders';
import { HowTo } from '@/components/help';

interface Plan {
  order: { id: string; number: number; status: string; payFirst: boolean; owedKobo: string; collect: boolean; customer: string; phone: string;
    address: string | null; landmark: string | null; receiverName: string | null; receiverPhone: string | null };
  lines: { productId: string; name: string; spec: string; unit: string; decimals: 0 | 3; ordered: string; taken: string; left: string;
    trackStock: boolean; inStore: string }[];
}

function LoadDelivery() {
  const { company, refresh } = useCompany();
  const router = useRouter();
  const orderId = useSearchParams().get('order') ?? '';
  const { data, error, reload } = useLoad<Plan>(`/companies/${company.id}/deliveries/plan/${orderId}`);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [driver, setDriver] = useState({ driverName: '', driverPhone: '', vehicle: '', note: '' });
  const [collected, setCollected] = useState(false);
  const [requestId] = useState(newRequestId);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `/c/${company.id}`;

  // Start with everything that is left, as far as the store allows.
  useEffect(() => {
    if (!data) return;
    setQty(Object.fromEntries(data.lines.map((l) => {
      const most = l.trackStock ? Math.min(Number(l.left), Math.max(Number(l.inStore), 0)) : Number(l.left);
      return [l.productId, amount(most.toFixed(3))];
    })));
    setCollected(data.order.collect);
  }, [data]);

  if (!data) return <Loading error={error} retry={reload} />;
  const { order, lines } = data;
  const open = lines.filter((l) => Number(l.left) > 0);
  const handOver = collected || order.collect;
  const blocked = order.status !== 'CONFIRMED' ? (order.status === 'CANCELLED' ? 'This order was cancelled.' : 'This order is waiting for the owner’s approval.')
    : order.payFirst && order.owedKobo !== '0' ? 'This customer pays first. Record their payment before the goods leave.'
    : open.length === 0 ? 'Everything on this order has already left the store.' : '';
  const chosen = open.filter((l) => /[1-9]/.test(qty[l.productId] ?? ''));

  async function save() {
    setBusy(true);
    setProblem('');
    setFields({});
    try {
      const { id } = await api<{ id: string }>(`/companies/${company.id}/deliveries`, 'POST', {
        requestId, orderId, collected: handOver, ...driver,
        lines: open.map((l) => ({ productId: l.productId, quantity: (qty[l.productId] ?? '').trim() || '0' })),
      });
      await refresh();
      router.push(`${base}/deliveries/${id}?new=1`);
    } catch (e) {
      const err = asApiError(e);
      setProblem(err.message);
      setFields(err.fields);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-top">
        <div>
          <Link href={`${base}/orders/${orderId}`}>← {orderNo(order.number)}</Link>
          <h1>{handOver ? 'Hand over goods' : 'Load a delivery'}</h1>
          <p className="lead">{orderNo(order.number)} for {order.customer}</p>
          {handOver ? <HowTo topic="hand-over" label="How does handing over work?" /> : <HowTo topic="load-delivery" />}
        </div>
      </div>
      {blocked ? (
        <section className="card narrow"><p><b>{blocked}</b></p><Link className="button second" href={`${base}/orders/${orderId}`}>Back to the order</Link></section>
      ) : (
        <div className="order-grid">
          <section className="card">
            <h2>What is going out?</h2>
            <ul className="lines load">
              <li className="head" aria-hidden="true"><span>Product</span><span>Left to send</span><span>In store</span><span>{handOver ? 'Handing over' : 'Loading now'}</span></li>
              {open.map((l) => {
                const typed = qty[l.productId] ?? '';
                const q = quantityOf(typed, l.decimals);
                const bad = typed.trim() !== '' && typed.trim() !== '0' && q === null;
                const over = q !== null && (Number(q) > Number(l.left) || (l.trackStock && Number(q) > Number(l.inStore)));
                const err = fields[`lines.${l.productId}`] ?? (bad ? (l.decimals ? 'Enter a number, such as 2.5.' : 'Use a whole number.')
                  : over ? (Number(q) > Number(l.left) ? `Only ${amount(l.left)} left to send.` : `Only ${amount(l.inStore)} in the store.`) : '');
                return (
                  <li key={l.productId}>
                    <div><b>{productName(l)}</b><small>{amount(l.ordered)} ordered{Number(l.taken) ? ` · ${amount(l.taken)} already sent` : ''}</small></div>
                    <span><span className="mini">Left to send </span>{amount(l.left)} {plural(l.unit, l.left)}</span>
                    <span className={l.trackStock && Number(l.inStore) < Number(l.left) ? 'short' : undefined}>
                      <span className="mini">In store </span>{l.trackStock ? amount(l.inStore) : 'Made to order'}</span>
                    <label className="field in">
                      <span className="mini">{handOver ? 'Handing over' : 'Loading now'}</span>
                      <span className="with-unit">
                        <input inputMode={l.decimals ? 'decimal' : 'numeric'} value={typed} aria-label={`${productName(l)}: how many`}
                          aria-invalid={err ? true : undefined} onChange={(e) => setQty((v) => ({ ...v, [l.productId]: e.target.value }))} />
                        <span>{plural(l.unit, typed || '2')}</span>
                      </span>
                      {err && <span className="field-error">{err}</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
            <p className="hint">Leave a product at 0 to send it later. What is not loaded now stays on the order as “left to send”.</p>
          </section>

          <aside className="card summary">
            {!order.collect && (
              <Tick label="The customer is collecting it here" hint="No driver. It counts as delivered straight away."
                checked={collected} onChange={(e) => setCollected(e.target.checked)} />
            )}
            {handOver ? (
              <p className="note">{order.customer} takes the goods from the store now. You can print a delivery note for them to sign.</p>
            ) : (
              <>
                <p className="small"><b>Going to</b><br />{order.address}{order.landmark ? ` (${order.landmark})` : ''}<br />
                  <span className="muted">{order.receiverName} receives it · {order.receiverPhone}</span></p>
                <Field label="Driver’s name (optional)" value={driver.driverName} maxLength={80} error={fields.driverName}
                  onChange={(e) => setDriver({ ...driver, driverName: e.target.value })} />
                <div className="two">
                  <Field label="Driver’s phone" type="tel" value={driver.driverPhone} maxLength={30} error={fields.driverPhone}
                    onChange={(e) => setDriver({ ...driver, driverPhone: e.target.value })} />
                  <Field label="Vehicle number" value={driver.vehicle} maxLength={40} placeholder="KJA 123 XY" error={fields.vehicle}
                    onChange={(e) => setDriver({ ...driver, vehicle: e.target.value })} />
                </div>
              </>
            )}
            <label className="field"><span>Note (optional)</span>
              <textarea rows={2} maxLength={300} value={driver.note} onChange={(e) => setDriver({ ...driver, note: e.target.value })} /></label>
            <Alert>{fields.lines ?? problem}</Alert>
            <button type="button" className="button" disabled={busy || chosen.length === 0} onClick={save}>
              {busy ? 'Saving…' : handOver ? 'Hand over and print note' : 'Load and print delivery note'}
            </button>
            <p className="hint">{handOver ? 'The goods come out of your store count now.' : 'The goods come out of your store count now. Confirm what arrived when the driver is back.'}</p>
          </aside>
        </div>
      )}
    </>
  );
}

export default function LoadDeliveryPage() {
  return <Suspense><LoadDelivery /></Suspense>;
}
