'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCompany } from '@/components/company-context';
import { Loading } from '@/components/ui';
import { invoiceMessage } from '@/lib/messages';
import { CustomerLinkLine, SendOnWhatsApp, useCustomerLink } from '@/components/customer-link';
import { InvoiceDoc } from '@/components/documents';
import { useLoad } from '@/lib/client';
import { deliveryNo, orderNo, type OrderView } from '@/lib/orders';
import { HowTo } from '@/components/help';

export default function InvoicePage() {
  const { company, me } = useCompany();
  const { orderId } = useParams<{ orderId: string }>();
  const { data, error, reload } = useLoad<OrderView>(`/companies/${company.id}/orders/${orderId}`);
  const base = `/c/${company.id}`;
  const share = useCustomerLink(company.id, 'INVOICE', orderId);
  if (!data) return <Loading error={error} retry={reload} />;
  const { order: o, customer } = data;
  const bank = company.accountNumber ? `${company.bankName}, ${company.accountName}, ${company.accountNumber}` : '';
  const message = invoiceMessage(company, o, customer.name);
  // A waybill belongs to a load of goods, so it is printed from the delivery, with this invoice if wanted.
  const trips = data.deliveries.filter((d) => d.status !== 'CANCELLED');

  return (
    <>
      <div className="page-top no-print">
        <div><Link href={`${base}/orders/${orderId}`}>← {orderNo(o.number)}</Link><h1>Invoice {orderNo(o.number)}</h1>
          <HowTo topic="whatsapp" label="How do I send this on WhatsApp?" /></div>
        <div className="quick">
          <button type="button" className="button second" onClick={() => window.print()}>Print or save as PDF</button>
          <SendOnWhatsApp share={share} phone={customer.phone} message={message} />
        </div>
      </div>
      <CustomerLinkLine share={share} />
      {!bank && me.role === 'OWNER' && (
        <p className="note no-print">Add your bank details and RC number in <Link href={`${base}/settings`}>Settings</Link> so they show on invoices.</p>
      )}
      {trips.length > 0 && (
        <p className="note no-print">Print it with a waybill:{' '}
          {trips.map((d, i) => <span key={d.id}>{i > 0 && ' · '}<Link href={`${base}/deliveries/${d.id}?pack=both`}>{deliveryNo(d.number)}</Link></span>)}
        </p>
      )}
      {o.status === 'NEEDS_APPROVAL' && <p className="note no-print">This order still needs the owner’s approval. The invoice is marked as a draft until then.</p>}

      <InvoiceDoc data={{ ...data, company }} no={orderNo} />
    </>
  );
}
