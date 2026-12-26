'use client';
// Debt reminders on WhatsApp: a ready message for everything a customer owes, checked and edited before it goes.
import { useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { whatsappNumber } from '@/components/customer-link';
import { Dialog } from '@/components/ui';
import { money } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { clock, shortDate } from '@/lib/orders';

type Tone = 'FRIENDLY' | 'PAST_DUE';
interface Reminder {
  customer: { id: string; name: string; contactName: string; phone: string };
  company: { name: string; bankName: string; accountName: string; accountNumber: string };
  prefix: string;
  orders: { id: string; number: number; owedKobo: string; dueOn: string; daysLate: number }[];
  owedKobo: string; late: boolean; last: { at: string; by: string } | null;
}

/** "Reminded 26 Dec by Bayo" or "Reminded today at 9:40 am by Bayo". */
export function remindedText(at: string, by?: string) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' });
  const when = day.format(new Date(at)) === day.format(new Date()) ? `today at ${clock(at)}` : shortDate(at);
  return `Reminder opened ${when}${by ? ` by ${by}` : ''}`;
}

const greeting = () => {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
};

/** The message, before any links. Plain words, polite in both tones. */
export function reminderText(r: Reminder, tone: Tone) {
  const no = (n: number) => `${r.prefix}-${n}`;
  const name = r.customer.contactName || r.customer.name;
  const lines = r.orders.map((o) => `• ${no(o.number)}: ${money(o.owedKobo)}, due ${shortDate(o.dueOn)}${o.daysLate > 0 ? ` (${o.daysLate} ${o.daysLate === 1 ? 'day' : 'days'} ago)` : ''}`);
  const count = r.orders.length === 1 ? '' : ` on ${r.orders.length} orders`;
  const bank = r.company.accountNumber
    ? `You can pay into ${r.company.accountNumber} (${[r.company.bankName, r.company.accountName].filter(Boolean).join(', ')}), using the order number as the reference.`
    : 'Please use the order number as the reference when you pay.';
  if (tone === 'PAST_DUE') {
    // Only what is really late is called past due; the rest is mentioned as the total.
    const lateKobo = r.orders.filter((o) => o.daysLate > 0).reduce((sum, o) => sum + BigInt(o.owedKobo), 0n);
    const all = lateKobo === BigInt(r.owedKobo) || lateKobo === 0n;
    const opening = all ? `This is a reminder from ${r.company.name} that ${money(r.owedKobo)} is now past due${count}.`
      : `This is a reminder from ${r.company.name} that ${money(lateKobo.toString())} is now past due, out of ${money(r.owedKobo)} owing in total.`;
    return [`${greeting()} ${name},`, opening, lines.join('\n'),
      `Kindly arrange payment as soon as you can. ${bank}`, 'If you have already paid, please ignore this message.', 'Thank you.'].join('\n\n');
  }
  return [`${greeting()} ${name},`, `A friendly reminder from ${r.company.name}: ${money(r.owedKobo)} is still owing${count}.`, lines.join('\n'), bank, 'Thank you!'].join('\n\n');
}

function ReminderDialog({ customerId, onClose, onSent }: { customerId: string; onClose: () => void; onSent?: () => void }) {
  const { company } = useCompany();
  const { data, error } = useLoad<Reminder>(`/companies/${company.id}/customers/${customerId}/reminder`);
  const [tone, setTone] = useState<Tone>('FRIENDLY');
  const [text, setText] = useState('');
  const [links, setLinks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!data) return;
    const start: Tone = data.late ? 'PAST_DUE' : 'FRIENDLY';
    setTone(start); setText(reminderText(data, start));
  }, [data]);

  const send = async () => {
    if (!data) return;
    // Open the tab straight away, or phones block it as a pop-up; it goes to WhatsApp once the links are ready.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setBusy(true); setProblem('');
    try {
      const made = await api<{ links: { number: number; token: string }[] }>(`/companies/${company.id}/customers/${customerId}/reminders`, 'POST', { tone, links });
      const tail = made.links.length
        ? `\n\n${made.links.length === 1 ? 'Invoice' : 'Invoices'}:\n${made.links.map((l) => `${data.prefix}-${l.number}: ${window.location.origin}/doc#${l.token}`).join('\n')}` : '';
      const url = `https://wa.me/${whatsappNumber(data.customer.phone)}?text=${encodeURIComponent(text.trim() + tail)}`;
      if (tab) tab.location.href = url; else window.location.href = url;
      onSent?.(); onClose();
    } catch (e) { tab?.close(); setProblem(asApiError(e).message); setBusy(false); }
  };

  return (
    <Dialog title={data ? `Remind ${data.customer.name}` : 'Payment reminder'} onClose={onClose} className="reminder-dialog">
      {error ? <p className="alert" role="alert">{error.message}</p> : !data ? <p className="muted" role="status">Loading…</p> : data.orders.length === 0 ? (
        <><p>{data.customer.name} does not owe anything right now.</p><button type="button" className="button second" onClick={onClose}>Close</button></>
      ) : (
        <>
          <p className="lead"><b>{money(data.owedKobo)}</b> owing{data.orders.length > 1 ? ` on ${data.orders.length} orders` : ''}{data.late ? ', some of it past due' : ''}.
            {data.last && <><br /><span className="muted small">{remindedText(data.last.at, data.last.by)}.</span></>}</p>
          <div className="tone-switch" role="radiogroup" aria-label="Tone">
            {([['FRIENDLY', 'Friendly'], ['PAST_DUE', 'Past due']] as const).map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={tone === value} onClick={() => { setTone(value); setText(reminderText(data, value)); }}>{label}</button>
            ))}
          </div>
          <label className="field">
            <span>Message</span>
            <textarea rows={11} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <small className="hint">Change anything you like. Switching the tone writes the message again.</small>
          <label className="tick">
            <input type="checkbox" checked={links} onChange={(e) => setLinks(e.target.checked)} />
            <span><b>Add a link to {data.orders.length === 1 ? 'the invoice' : 'each invoice'}</b><small>A private link at the end of the message, so they can see the full invoice.</small></span>
          </label>
          {!data.customer.phone && <p className="warn-box">No phone number is saved for {data.customer.name}, so WhatsApp will ask who to send it to.</p>}
          {problem && <p className="alert" role="alert">{problem}</p>}
          <button type="button" className="button" disabled={busy || !text.trim()} onClick={() => void send()}>{busy ? 'Opening WhatsApp…' : 'Open WhatsApp'}</button>
          <button type="button" className="button second" onClick={onClose}>Cancel</button>
        </>
      )}
    </Dialog>
  );
}

/** The button, and the preview it opens. */
export function RemindButton({ customerId, label = 'Remind on WhatsApp', ariaLabel, className = 'button second', onSent }:
  { customerId: string; label?: string; ariaLabel?: string; className?: string; onSent?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} aria-label={ariaLabel} onClick={() => setOpen(true)}>{label}</button>
      {open && <ReminderDialog customerId={customerId} onClose={() => setOpen(false)} onSent={onSent} />}
    </>
  );
}
