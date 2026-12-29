'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Dialog, Field, Loading } from '@/components/ui';
import { amount, plural, productName } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { deliveryNo, longDate, orderNo, quantityOf, type DeliveryStatus, type OrderView } from '@/lib/orders';
import { HowTo } from '@/components/help';
import { CustomerLinkLine, SendOnWhatsApp, useCustomerLink } from '@/components/customer-link';
import { PrintChoice, PrintPack, usePrintChoice } from '@/components/print-pack';
import { invoiceAndWaybillMessage, invoiceMessage, waybillMessage } from '@/lib/messages';

interface Note {
  delivery: { id: string; number: number; status: DeliveryStatus; collected: boolean; driverName: string; driverPhone: string; vehicle: string;
    note: string; loadedBy: string; createdAt: string; receivedBy: string; confirmNote: string; confirmedBy: string | null; confirmedAt: string | null;
    cancelReason: string; cancelledBy: string | null; cancelledAt: string | null; orderId: string; orderNumber: number; customer: string; phone: string;
    contactName: string; address: string | null; landmark: string | null; receiverName: string | null; receiverPhone: string | null };
  lines: { productId: string; name: string; spec: string; unit: string; decimals: 0 | 3; loaded: string; arrived: string | null;
    broken: string | null; returned: string | null }[];
  company: { name: string; phone: string; address: string; rcNumber: string };
  can: { confirm: boolean; cancel: boolean };
}
type Got = Record<string, { arrived: string; broken: string; returned: string }>;
const n = (t: string, d: number) => (t.trim() === '' ? 0 : quantityOf(t, d) === null && t.trim() !== '0' ? NaN : Number(t.replace(/,/g, '')));

