'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Dialog, Loading } from '@/components/ui';
import { amount, money, plural, productName } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { clock, deliveryNo, deliveryTag, eventText, items, longDate, methodName, orderNo, reasonText, receiptNo, shortDate, showRate, stateTag, type OrderView } from '@/lib/orders';
import { HowTo } from '@/components/help';

function OrderPage() {
  const { company, me, refresh } = useCompany();
  const { orderId } = useParams<{ orderId: string }>();
  const saved = useSearchParams().get('saved');
  const { data, error, reload } = useLoad<OrderView>(`/companies/${company.id}/orders/${orderId}`);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState('');
  const base = `/c/${company.id}`;

  if (!data) return <Loading error={error} retry={reload} />;
  const { order, lines, customer, site, events, payments, deliveries, can } = data;
  const tag = stateTag(order);

  async function act(path: 'approve' | 'cancel', body: object, message: string) {
    setBusy(true);
    setProblem('');
    try {
      await api(`/companies/${company.id}/orders/${orderId}/${path}`, 'POST', { revision: order.revision, ...body });
      setDone(message);
      setAsking(false);
      await Promise.all([reload(), refresh()]);
    } catch (e) {
      const err = asApiError(e);
      setProblem(err.fields.reason ?? err.message);
      if (err.code === 'CHANGED') await reload();
    }
    setBusy(false);
  }

  return (
    <>
      <div className="page-top">
        <div>
          <Link href={`${base}/orders`}>← Orders</Link>
          <h1 className="title-tags">{orderNo(order.number)} <span className={`tag ${tag.tone}`}>{tag.text}</span>
            {order.delivery && order.status === 'CONFIRMED' && <span className={`tag ${deliveryTag[order.delivery].tone}`}>{deliveryTag[order.delivery].text}</span>}</h1>
          <p className="lead">Taken by {order.takenBy} on {longDate(order.createdAt)} at {clock(order.createdAt)}</p>
          <HowTo topic="change-order" />
        </div>
        <div className="quick">
          {can.edit && <Link className="button second" href={`${base}/orders/${orderId}/edit`}>Change order</Link>}
          {order.status !== 'CANCELLED' && <Link className="button second" href={`${base}/orders/${orderId}/invoice`}>Invoice</Link>}
          {can.deliver && <Link className="button second" href={`${base}/deliveries/new?order=${orderId}`}>{site ? 'Load delivery' : 'Hand over goods'}</Link>}
          {can.pay && <Link className="button" href={`${base}/payments/new?order=${orderId}`}>Record payment</Link>}
          {can.cancel && <button type="button" className="button second red-text" onClick={() => { setAsking(true); setProblem(''); }}>Cancel order</button>}
        </div>
      </div>

      {(saved || done) && !problem && (
        <p className="good" role="status">
          {done || (saved === 'changed' ? 'Changes saved.' : order.status === 'NEEDS_APPROVAL' ? 'Order saved and sent to the owner for approval.' : 'Order saved.')}
        </p>
      )}
      {!asking && <Alert>{problem}</Alert>}
      {order.boardOn && order.status !== 'CANCELLED' && (
        <p className="board-line">
          <span><b>Order board:</b> {order.boardStage ? <>{order.boardStage}{order.boardUrgent && <span className="tag bad">Urgent</span>}</> : 'not on the board'}</span>
          {order.boardStage ? <Link href={`${base}/board?order=${orderId}`}>Open on the board</Link> : (
            <button type="button" className="text-button" disabled={busy} onClick={async () => {
              setBusy(true);
              try { await api(`/companies/${company.id}/board/orders/${orderId}/place`, 'POST', { on: true }); await Promise.all([reload(), refresh()]); }
              catch (e) { setProblem(asApiError(e).message); }
              setBusy(false);
            }}>Put on the board</button>
          )}
        </p>
      )}

      {order.status === 'NEEDS_APPROVAL' && (
        <section className="card approval">
          <div>
            <h2>{me.role === 'OWNER' ? 'Waiting for your approval' : 'Waiting for the owner’s approval'}</h2>
            <ul>{order.approvalReasons.map((r) => <li key={r}>{reasonText[r] ?? r}{r === 'CREDIT' ? `: they would owe ${money(customer.owedKobo)}, limit ${money(customer.creditLimitKobo)}` : r === 'DISCOUNT' ? `: ${money(String(BigInt(order.listKobo) - BigInt(order.productsKobo) + BigInt(order.discountKobo)))} off the normal ${money(order.listKobo)}` : ''}.</li>)}</ul>
            {me.role !== 'OWNER' && <p className="muted">It does not count as a sale until it is approved. You can still change it.</p>}
            <HowTo topic="approval" label="How do approvals work?" />
          </div>
          {can.approve && (
            <div className="quick">
              <button type="button" className="button" disabled={busy} onClick={() => act('approve', {}, 'Approved. The order now counts.')}>{busy ? 'Approving…' : 'Approve order'}</button>
              <button type="button" className="button second" onClick={() => setAsking(true)}>Cancel instead</button>
            </div>
          )}
        </section>
      )}
      {order.status === 'CANCELLED' && (
        <p className="note"><b>Cancelled.</b> Reason: {order.cancelReason}. The stock it promised is free to sell again.</p>
      )}
      {!can.cancel && can.edit && order.status !== 'CANCELLED' && (
        <p className="hint">{deliveries.some((d) => d.status !== 'CANCELLED') ? 'Goods have left the store for this order, so it cannot be cancelled.'
          : 'This order has payments on it, so it cannot be cancelled. To cancel it, reverse its payments first from each receipt.'}</p>
      )}

      <div className="order-grid">
        <div className="stack">
          <section className="card">
            <h2>What they ordered</h2>
            <ul className="list rows items">
              <li className="head" aria-hidden="true"><span>Product</span><span>Quantity</span><span>Price</span><span>Total</span></li>
              {lines.map((l) => (
                <li key={l.productId}>
                  <b>{productName(l)}</b>
                  <span>{amount(l.quantity)} {plural(l.unit, l.quantity)}{Number(l.taken) > 0 && (
                    <small>{Number(l.taken) >= Number(l.quantity) ? 'all sent' : `${amount(l.taken)} sent`}</small>)}</span>
                  <span>{money(l.priceKobo)}{l.priceKobo !== l.listPriceKobo && <small> normal {money(l.listPriceKobo)}</small>}</span>
                  <b>{money(l.totalKobo)}</b>
                </li>
              ))}
            </ul>
            <dl className="sum wide">
              <dt>Products</dt><dd>{money(order.productsKobo)}</dd>
              {order.discountKobo !== '0' && <><dt>Discount</dt><dd>−{money(order.discountKobo)}</dd></>}
              {order.vatRateBp > 0 && <><dt>VAT ({showRate(order.vatRateBp)})</dt><dd>{money(order.vatKobo)}</dd></>}
              <dt>Transport</dt><dd>{money(order.transportKobo)}</dd>
              <dt className="total">Total</dt><dd className="total">{money(order.totalKobo)}</dd>
            </dl>
          </section>

          <section className="card">
            <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Payments</h2>
              {can.pay && <Link className="small" href={`${base}/payments/new?order=${orderId}`}>+ Record payment</Link>}</div>
            <div className="figures">
              <div><small>Total</small><b>{money(order.totalKobo)}</b></div>
              <div><small>Paid</small><b>{money(order.paidKobo)}</b></div>
              <div><small>Still owed</small><b>{order.status === 'CANCELLED' ? '₦0' : money(order.owedKobo)}</b></div>
            </div>
            {payments.length > 0 && (
              <ul className="list pay-list">
                {payments.map((p) => (
                  <li key={p.id} className={p.reversed ? 'reversed' : undefined}>
                    <span><b>{methodName[p.method]}</b><small>{shortDate(p.paidOn)} · recorded by {p.recordedBy} · <Link href={`${base}/payments/${p.id}`}>Receipt {receiptNo(p.number)}</Link>
                      {p.receiptKobo !== p.amountKobo && ` (part of ${money(p.receiptKobo)})`}</small></span>
                    <b>{p.reversed ? <span className="tag grey">Reversed</span> : money(p.amountKobo)}</b>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">
              {order.status === 'CANCELLED' ? 'This order was cancelled.'
                : order.owedKobo === '0' ? `Fully paid${order.paidOn ? ` on ${longDate(order.paidOn)}` : ''}.`
                : order.payFirst ? `This customer pays first, so the goods leave after they pay ${money(order.owedKobo)}.`
                : `${order.paidKobo === '0' ? 'The full amount' : `The rest, ${money(order.owedKobo)},`} is due by ${longDate(order.dueOn)}${order.dueOn < new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date()) ? ', so it is late' : ''}.`}
            </p>
          </section>

          <section className="card">
            <h2>History of this order</h2>
            <ul className="timeline">
              {events.map((e) => (
                <li key={e.id}>
                  <b>{e.who}</b> {eventText[e.action] ?? e.action.toLowerCase()} {e.action !== 'CREATED' && e.details && <span>{e.details}</span>}
                  <small> · {shortDate(e.when)}, {clock(e.when)}</small>
                </li>
              ))}
            </ul>
            {order.approvedByName && order.status !== 'NEEDS_APPROVAL' && (
              <p className="hint">Approved by {order.approvedByName}{order.approvedAt ? ` on ${shortDate(order.approvedAt)}` : ''}.</p>
            )}
          </section>
        </div>

        <div className="stack">
          <section className="card">
            <h2>Customer</h2>
            <div>
              <Link href={`${base}/customers/${customer.id}`}><b>{customer.name}</b></Link>
              <p className="small">{customer.contactName && `${customer.contactName} · `}<a className="phone" href={`tel:${customer.phone.replace(/[^0-9+]/g, '')}`}>{customer.phone}</a></p>
            </div>
            <p className="small muted">
              Owes {money(customer.owedKobo)} in total · {customer.creditLimitKobo === '0' ? 'pays first' : `limit ${money(customer.creditLimitKobo)}`}
            </p>
          </section>
          <section className="card">
            <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Delivery</h2>
              {can.deliver && <Link className="small" href={`${base}/deliveries/new?order=${orderId}`}>{site ? '+ Load' : '+ Hand over'}</Link>}</div>
            {site ? (
              <div className="small">
                <b>{site.address}</b>
                <p>{site.receiverName} receives it · <a className="phone" href={`tel:${site.receiverPhone.replace(/[^0-9+]/g, '')}`}>{site.receiverPhone}</a></p>
                {site.landmark && <p className="muted">{site.landmark}</p>}
              </div>
            ) : <p className="small">The customer collects from the store.</p>}
            {deliveries.length > 0 && (
              <ul className="list pay-list">
                {deliveries.map((d) => (
                  <li key={d.id} className={d.status === 'CANCELLED' ? 'reversed' : undefined}>
                    <span><Link href={`${base}/deliveries/${d.id}`}><b>{deliveryNo(d.number)}</b></Link>
                      <small>{items(d.items, amount, plural)}</small>
                      <small>{shortDate(d.createdAt)}{d.driverName ? ` · ${d.driverName}` : ''}{d.vehicle ? `, ${d.vehicle}` : ''}</small></span>
                    {d.status === 'ON_THE_WAY' ? <span className="tag navy">On the way</span> : d.status === 'CANCELLED' ? <span className="tag grey">Cancelled</span>
                      : d.items.some((i) => Number(i.broken) || Number(i.returned)) ? <span className="tag bad">Some broken or back</span>
                      : <span className="tag ok">{d.collected ? 'Collected' : 'Arrived'}</span>}
                  </li>
                ))}
              </ul>
            )}
            {order.status === 'CONFIRMED' && order.payFirst && order.owedKobo !== '0' && order.delivery !== 'DELIVERED' && (
              <p className="hint">Pays first: the goods can leave once {money(order.owedKobo)} is paid.</p>
            )}
          </section>
          {order.note && <section className="card"><h2>Note</h2><p className="small">{order.note}</p></section>}
        </div>
      </div>

      {asking && (
        <Dialog title={`Cancel ${orderNo(order.number)}?`} onClose={() => setAsking(false)}>
          <p>The order stays in your records as cancelled, and the stock it promised becomes free to sell. This cannot be undone.</p>
          <label className="field">
            <span>Why is it cancelled?</span>
            <input value={reason} maxLength={200} placeholder="For example: customer changed their mind" onChange={(e) => setReason(e.target.value)} />
          </label>
          <Alert>{problem}</Alert>
          <button type="button" className="button danger" disabled={busy} onClick={() => act('cancel', { reason }, 'Order cancelled.')}>
            {busy ? 'Cancelling…' : 'Yes, cancel the order'}
          </button>
          <button type="button" className="button second" onClick={() => setAsking(false)}>Keep the order</button>
        </Dialog>
      )}
    </>
  );
}

export default function OrderDetailPage() {
  return <Suspense><OrderPage /></Suspense>;
}
