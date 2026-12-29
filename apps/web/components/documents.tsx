// The invoice, receipt and delivery note as they print. Staff pages and the customer's link page both
// use these, so a customer sees exactly what the printed copy shows, and nothing else.
import Link from 'next/link';
import { amount, money, plural, productName } from '@/lib/catalogue';
import { clock, deliveryNo, longDate, methodName, receiptNo, showRate, type DeliveryStatus, type Method } from '@/lib/orders';

/** Order numbers, with the company's letters: n => "LE-1042". */
type No = (n: number) => string;

export interface InvoiceData {
  company: { name: string; phone: string; address: string; rcNumber: string; tin: string; bankName: string; accountName: string;
    accountNumber: string; invoiceNote: string };
  order: { number: number; status: string; createdAt: string; dueOn: string; productsKobo: string; discountKobo: string; vatRateBp: number;
    vatKobo: string; transportKobo: string; totalKobo: string; paidKobo: string; owedKobo: string };
  lines: { productId: string; name: string; spec: string; unit: string; quantity: string; priceKobo: string; totalKobo: string }[];
  customer: { name: string; contactName: string; phone: string };
  site: { address: string; receiverName: string; receiverPhone: string } | null;
}

export function InvoiceDoc({ data, no }: { data: InvoiceData; no: No }) {
  const { company, order: o, lines, customer, site } = data;
  const bank = company.accountNumber ? `${company.bankName}, ${company.accountName}, ${company.accountNumber}` : '';
  return (
    <article className={o.status === 'CANCELLED' ? 'receipt void invoice' : o.status === 'NEEDS_APPROVAL' ? 'receipt draft invoice' : 'receipt invoice'}>
      <header>
        <div><b className="shop">{company.name}</b><small>{[company.address, company.phone].filter(Boolean).join(' · ')}</small>
          {(company.rcNumber || company.tin) && <small>{[company.rcNumber && `RC ${company.rcNumber.replace(/^RC\s*/i, '')}`, company.tin && `TIN ${company.tin}`].filter(Boolean).join(' · ')}</small>}</div>
        <div className="right"><span className="kind">{o.status === 'NEEDS_APPROVAL' ? 'Draft invoice' : 'Invoice'}</span><b>{no(o.number)}</b>
          <small>{longDate(o.createdAt)}</small>{o.owedKobo !== '0' && o.status !== 'CANCELLED' && <small>Due {longDate(o.dueOn)}</small>}</div>
      </header>
      <div className="note-grid">
        <div><small>Bill to</small><b>{customer.name}</b><span>{[customer.contactName, customer.phone].filter(Boolean).join(' · ')}</span></div>
        <div><small>Deliver to</small>{site ? <><b>{site.address}</b><span>{site.receiverName} · {site.receiverPhone}</span></> : <b>Collected at the store</b>}</div>
      </div>
      <table>
        <thead><tr><th>Product</th><th>Quantity</th><th>Price</th><th>Amount</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.productId}><td>{productName(l)}</td><td>{amount(l.quantity)} {plural(l.unit, l.quantity)}</td><td>{money(l.priceKobo)}</td><td>{money(l.totalKobo)}</td></tr>
          ))}
        </tbody>
      </table>
      <dl className="sum wide">
        <dt>Products</dt><dd>{money(o.productsKobo)}</dd>
        {o.discountKobo !== '0' && <><dt>Discount</dt><dd>−{money(o.discountKobo)}</dd></>}
        {o.vatRateBp > 0 && <><dt>VAT ({showRate(o.vatRateBp)})</dt><dd>{money(o.vatKobo)}</dd></>}
        {o.transportKobo !== '0' && <><dt>Transport</dt><dd>{money(o.transportKobo)}</dd></>}
        <dt className="total">Total</dt><dd className="total">{money(o.totalKobo)}</dd>
        {o.paidKobo !== '0' && <><dt>Paid</dt><dd>−{money(o.paidKobo)}</dd></>}
        {o.status !== 'CANCELLED' && <><dt className="total">Balance due</dt><dd className="total">{money(o.owedKobo)}</dd></>}
      </dl>
      {bank && o.owedKobo !== '0' && o.status !== 'CANCELLED' && (
        <div className="pay-into"><small>Please pay into</small><b>{company.accountNumber}</b><span>{company.bankName} · {company.accountName}</span>
          <span className="muted">Use {no(o.number)} as the payment reference.</span></div>
      )}
      {company.invoiceNote && <p className="small">{company.invoiceNote}</p>}
      <footer>Thank you for your business.</footer>
    </article>
  );
}