function DeliveryPage() {
  const { company, refresh } = useCompany();
  const { deliveryId } = useParams<{ deliveryId: string }>();
  const params = useSearchParams();
  const isNew = params.get('new');
  const choice = usePrintChoice(params.get('pack'));
  const { data, error, reload } = useLoad<Note>(`/companies/${company.id}/deliveries/${deliveryId}`);
  const [confirming, setConfirming] = useState(false);
  const [got, setGot] = useState<Got>({});
  const [receivedBy, setReceivedBy] = useState('');
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `/c/${company.id}`;
  const shareWaybill = useCustomerLink(company.id, 'DELIVERY', deliveryId);
  const shareBoth = useCustomerLink(company.id, 'DELIVERY_INVOICE', deliveryId);
  const shareInvoice = useCustomerLink(company.id, 'INVOICE', data?.delivery.orderId ?? '');
  // The invoice of the order this load belongs to, for "Invoice + waybill" and "Invoice only".
  const order = useLoad<OrderView>(data ? `/companies/${company.id}/orders/${data.delivery.orderId}` : '');

  useEffect(() => {
    if (!data) return;
    setGot(Object.fromEntries(data.lines.map((l) => [l.productId, { arrived: amount(l.loaded), broken: '0', returned: '0' }])));
    setReceivedBy(data.delivery.receiverName ?? '');
  }, [data]);

  if (!data) return <Loading error={error} retry={reload} />;
  const { delivery: d, lines, company: shop } = data;
  const invoice = order.data ? { ...order.data, company } : null;
  const { pack } = choice;
  const share = pack === 'WAYBILL' ? shareWaybill : pack === 'BOTH' ? shareBoth : shareInvoice;
  const message = pack === 'WAYBILL' || !invoice ? waybillMessage(shop, d)
    : pack === 'BOTH' ? invoiceAndWaybillMessage(company, invoice.order, d) : invoiceMessage(company, invoice.order, invoice.customer.name);
  const printLabel = pack === 'WAYBILL' ? 'Print waybill' : pack === 'BOTH' ? 'Print invoice + waybill' : 'Print invoice';
  const waiting = pack !== 'WAYBILL' && !invoice;

  async function post(path: string, body: object) {
    setBusy(true);
    setProblem('');
    setFields({});
    try {
      await api(`/companies/${company.id}/deliveries/${deliveryId}/${path}`, 'POST', body);
      setConfirming(false);
      setAsking(false);
      await Promise.all([reload(), refresh()]);
    } catch (e) {
      const err = asApiError(e);
      setProblem(err.fields.reason ?? err.message);
      setFields(err.fields);
    }
    setBusy(false);
  }

  return (
    <>
      <div className="page-top no-print">
        <div><Link href={`${base}/deliveries`}>← Deliveries</Link><h1>Waybill {deliveryNo(d.number)}</h1>
          <p className="lead">For <Link href={`${base}/orders/${d.orderId}`}>{orderNo(d.orderNumber)}</Link>, {d.customer}</p>
          <HowTo topic="waybill" label="How do I print a waybill?" /></div>
        <div className="quick">
          <button type="button" className="button second" disabled={waiting} onClick={() => window.print()}>{printLabel}</button>
          {waiting ? <button type="button" className="button" disabled>Send on WhatsApp</button>
            : <SendOnWhatsApp key={pack} share={share} phone={d.phone} message={message} />}
          {data.can.confirm && !confirming && <button type="button" className="button" onClick={() => setConfirming(true)}>Confirm arrival</button>}
        </div>
      </div>
      <PrintChoice choice={choice} collected={d.collected} />
      <CustomerLinkLine share={share} />
      {order.error && pack !== 'WAYBILL' && <p className="alert no-print">We could not open the invoice. <button type="button" className="text-button" onClick={order.reload}>Try again</button></p>}
      {isNew && d.status === 'ON_THE_WAY' && !confirming && (
        <p className="good no-print" role="status">Loaded. The goods are out of the store count. Print the waybill for the driver, and press <b>Confirm arrival</b> when it gets there.</p>
      )}
      {isNew && d.collected && <p className="good no-print" role="status">Handed over. Print the waybill for the customer to sign.</p>}
      {d.status === 'CANCELLED' && <p className="alert">Cancelled by {d.cancelledBy} on {longDate(d.cancelledAt!)}. Reason: {d.cancelReason}. Everything went back into the store.</p>}

      {confirming && (
        <section className="card no-print confirm-box">
          <h2>What arrived?</h2>
          <p className="muted small">Change the numbers only if something broke or the customer sent it back. Returned goods go back into your store count.
            Broken and returned goods stay on the order as “left to send”.</p>
          <ul className="lines confirm">
            <li className="head" aria-hidden="true"><span>Product</span><span>Arrived</span><span>Broken</span><span>Sent back</span></li>
            {lines.map((l) => {
              const g = got[l.productId] ?? { arrived: '', broken: '', returned: '' };
              const sum = n(g.arrived, l.decimals) + n(g.broken, l.decimals) + n(g.returned, l.decimals);
              const err = fields[`lines.${l.productId}`] ?? (Number.isNaN(sum) ? 'Use numbers, such as 2.' : Math.abs(sum - Number(l.loaded)) > 0.0005
                ? `These must add up to the ${amount(l.loaded)} loaded (now ${amount(sum.toFixed(3))}).` : '');
              const box = (key: 'arrived' | 'broken' | 'returned', name: string) => (
                <label className="field in">
                  <span className="mini">{name}</span>
                  <input inputMode={l.decimals ? 'decimal' : 'numeric'} aria-label={`${productName(l)}: ${name.toLowerCase()}`} value={g[key]}
                    aria-invalid={err ? true : undefined}
                    onChange={(e) => {
                      const v = e.target.value;
                      setGot((all) => {
                        const next = { ...g, [key]: v };
                        // When broken or sent back changes, work out "arrived" for them.
                        if (key !== 'arrived') {
                          const rest = Number(l.loaded) - n(next.broken, l.decimals) - n(next.returned, l.decimals);
                          if (!Number.isNaN(rest) && rest >= 0) next.arrived = amount(rest.toFixed(3));
                        }
                        return { ...all, [l.productId]: next };
                      });
                    }} />
                </label>
              );
              return (
                <li key={l.productId}>
                  <div><b>{productName(l)}</b><small>{amount(l.loaded)} {plural(l.unit, l.loaded)} loaded</small>
                    {err && <span className="field-error">{err}</span>}</div>
                  {box('arrived', 'Arrived')}{box('broken', 'Broken')}{box('returned', 'Sent back')}
                </li>
              );
            })}
          </ul>
          <div className="two">
            <Field label="Who received it?" value={receivedBy} maxLength={80} onChange={(e) => setReceivedBy(e.target.value)} />
            <Field label="Note (optional)" value={note} maxLength={300} placeholder="For example: two cracked in the rain" onChange={(e) => setNote(e.target.value)} />
          </div>
          <Alert>{problem}</Alert>
          <div className="quick">
            <button type="button" className="button" disabled={busy} onClick={() => post('confirm', {
              receivedBy, note, lines: lines.map((l) => ({ productId: l.productId, arrived: got[l.productId]?.arrived || '0',
                broken: got[l.productId]?.broken || '0', returned: got[l.productId]?.returned || '0' })) })}>{busy ? 'Saving…' : 'Save what arrived'}</button>
            <button type="button" className="button second" onClick={() => setConfirming(false)}>Not yet</button>
          </div>
        </section>
      )}

      <PrintPack pack={pack} copies={choice.copies} waybill={data} invoice={invoice} no={orderNo} />

      {data.can.cancel && (
        <div className="no-print">
          <button type="button" className="text-button red" onClick={() => { setAsking(true); setProblem(''); }}>The truck did not go? Cancel this delivery</button>
        </div>
      )}
      {asking && (
        <Dialog title={`Cancel ${deliveryNo(d.number)}?`} onClose={() => setAsking(false)}>
          <p>Everything on it goes back into the store count, and the order shows it as left to send again. This cannot be undone.</p>
          <label className="field"><span>Why?</span>
            <input value={reason} maxLength={200} placeholder="For example: the truck broke down" onChange={(e) => setReason(e.target.value)} /></label>
          <Alert>{problem}</Alert>
          <button type="button" className="button danger" disabled={busy} onClick={() => post('cancel', { reason })}>{busy ? 'Cancelling…' : 'Yes, cancel it'}</button>
          <button type="button" className="button second" onClick={() => setAsking(false)}>Keep it</button>
        </Dialog>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense><DeliveryPage /></Suspense>;
}
