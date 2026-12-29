'use client';
import { money } from '@/lib/catalogue';

export type OrderStatus = 'NEEDS_APPROVAL' | 'CONFIRMED' | 'CANCELLED';

export interface OrderRow {
  id: string; number: number; status: OrderStatus; payFirst: boolean; approvalReasons: string[]; customer: string;
  createdAt: string; totalKobo: string; owedKobo: string; takenBy: string; dueOn: string; delivery: DeliveryState | null;
}
export interface OrderLine {
  productId: string; name: string; spec: string; unit: string; decimals: 0 | 3; quantity: string; listPriceKobo: string;
  priceKobo: string; totalKobo: string; active: boolean; trackStock: boolean; inStore: string; promised: string; nowPriceKobo: string;
  taken: string;
}
export interface OrderView {
  order: {
    id: string; number: number; status: OrderStatus; revision: number; payFirst: boolean; approvalReasons: string[];
    approvedByName: string | null; approvedAt: string | null; listKobo: string; productsKobo: string; discountKobo: string;
    transportKobo: string; vatRateBp: number; vatKobo: string; totalKobo: string; paidKobo: string; owedKobo: string; dueOn: string;
    note: string; cancelReason: string; takenBy: string; createdAt: string; mine: boolean; customerId: string; siteId: string | null;
    paidOn: string | null; delivery: DeliveryState | null; boardOn: boolean; boardStage: string | null; boardUrgent: boolean;
  };
  deliveries: { id: string; number: number; status: DeliveryStatus; collected: boolean; driverName: string; vehicle: string; createdAt: string;
    confirmedAt: string | null; receivedBy: string; items: { name: string; spec: string; unit: string; loaded: string; broken: string | null; returned: string | null }[] }[];
  payments: { id: string; number: number; amountKobo: string; receiptKobo: string; method: Method; paidOn: string; recordedBy: string; reversed: boolean }[];
  lines: OrderLine[];
  customer: { id: string; name: string; contactName: string; phone: string; creditLimitKobo: string; owedKobo: string };
  site: { id: string; address: string; landmark: string; receiverName: string; receiverPhone: string } | null;
  events: { id: string; who: string; action: string; details: string; when: string }[];
  can: { edit: boolean; cancel: boolean; approve: boolean; pay: boolean; deliver: boolean };
}

// Order numbers are shown with the company's own letters, like LE-1042. The company pages set the letters
// once the company has loaded (setOrderLetters), so every page and printout uses them. Keep in step with
// orderNo() in the backend.
let letters = 'YB';
export const setOrderLetters = (prefix: string) => { letters = prefix; };
export const orderNo = (n: number) => `${letters}-${n}`;

/** What someone typed in a money box ("21,000" or "₦21000.50") → kobo, or null if it is not an amount. */
export function koboOf(text: string): bigint | null {
  const clean = text.replace(/[₦,\s]/g, '').replace(/^N(?=\d)/i, '');
  if (clean === '') return 0n;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, part = ''] = clean.split('.');
  return BigInt(whole!) * 100n + BigInt(part.padEnd(2, '0'));
}

/** What someone typed in a quantity box → a clean number as text ("2.5"), or null. */
export function quantityOf(text: string, decimals: number): string | null {
  const clean = text.replace(/,/g, '').trim();
  if (!/^\d{1,12}(\.\d{1,3})?$/.test(clean) || !/[1-9]/.test(clean)) return null;
  if (decimals === 0 && clean.includes('.') && !/\.0*$/.test(clean)) return null;
  return clean;
}

function thousandths(quantity: string) {
  const [whole, part = ''] = quantity.split('.');
  return BigInt(whole!) * 1000n + BigInt((part + '000').slice(0, 3));
}
export const lineTotal = (quantity: string, priceKobo: bigint) => (thousandths(quantity) * priceKobo + 500n) / 1000n;
export const vatOn = (kobo: bigint, rateBp: number) => (kobo * BigInt(rateBp) + 5000n) / 10000n;
export const showRate = (bp: number) => `${bp / 100}%`;

export interface Draftline { productId: string; name: string; spec: string; unit: string; decimals: 0 | 3; listPriceKobo: string;
  trackStock: boolean; free: string; quantity: string; price: string }