export interface ReceiptData {
  company: { name: string; phone: string; address: string };
  payment: { number: number; amountKobo: string; method: Method; paidOn: string; reference: string; note: string; recordedBy: string;
    createdAt: string; reversedAt: string | null };
  parts: { id: string; number: number; totalKobo: string; amountKobo: string; owedKobo: string }[];
  customer: { name: string };
  balanceAfterKobo: string;
}

/** `orderHref` makes each order number a link, for staff. The customer's copy has plain numbers. */
export function ReceiptDoc({ data, no, orderHref }: { data: ReceiptData; no: No; orderHref?: (id: string) => string }) {
  const { company: shop, payment: p, parts, customer } = data;
  return (
    <article className={p.reversedAt ? 'receipt pay void' : 'receipt pay'}>
      <header>
        <div><b className="shop">{shop.name}</b><small>{[shop.address, shop.phone].filter(Boolean).join(' · ')}</small></div>
        <div className="right"><span className="kind">Receipt</span><b>{receiptNo(p.number)}</b><small>{longDate(p.paidOn)}</small></div>
      </header>
      <div className="paid-box">
        <small>Received from</small><b>{customer.name}</b>
        <small>Amount</small><b className="big">{money(p.amountKobo)}</b>
        <small>Paid by</small><span>{methodName[p.method]}{p.reference && ` · ${p.reference}`}</span>
      </div>
      <table>
        <thead><tr><th>Order</th><th>Order total</th><th>This payment</th><th>Left to pay</th></tr></thead>
        <tbody>
          {parts.map((x) => (
            <tr key={x.id}>
              <td>{orderHref ? <Link href={orderHref(x.id)}>{no(x.number)}</Link> : no(x.number)}</td>
              <td>{money(x.totalKobo)}</td><td>{money(x.amountKobo)}</td>
              <td>{x.owedKobo === '0' ? 'Fully paid' : money(x.owedKobo)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="balance">{data.balanceAfterKobo === '0' ? `After this payment, ${customer.name} owed nothing.` : `After this payment, ${customer.name} owed ${money(data.balanceAfterKobo)} in total.`}</p>
      {p.note && <p className="small">Note: {p.note}</p>}
      <footer>Recorded by {p.recordedBy} on {longDate(p.createdAt)} at {clock(p.createdAt)}. Thank you for your business.</footer>
    </article>
  );
}

export interface DeliveryData {
  company: { name: string; phone: string; address: string; rcNumber: string };
  delivery: { number: number; status: DeliveryStatus; collected: boolean; driverName: string; driverPhone: string; vehicle: string; note: string;
    loadedBy: string; createdAt: string; receivedBy: string; confirmNote: string; confirmedBy: string | null; confirmedAt: string | null;
    orderNumber: number; customer: string; phone: string; contactName: string; address: string | null; landmark: string | null;
    receiverName: string | null; receiverPhone: string | null };
  lines: { productId: string; name: string; spec: string; unit: string; loaded: string; arrived: string | null; broken: string | null; returned: string | null }[];
}

/** Totals per unit, such as "400 bags · 2,000 pieces". Different units are never added together. */
function totalsByUnit(lines: { unit: string; loaded: string }[]) {
  const byUnit = new Map<string, number>();
  for (const l of lines) byUnit.set(l.unit, (byUnit.get(l.unit) ?? 0) + Number(l.loaded));
  return [...byUnit].map(([unit, total]) => `${amount(total.toFixed(3))} ${plural(unit, total.toFixed(3))}`).join(' · ');
}

/**
 * The waybill that travels with the goods. No prices: the driver and the site don't need them.
 * `copy` labels a printed copy, such as "Driver copy".
 */
export function WaybillDoc({ data, no, copy }: { data: DeliveryData; no: No; copy?: string }) {
  const { company: shop, delivery: d, lines } = data;
  const delivered = d.status === 'DELIVERED';
  return (
    <article className={`receipt waybill${d.status === 'CANCELLED' ? ' void' : ''}`}>
      <header>
        <div><b className="shop">{shop.name}</b><small>{[shop.address, shop.phone].filter(Boolean).join(' · ')}</small>
          {shop.rcNumber && <small>RC {shop.rcNumber.replace(/^RC\s*/i, '')}</small>}</div>
        <div className="right">{copy && <span className="copy-label">{copy}</span>}
          <span className="kind">Waybill</span><b>{deliveryNo(d.number)}</b><small>{longDate(d.createdAt)}</small>
          <small>Order {no(d.orderNumber)}</small></div>
      </header>
      <div className="note-grid">
        <div><small>Customer</small><b>{d.customer}</b><span>{[d.contactName, d.phone].filter(Boolean).join(' · ')}</span></div>
        <div><small>{d.collected ? 'Collected' : 'Deliver to'}</small>
          {d.collected ? <b>At the store</b> : <><b>{d.address}</b>{d.landmark && <span>{d.landmark}</span>}
            {(d.receiverName || d.receiverPhone) && <span>Receiver: {[d.receiverName, d.receiverPhone].filter(Boolean).join(' · ')}</span>}</>}</div>
        {!d.collected && <div><small>Driver</small><b>{d.driverName || '—'}</b>{d.driverPhone && <span>{d.driverPhone}</span>}</div>}
        {!d.collected && <div><small>Vehicle</small><b>{d.vehicle || '—'}</b></div>}
      </div>
      <table>
        <thead><tr><th className="n">#</th><th>Goods</th><th>Quantity</th>{delivered && <><th>Arrived</th><th>Broken / back</th></>}</tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.productId}>
              <td className="n">{i + 1}</td><td>{productName(l)}</td><td>{amount(l.loaded)} {plural(l.unit, l.loaded)}</td>
              {delivered && <><td>{amount(l.arrived!)}</td>
                <td>{Number(l.broken) || Number(l.returned) ? `${amount(l.broken!)} broken, ${amount(l.returned!)} back` : '—'}</td></>}
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td className="n" /><td>{lines.length === 1 ? '1 item' : `${lines.length} items`}</td><td>{totalsByUnit(lines)}</td>
          {delivered && <><td /><td /></>}</tr></tfoot>
      </table>
      {d.note && <p className="small">Note: {d.note}</p>}
      {delivered ? (
        <p className="balance">{d.collected ? 'Handed over' : 'Arrived'}{d.receivedBy ? `, received by ${d.receivedBy}` : ''}. Confirmed by {d.confirmedBy} on {longDate(d.confirmedAt!)} at {clock(d.confirmedAt!)}.
          {d.confirmNote && <><br /><span className="muted">{d.confirmNote}</span></>}</p>
      ) : null}
      <div className="waybill-signs">
        {(d.collected ? ['Handed over by', 'Collected by'] : ['Dispatched by', 'Driver']).map((who) => (
          <div key={who}><b>{who}</b><div className="sign-line"><span>Name and signature</span></div><div className="sign-line short"><span>Date</span></div></div>
        ))}
      </div>
      <footer>Loaded by {d.loadedBy} on {longDate(d.createdAt)} at {clock(d.createdAt)}.{d.collected ? '' : ' Please check the goods on arrival.'}</footer>
    </article>
  );
}

export interface PricesData {
  company: { name: string; phone: string; address: string };
  products: { id: string; name: string; spec: string; unit: string; priceKobo: string }[];
  asOf: string;
}

export function PriceListDoc({ data }: { data: PricesData }) {
  const { company, products } = data;
  return (
    <article className="receipt prices">
      <header>
        <div><b className="shop">{company.name}</b><small>{[company.address, company.phone].filter(Boolean).join(' · ')}</small></div>
        <div className="right"><span className="kind">Price list</span><small>Prices as of {longDate(data.asOf)}</small></div>
      </header>
      {products.length === 0 ? <p className="muted">No products yet.</p> : (
        <table>
          <thead><tr><th>Product</th><th>Price</th></tr></thead>
          <tbody>
            {products.map((p) => <tr key={p.id}><td>{productName(p)}</td><td>{money(p.priceKobo)} <span className="muted">per {p.unit}</span></td></tr>)}
          </tbody>
        </table>
      )}
      <footer>Prices can change. Please confirm with us before you pay.</footer>
    </article>
  );
}

export interface StatementData {
  company: { name: string; phone: string; address: string; rcNumber: string; bankName: string; accountName: string; accountNumber: string };
  customer: { name: string; contactName: string; phone: string };
  from: string | null; to: string;
  openingKobo: string; ordersKobo: string; paidKobo: string; closingKobo: string;
  lines: { day: string; kind: 'ORDER' | 'PAYMENT'; number: number; detail: string; debitKobo: string; creditKobo: string; balanceKobo: string }[];
}

/** "17 Sep 2026", short enough for a table column. */
const shortDay = (day: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T12:00:00Z`));

/** "1 Jan to 26 Dec 2026", or "Up to 26 Dec 2026" from the very start. */
export const statementPeriod = (from: string | null, to: string) => (from ? `${longDate(from)} to ${longDate(to)}` : `Everything up to ${longDate(to)}`);

export function StatementDoc({ data, no }: { data: StatementData; no: No }) {
  const { company, customer } = data;
  const owes = BigInt(data.closingKobo);
  return (
    <article className="receipt statement">
      <header>
        <div><b className="shop">{company.name}</b><small>{[company.address, company.phone].filter(Boolean).join(' · ')}</small>
          {company.rcNumber && <small>RC {company.rcNumber.replace(/^RC\s*/i, '')}</small>}</div>
        <div className="right"><span className="kind">Statement</span><small>{statementPeriod(data.from, data.to)}</small></div>
      </header>
      <div className="note-grid">
        <div><small>Customer</small><b>{customer.name}</b><span>{[customer.contactName, customer.phone].filter(Boolean).join(' · ')}</span></div>
        <div><small>{owes > 0n ? 'Balance owing' : owes < 0n ? 'In credit' : 'Balance'}</small><b className="big">{money((owes < 0n ? -owes : owes).toString())}</b></div>
      </div>
      <table className="statement-table">
        <thead><tr><th>Date</th><th>Details</th><th>Charged</th><th>Paid</th><th>Balance</th></tr></thead>
        <tbody>
          <tr className="brought"><td>{data.from ? shortDay(data.from) : ''}</td><td>Balance brought forward</td><td /><td /><td>{money(data.openingKobo)}</td></tr>
          {data.lines.map((l) => (
            <tr key={`${l.kind}-${l.number}`}>
              <td>{shortDay(l.day)}</td>
              <td>{l.kind === 'ORDER' ? <><b>Order {no(l.number)}</b>{l.detail && <span className="muted"> · {l.detail}</span>}</>
                : <><b>Payment {receiptNo(l.number)}</b><span className="muted"> · {l.detail}</span></>}
                {/* On a phone the Charged and Paid columns fold in here. */}
                <span className="phone-amount">{l.kind === 'ORDER' ? `+${money(l.debitKobo)}` : `−${money(l.creditKobo)}`}</span></td>
              <td>{l.debitKobo !== '0' ? money(l.debitKobo) : ''}</td>
              <td>{l.creditKobo !== '0' ? money(l.creditKobo) : ''}</td>
              <td>{money(l.balanceKobo)}</td>
            </tr>
          ))}
          {data.lines.length === 0 && <tr><td colSpan={5} className="muted">No orders or payments in these dates.</td></tr>}
        </tbody>
      </table>
      <dl className="sum wide">
        <dt>Brought forward</dt><dd>{money(data.openingKobo)}</dd>
        <dt>Orders</dt><dd>{money(data.ordersKobo)}</dd>
        <dt>Paid</dt><dd>−{money(data.paidKobo)}</dd>
        <dt className="total">{owes < 0n ? 'In credit' : 'Balance owing'}</dt><dd className="total">{money((owes < 0n ? -owes : owes).toString())}</dd>
      </dl>
      {owes > 0n && company.accountNumber && (
        <div className="pay-into"><small>Please pay into</small><b>{company.accountNumber}</b><span>{company.bankName} · {company.accountName}</span></div>
      )}
      <footer>Orders waiting for approval are not included. Please tell us if anything looks wrong.</footer>
    </article>
  );
}
