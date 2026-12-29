'use client';
// What a customer sees when they open a link from WhatsApp: the invoice, receipt or waybill (or both),
// exactly as printed, with a button to print or save it. No account needed.
import { useEffect, useRef, useState } from 'react';
import { WaybillDoc, InvoiceDoc, PriceListDoc, ReceiptDoc, StatementDoc, type DeliveryData, type InvoiceData, type PricesData, type ReceiptData, type StatementData } from '@/components/documents';
import { APP_NAME, Mark } from '@/components/ui';

type Shared = ({ kind: 'INVOICE' } & InvoiceData) | ({ kind: 'RECEIPT' } & ReceiptData) | ({ kind: 'DELIVERY' } & DeliveryData)
  | ({ kind: 'DELIVERY_INVOICE' } & DeliveryData & { invoice: InvoiceData })
  | ({ kind: 'PRICES' } & PricesData) | ({ kind: 'STATEMENT' } & StatementData);
const KIND_NAME: Record<Shared['kind'], string> = { INVOICE: 'Invoice', RECEIPT: 'Receipt', DELIVERY: 'Waybill', DELIVERY_INVOICE: 'Invoice and waybill',
  PRICES: 'Price list', STATEMENT: 'Statement' };

export default function SharedDocument() {
  const [doc, setDoc] = useState<(Shared & { prefix: string }) | null>(null);
  const [problem, setProblem] = useState('');
  const started = useRef(false);

  useEffect(() => {
    // Only once per visit, so each opening is counted once.
    if (started.current) return;
    started.current = true;
    // The code is after the # in the link, so it never reaches any server's logs as part of a web address.
    const token = window.location.hash.slice(1);
    fetch(`${process.env.NEXT_PUBLIC_API_URL}/v1/shared`, {
      method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
    }).then(async (response) => {
      const body = await response.json().catch(() => ({}));
      if (response.ok) setDoc(body);
      else setProblem(body.message ?? 'This link does not work. Ask the seller to send it again.');
    }).catch(() => setProblem('We could not connect. Check your internet and try again.'));
  }, []);

  useEffect(() => {
    if (doc) document.title = `${KIND_NAME[doc.kind]} from ${doc.company.name}`;
  }, [doc]);

  const no = (n: number) => `${doc?.prefix ?? ''}-${n}`;
  return (
    <main className="doc-page">
      {doc ? (
        <>
          <div className="doc-bar no-print">
            <span className="muted">{KIND_NAME[doc.kind]} from <b>{doc.company.name}</b></span>
            <button type="button" className="button second" onClick={() => window.print()}>Print or save as PDF</button>
          </div>
          {doc.kind === 'INVOICE' && <InvoiceDoc data={doc} no={no} />}
          {doc.kind === 'RECEIPT' && <ReceiptDoc data={doc} no={no} />}
          {doc.kind === 'DELIVERY' && <WaybillDoc data={doc} no={no} />}
          {doc.kind === 'DELIVERY_INVOICE' && (
            <div className="print-pack">
              <div className="print-page"><InvoiceDoc data={doc.invoice} no={no} /></div>
              <div className="print-page"><WaybillDoc data={doc} no={no} /></div>
            </div>
          )}
          {doc.kind === 'PRICES' && <PriceListDoc data={doc} />}
          {doc.kind === 'STATEMENT' && <StatementDoc data={doc} no={no} />}
          <p className="doc-made no-print">Sent with <Mark size={18} /> {APP_NAME}</p>
        </>
      ) : problem ? (
        <div className="card doc-gone" role="alert"><h1>Link not working</h1><p>{problem}</p></div>
      ) : (
        <p className="muted doc-wait" role="status">Opening…</p>
      )}
    </main>
  );
}