/** Adds everything up exactly as the backend will. */
export function work(lines: Draftline[], discountText: string, transportText: string, vatRateBp: number) {
  let list = 0n;
  let products = 0n;
  let ready = lines.length > 0;
  const totals = lines.map((l) => {
    const q = quantityOf(l.quantity, l.decimals);
    const p = koboOf(l.price);
    if (q === null || p === null) { ready = false; return null; }
    list += lineTotal(q, BigInt(l.listPriceKobo));
    const t = lineTotal(q, p);
    products += t;
    return t;
  });
  const discount = koboOf(discountText);
  const transport = koboOf(transportText);
  if (discount === null || transport === null || (discount ?? 0n) > products) ready = false;
  const d = discount ?? 0n;
  const vat = vatOn(products - (d > products ? 0n : d), vatRateBp);
  const total = products - (d > products ? 0n : d) + (transport ?? 0n) + vat;
  const given = list - (products - d);
  return { totals, list, products, discount: d, transport: transport ?? 0n, vat, total, given, ready };
}

export const lagosToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());

/** Plain words and a colour for an order's state. */
export function stateTag(o: { status: OrderStatus; payFirst: boolean; owedKobo: string; totalKobo: string; dueOn?: string }) {
  if (o.status === 'CANCELLED') return { text: 'Cancelled', tone: 'grey' };
  if (o.status === 'NEEDS_APPROVAL') return { text: 'Needs approval', tone: 'navy' };
  if (o.owedKobo === '0') return { text: 'Paid', tone: 'ok' };
  if (o.dueOn && o.dueOn < lagosToday() && !o.payFirst) return { text: 'Late', tone: 'bad' };
  if (o.owedKobo !== o.totalKobo) return { text: 'Part paid', tone: 'blue' };
  return o.payFirst ? { text: 'Pay before delivery', tone: '' } : { text: 'Not paid', tone: 'grey' };
}

export const reasonText: Record<string, string> = {
  DISCOUNT: 'The discount is above the limit you set',
  CREDIT: 'It takes the customer over their credit limit',
};

export const eventText: Record<string, string> = {
  CREATED: 'took the order', EDITED: 'changed', NEEDS_APPROVAL: 'sent it for approval:', APPROVED: 'approved it', CANCELLED: 'cancelled it:',
  PAID: 'recorded', PAYMENT_REVERSED: 'reversed', LOADED: 'loaded', DELIVERED: 'confirmed delivery', COLLECTED: 'handed over',
  DELIVERY_CANCELLED: 'cancelled delivery', MOVED: 'moved it', BOARD_ON: 'put it on the order board', BOARD_OFF: 'took it off the order board',
  URGENT: 'marked it urgent', NOT_URGENT: 'said it is no longer urgent',
};

export const shortDate = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short' })
  .format(new Date(iso));
export const longDate = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric' })
  .format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso));
export const clock = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: 'numeric', minute: '2-digit', hour12: true })
  .format(new Date(iso)).replace(' ', '\u00a0');

export const kobo = (n: bigint) => money(n.toString());

export type Method = 'CASH' | 'TRANSFER' | 'POS' | 'CHEQUE' | 'OTHER';
export const METHODS: [Method, string][] = [['TRANSFER', 'Bank transfer'], ['CASH', 'Cash'], ['POS', 'POS'], ['CHEQUE', 'Cheque'], ['OTHER', 'Other']];
export const methodName = Object.fromEntries(METHODS) as Record<Method, string>;

/** Receipt numbers are shown like R-0042. Keep in step with receiptNo() in the backend. */
export const receiptNo = (n: number) => `R-${String(n).padStart(4, '0')}`;

export interface PaymentRow {
  id: string; number: number; amountKobo: string; method: Method; paidOn: string; reference: string; recordedBy: string;
  reversed: boolean; customerId: string; customer: string; orders: number[] | null;
}

export type DeliveryState = 'WAITING' | 'PART' | 'ON_THE_WAY' | 'DELIVERED';
export type DeliveryStatus = 'ON_THE_WAY' | 'DELIVERED' | 'CANCELLED';
/** Waybill (delivery) numbers are shown like WB-0042. Keep in step with deliveryNo() in the backend. */
export const deliveryNo = (n: number) => `WB-${String(n).padStart(4, '0')}`;
export const deliveryTag: Record<DeliveryState, { text: string; tone: string }> = {
  WAITING: { text: 'Not sent', tone: 'grey' }, PART: { text: 'Part delivered', tone: 'blue' },
  ON_THE_WAY: { text: 'On the way', tone: 'navy' }, DELIVERED: { text: 'Delivered', tone: 'ok' },
};
export const items = (list: { name: string; spec: string; unit: string; quantity?: string; loaded?: string }[] | null, amount: (q: string) => string,
  plural: (u: string, q: string) => string) =>
  (list ?? []).map((i) => { const q = i.quantity ?? i.loaded ?? '0'; return `${amount(q)} ${plural(i.unit, q)} ${i.spec ? `${i.name} ${i.spec}` : i.name}`; }).join(', ');
