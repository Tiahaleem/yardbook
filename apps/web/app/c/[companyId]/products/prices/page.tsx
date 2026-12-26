'use client';
import Link from 'next/link';
import { useCompany } from '@/components/company-context';
import { CustomerLinkLine, SendOnWhatsApp, useCustomerLink } from '@/components/customer-link';
import { PriceListDoc, type PricesData } from '@/components/documents';
import { HowTo } from '@/components/help';
import { money, productName } from '@/lib/catalogue';
import { useLoad } from '@/lib/client';
import { longDate } from '@/lib/orders';

/** The price list: on screen, printed, or sent on WhatsApp with a link that always shows today's prices. */
export default function PriceListPage() {
  const { company } = useCompany();
  const share = useCustomerLink(company.id, 'PRICES', company.id);
  const { data, error } = useLoad<PricesData>(`/companies/${company.id}/prices`);
  const base = `/c/${company.id}`;
  if (error) return <p className="alert" role="alert">{error.message}</p>;
  if (!data) return <p className="muted" role="status">Loading…</p>;
  // Long lists: the first 30 in the message, the rest through the link.
  const shown = data.products.slice(0, 30);
  const message = `${company.name} price list, ${longDate(data.asOf)}:\n\n${shown.map((p) => `• ${productName(p)}: ${money(p.priceKobo)} per ${p.unit}`).join('\n')}`
    + `${data.products.length > shown.length ? `\n…and ${data.products.length - shown.length} more` : ''}\n\nPrices can change. Please confirm with us before you pay.`;
  return (
    <>
      <div className="page-top no-print">
        <div><Link href={`${base}/products`}>← Products</Link><h1>Price list</h1><p className="lead">Every product you still sell, with today’s prices.</p><HowTo topic="price-list" /></div>
        <div className="quick">
          <button type="button" className="button second" onClick={() => window.print()}>Print or save as PDF</button>
          {data.products.length > 0 && <SendOnWhatsApp share={share} phone="" message={message} />}
        </div>
      </div>
      <CustomerLinkLine share={share} />
      <PriceListDoc data={data} />
    </>
  );
}
