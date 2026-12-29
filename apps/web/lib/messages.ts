// The WhatsApp messages that go with an invoice and a waybill. The link to the full document is added after.
import { money } from '@/lib/catalogue';
import { deliveryNo, longDate, orderNo, type DeliveryStatus } from '@/lib/orders';

interface Shop { name: string; bankName: string; accountName: string; accountNumber: string }
interface Order { number: number; totalKobo: string; paidKobo: string; owedKobo: string; dueOn: string }
interface Trip { number: number; status: DeliveryStatus; collected: boolean; orderNumber: number; customer: string;
  driverName: string; driverPhone: string; vehicle: string; receivedBy: string }

const bankOf = (shop: Shop) => (shop.accountNumber ? `${shop.bankName}, ${shop.accountName}, ${shop.accountNumber}` : '');

/** "Total ₦… , paid ₦… . Balance due ₦… by … . Pay into: …" */
function moneyPart(shop: Shop, o: Order) {
  const bank = bankOf(shop);
  return `Total ${money(o.totalKobo)}${o.paidKobo !== '0' ? `, paid ${money(o.paidKobo)}` : ''}. `
    + (o.owedKobo === '0' ? 'Fully paid. Thank you!' : `Balance due ${money(o.owedKobo)} by ${longDate(o.dueOn)}.`)
    + (bank && o.owedKobo !== '0' ? ` Pay into: ${bank}.` : '');
}

/** Where the goods are: on the way, collected, delivered or cancelled. */
function tripPart(d: Trip) {
  const driver = [d.driverName, d.driverPhone && `(${d.driverPhone})`].filter(Boolean).join(' ');
  return d.status === 'CANCELLED' ? 'This delivery was cancelled.'
    : d.status === 'DELIVERED' ? `${d.collected ? 'Collected at the store' : 'Delivered'}${d.receivedBy ? `, received by ${d.receivedBy}` : ''}. Thank you!`
    : d.collected ? 'Ready to collect at the store.'
    : `Your goods are on the way${driver ? ` with ${driver}` : ''}${d.vehicle ? `, vehicle ${d.vehicle}` : ''}.`;
}

export const invoiceMessage = (shop: Shop, o: Order, customer: string) =>
  `${shop.name}: invoice ${orderNo(o.number)} for ${customer}. ${moneyPart(shop, o)}`;

export const waybillMessage = (shop: { name: string }, d: Trip) =>
  `${shop.name}: waybill ${deliveryNo(d.number)} for order ${orderNo(d.orderNumber)}, ${d.customer}. ${tripPart(d)}`;

export const invoiceAndWaybillMessage = (shop: Shop, o: Order, d: Trip) =>
  `${shop.name}: invoice ${orderNo(o.number)} and waybill ${deliveryNo(d.number)} for ${d.customer}. ${tripPart(d)} ${moneyPart(shop, o)}`;
