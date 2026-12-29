'use client';
// "Send on WhatsApp" with a private customer link to the full document, and the line that shows
// whether the link was opened, with Copy and Switch off.
import { useCallback, useEffect, useState } from 'react';
import { Dialog } from '@/components/ui';
import { api, asApiError } from '@/lib/client';
import { clock, longDate } from '@/lib/orders';

export type LinkKind = 'INVOICE' | 'RECEIPT' | 'DELIVERY' | 'DELIVERY_INVOICE' | 'PRICES' | 'STATEMENT';
interface Link { token: string; createdAt: string; createdBy: string; opens: number; lastOpenedAt: string | null }

const NAMES: Record<LinkKind, string> = { INVOICE: 'invoice', RECEIPT: 'receipt', DELIVERY: 'waybill', DELIVERY_INVOICE: 'invoice and waybill',
  PRICES: 'price list', STATEMENT: 'statement' };

/** A Nigerian number like 0803 555 0103 becomes 2348035550103 for WhatsApp. No number: WhatsApp asks who to send to. */
export const whatsappNumber = (phone: string) => {
  const digits = phone.replace(/\D/g, '');
  return digits.startsWith('0') && digits.length === 11 ? `234${digits.slice(1)}` : digits;
};
const linkUrl = (token: string) => `${window.location.origin}/doc#${token}`;
const waUrl = (phone: string, text: string) => `https://wa.me/${whatsappNumber(phone)}?text=${encodeURIComponent(text)}`;
const withLink = (message: string, kind: LinkKind, token: string) => `${message}\n\nSee the full ${NAMES[kind]}: ${linkUrl(token)}`;

export function useCustomerLink(companyId: string, kind: LinkKind, targetId: string) {
  const [link, setLink] = useState<Link | null | undefined>(undefined);
  const path = `/companies/${companyId}/links`;
  const load = useCallback(async () => {
    if (!targetId) return; // not known yet (for example the order of a delivery still loading)
    try { setLink((await api<{ link: Link | null }>(`${path}?kind=${kind}&id=${targetId}`)).link); } catch { setLink(null); }
  }, [path, kind, targetId]);
  useEffect(() => { void load(); }, [load]);
  return {
    kind, link, load,
    make: async (extra: object = {}) => { const made = (await api<{ link: Link }>(path, 'POST', { kind, id: targetId, ...extra })).link; setLink(made); return made; },
    stop: async () => { await api(`${path}/stop`, 'POST', { kind, id: targetId }); setLink(null); },
  };
}
type Customer = ReturnType<typeof useCustomerLink>;

/** Opens WhatsApp with the message and the link. The first time, it makes the link. */
export function SendOnWhatsApp({ share, phone, message, fresh }: { share: Customer; phone: string; message: string; fresh?: object }) {
  const [busy, setBusy] = useState(false);
  // A statement gets a new link each time, for the dates on screen; everything else reuses its one link.
  if (share.link && !fresh) {
    return <a className="button" target="_blank" rel="noreferrer" href={waUrl(phone, withLink(message, share.kind, share.link.token))}>Send on WhatsApp</a>;
  }
  return (
    <button type="button" className="button" disabled={busy || share.link === undefined} onClick={async () => {
      // Open the new tab straight away, or phones block it as a pop-up, then send it to WhatsApp once the link is ready.
      const tab = window.open('', '_blank');
      if (tab) tab.opener = null;
      setBusy(true);
      let text = message;
      try { text = withLink(message, share.kind, (await share.make(fresh)).token); } catch { /* no link: still send the message */ }
      setBusy(false);
      if (tab) tab.location.href = waUrl(phone, text); else window.location.href = waUrl(phone, text);
    }}>{busy ? 'Opening WhatsApp…' : 'Send on WhatsApp'}</button>
  );
}

/** Under the buttons: is there a link, was it opened, copy it, switch it off. */
export function CustomerLinkLine({ share }: { share: Customer }) {
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState('');
  const [problem, setProblem] = useState('');
  const name = NAMES[share.kind];
  if (share.link === undefined) return null;
  if (!share.link) {
    return <p className="hint link-line no-print">The WhatsApp message includes a private link to this {name}.{share.kind === 'PRICES' ? ' It always shows your current prices.' : ''} Only people you send it to can open it.</p>;
  }
  const l = share.link;
  return (
    <div className="link-line no-print">
      <span>{share.kind === 'STATEMENT' ? 'Latest statement link' : 'Customer link'}: {l.opens === 0 ? 'not opened yet' : `opened ${l.opens === 1 ? 'once' : `${l.opens} times`}, last on ${longDate(l.lastOpenedAt!)} at ${clock(l.lastOpenedAt!)}`}.</span>
      <button type="button" className="text-button" onClick={async () => {
        try { await navigator.clipboard.writeText(linkUrl(l.token)); setCopied('Copied'); } catch { setCopied('Could not copy. Use Send on WhatsApp instead.'); }
        void share.load();
      }}>Copy link</button>
      <button type="button" className="text-button red" onClick={() => { setAsking(true); setProblem(''); }}>Switch off</button>
      {copied && <span className="muted" role="status">{copied}</span>}
      {asking && (
        <Dialog title="Switch off this link?" onClose={() => setAsking(false)}>
          <p>{share.kind === 'STATEMENT' ? 'Every statement link sent for this customer stops working.' : 'Anyone who has it, including the customer, will see that the link no longer works.'} You can send a new link any time.</p>
          {problem && <p className="alert">{problem}</p>}
          <button type="button" className="button danger" onClick={async () => {
            try { await share.stop(); setAsking(false); setCopied(''); } catch (e) { setProblem(asApiError(e).message); }
          }}>Yes, switch it off</button>
          <button type="button" className="button second" onClick={() => setAsking(false)}>Keep it</button>
        </Dialog>
      )}
    </div>
  );
}
