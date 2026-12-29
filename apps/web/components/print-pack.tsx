'use client';
// Printing or sending a waybill on its own, with the invoice, or the invoice alone,
// and how many labelled copies of the waybill to print.
import { useEffect, useState } from 'react';
import { InvoiceDoc, WaybillDoc, type DeliveryData, type InvoiceData } from '@/components/documents';

export type Pack = 'WAYBILL' | 'BOTH' | 'INVOICE';
const KEY = 'yb-print-pack';
const PACKS: { value: Pack; label: string }[] = [
  { value: 'WAYBILL', label: 'Waybill only' },
  { value: 'BOTH', label: 'Invoice + waybill' },
  { value: 'INVOICE', label: 'Invoice only' },
];

/** The labels on each printed copy, in order. Goods collected at the store have no driver. */
export const copyNames = (collected: boolean) =>
  collected ? ['Customer copy', 'Office copy', 'Store copy'] : ['Customer copy', 'Driver copy', 'Office copy'];

/** What to print and how many copies. The last choice is remembered on this device; a link can ask for one (?pack=both). */
export function usePrintChoice(asked?: string | null) {
  const [pack, setPack] = useState<Pack>('WAYBILL');
  const [copies, setCopies] = useState(1);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { pack?: Pack; copies?: number };
      if (saved.pack && PACKS.some((p) => p.value === saved.pack)) setPack(saved.pack);
      if (saved.copies && saved.copies >= 1 && saved.copies <= 3) setCopies(saved.copies);
    } catch { /* first time on this device */ }
    const wanted = asked?.toUpperCase();
    if (wanted === 'BOTH' || wanted === 'WAYBILL' || wanted === 'INVOICE') setPack(wanted);
  }, [asked]);
  const save = (next: { pack: Pack; copies: number }) => { try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* not remembered */ } };
  return {
    pack, copies,
    setPack: (p: Pack) => { setPack(p); save({ pack: p, copies }); },
    setCopies: (c: number) => { setCopies(c); save({ pack, copies: c }); },
  };
}
export type PrintChoiceState = ReturnType<typeof usePrintChoice>;

/** The two rows of choices above the document. Not printed. */
export function PrintChoice({ choice, collected }: { choice: PrintChoiceState; collected: boolean }) {
  const names = copyNames(collected);
  return (
    <section className="card print-choice no-print" aria-label="What to print or send">
      <div role="radiogroup" aria-label="What to print or send" className="segmented">
        {PACKS.map((p) => (
          <button key={p.value} type="button" role="radio" aria-checked={choice.pack === p.value}
            onClick={() => choice.setPack(p.value)}>{p.label}</button>
        ))}
      </div>
      {choice.pack !== 'INVOICE' && (
        <div className="copies">
          <span id="copies-label">Waybill copies</span>
          <div role="radiogroup" aria-labelledby="copies-label" className="segmented small">
            {[1, 2, 3].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={choice.copies === n} aria-label={`${n} ${n === 1 ? 'copy' : 'copies'}`}
                onClick={() => choice.setCopies(n)}>{n}</button>
            ))}
          </div>
          <small className="muted">{choice.copies === 1 ? 'One waybill, with no copy label.' : `Labelled ${names.slice(0, choice.copies).join(', ').toLowerCase()}. Each on its own page.`}</small>
        </div>
      )}
    </section>
  );
}

/**
 * The documents themselves. On screen, one of each; when printed, each on its own page,
 * with every waybill copy.
 */
export function PrintPack({ pack, copies, waybill, invoice, no }: {
  pack: Pack; copies: number; waybill: DeliveryData; invoice: InvoiceData | null; no: (n: number) => string;
}) {
  const names = copyNames(waybill.delivery.collected);
  const waybills = Array.from({ length: pack === 'INVOICE' ? 0 : copies }, (_, i) => (
    <div key={`w${i}`} className={`print-page${i > 0 ? ' extra-copy' : ''}`}>
      <WaybillDoc data={waybill} no={no} copy={copies > 1 ? names[i] : undefined} />
    </div>
  ));
  const showInvoice = pack !== 'WAYBILL';
  return (
    <div className="print-pack">
      {showInvoice && (invoice
        ? <div className="print-page"><InvoiceDoc data={invoice} no={no} /></div>
        : <p className="muted no-print" role="status">Opening the invoice…</p>)}
      {waybills}
    </div>
  );
}
