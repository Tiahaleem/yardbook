'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Dialog, Loading } from '@/components/ui';
import { money } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { longDate, methodName, orderNo, receiptNo, type Method } from '@/lib/orders';
import { HowTo } from '@/components/help';
import { CustomerLinkLine, SendOnWhatsApp, useCustomerLink } from '@/components/customer-link';
import { ReceiptDoc } from '@/components/documents';

interface Receipt {
  payment: { id: string; number: number; amountKobo: string; method: Method; paidOn: string; reference: string; note: string;
    recordedBy: string; createdAt: string; reversedAt: string | null; reversedBy: string | null; reverseReason: string; customerId: string };
  parts: { id: string; number: number; totalKobo: string; amountKobo: string; owedKobo: string; paidOn: string | null }[];
  customer: { id: string; name: string; contactName: string; phone: string; owedKobo: string };
  company: { name: string; phone: string; address: string };
  balanceAfterKobo: string;
  can: { reverse: boolean };
}

function ReceiptPage() {
  const { company, refresh } = useCompany();
  const { paymentId } = useParams<{ paymentId: string }>();
  const isNew = useSearchParams().get('new');
  const { data, error, reload } = useLoad<Receipt>(`/companies/${company.id}/payments/${paymentId}`);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const base = `/c/${company.id}`;
  const share = useCustomerLink(company.id, 'RECEIPT', paymentId);
  if (!data) return <Loading error={error} retry={reload} />;
  const { payment: p, parts, customer, company: shop } = data;
  const after = data.balanceAfterKobo;
  const message = `${shop.name}: receipt ${receiptNo(p.number)}. We received ${money(p.amountKobo)} from ${customer.name} on ${longDate(p.paidOn)} by ${methodName[p.method].toLowerCase()}`
    + ` for ${parts.map((x) => orderNo(x.number)).join(', ')}. ${after === '0' ? 'Nothing is owed after this payment. Thank you!' : `Left to pay after this payment: ${money(after)}. Thank you!`}`;

  return (
    <>
      <div className="page-top no-print">
        <div><Link href={`${base}/payments`}>← Payments</Link><h1>Receipt {receiptNo(p.number)}</h1>
          <HowTo topic="whatsapp" label="How do I send this on WhatsApp?" /></div>
        <div className="quick">
          <button type="button" className="button second" onClick={() => window.print()}>Print or save as PDF</button>
          <SendOnWhatsApp share={share} phone={customer.phone} message={message} />
        </div>
      </div>
      <CustomerLinkLine share={share} />
      {isNew && !p.reversedAt && <p className="good no-print" role="status">Payment saved. Send the receipt to {customer.name}, or print it.</p>}
      {p.reversedAt && (
        <p className="alert">Reversed by {p.reversedBy} on {longDate(p.reversedAt)}. Reason: {p.reverseReason}. This money no longer counts, and the orders owe it again.</p>
      )}

      <ReceiptDoc data={data} no={orderNo} orderHref={(id) => `${base}/orders/${id}`} />

      {!p.reversedAt && customer.owedKobo !== after && (
        <p className="hint no-print">Today {customer.name} owes {money(customer.owedKobo)}. <Link href={`${base}/customers/${customer.id}`}>See their page</Link></p>
      )}
      {data.can.reverse && (
        <div className="no-print">
          <button type="button" className="text-button red" onClick={() => { setAsking(true); setProblem(''); }}>This payment was a mistake? Reverse it</button>
        </div>
      )}
      {asking && (
        <Dialog title={`Reverse ${receiptNo(p.number)}?`} onClose={() => setAsking(false)}>
          <p>The receipt stays in your records, marked reversed. {money(p.amountKobo)} goes back to being owed by {customer.name}. This cannot be undone.</p>
          <label className="field">
            <span>Why?</span>
            <input value={reason} maxLength={200} placeholder="For example: the transfer never arrived" onChange={(e) => setReason(e.target.value)} />
          </label>
          <Alert>{problem}</Alert>
          <button type="button" className="button danger" disabled={busy} onClick={async () => {
            setBusy(true);
            setProblem('');
            try {
              await api(`/companies/${company.id}/payments/${paymentId}/reverse`, 'POST', { reason });
              setAsking(false);
              await Promise.all([reload(), refresh()]);
            } catch (e) { const err = asApiError(e); setProblem(err.fields.reason ?? err.message); }
            setBusy(false);
          }}>{busy ? 'Reversing…' : 'Yes, reverse it'}</button>
          <button type="button" className="button second" onClick={() => setAsking(false)}>Keep it</button>
        </Dialog>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense><ReceiptPage /></Suspense>;
}
