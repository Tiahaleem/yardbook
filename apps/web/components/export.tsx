'use client';
// "Download for Excel" on the Orders, Payments, Customers and Products lists. Owner and managers only.
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { api, asApiError } from '@/lib/client';
import { APP_NAME } from '@/lib/brand';
import { downloadExcel, nairaCell, type Cell } from '@/lib/excel';
import { methodName, receiptNo, type Method } from '@/lib/orders';

type What = 'orders' | 'payments' | 'customers' | 'products';
const STATUS: Record<string, string> = { CONFIRMED: 'Confirmed', NEEDS_APPROVAL: 'Waiting for approval', CANCELLED: 'Cancelled' };
const lagosToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const shift = (day: string, days: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

function periods(): { label: string; from?: string; to?: string; file: string }[] {
  const today = lagosToday(), monthStart = `${today.slice(0, 8)}01`, lastEnd = shift(monthStart, -1);
  return [
    { label: 'This month', from: monthStart, to: today, file: today.slice(0, 7) },
    { label: 'Last month', from: `${lastEnd.slice(0, 8)}01`, to: lastEnd, file: lastEnd.slice(0, 7) },
    { label: 'This year', from: `${today.slice(0, 4)}-01-01`, to: today, file: today.slice(0, 4) },
    { label: 'Everything', file: 'all' },
  ];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sheet(what: What, prefix: string, rows: any[]): { rows: Cell[][]; bold: number[] } {
  const no = (n: number) => `${prefix}-${n}`;
  const sum = (key: string, list = rows) => list.reduce((s, r) => s + BigInt(r[key]), 0n);
  if (what === 'orders') {
    const live = rows.filter((r) => r.status !== 'CANCELLED');
    const out: Cell[][] = [['Order', 'Date', 'Customer', 'Phone', 'Status', 'Products', 'Total (₦)', 'Paid (₦)', 'Owed (₦)', 'Due date', 'Taken by', 'Deliver to'],
      ...rows.map((r) => [no(r.number), r.day, r.customer, r.phone, STATUS[r.status] ?? r.status, r.products, nairaCell(r.totalKobo), nairaCell(r.paidKobo),
        r.status === 'CANCELLED' ? '' : nairaCell(r.owedKobo), r.dueOn, r.takenBy, r.deliverTo])];
    out.push(['Total, not counting cancelled', '', '', '', '', '', nairaCell(sum('totalKobo', live)), nairaCell(sum('paidKobo', live)), nairaCell(sum('owedKobo', live))]);
    return { rows: out, bold: [out.length - 1] };
  }
  if (what === 'payments') {
    const kept = rows.filter((r) => !r.reversed);
    const out: Cell[][] = [['Receipt', 'Date paid', 'Customer', 'Amount (₦)', 'Paid by', 'Reference', 'Orders', 'Recorded by', 'Reversed'],
      ...rows.map((r) => [receiptNo(r.number), r.paidOn, r.customer, nairaCell(r.amountKobo), methodName[r.method as Method], r.reference,
        (r.orders ?? '').split(' ').filter(Boolean).map((n: string) => no(Number(n))).join(', '), r.recordedBy, r.reversed ? 'Yes' : ''])];
    out.push(['Total, not counting reversed', '', '', nairaCell(sum('amountKobo', kept))]);
    return { rows: out, bold: [out.length - 1] };
  }
  if (what === 'customers') {
    return { rows: [['Customer', 'Contact', 'Phone', 'Email', 'Credit limit (₦)', 'Owes now (₦)', 'Late (₦)', 'Orders', 'Last order'],
      ...rows.map((r) => [r.name, r.contactName, r.phone, r.email, r.creditLimitKobo === '0' ? 'Pays first' : nairaCell(r.creditLimitKobo),
        nairaCell(r.owedKobo), nairaCell(r.lateKobo), r.orders, r.lastOrder])], bold: [] };
  }
  return { rows: [['Product', 'Size or type', 'Unit', 'Price (₦)', 'In store', 'Remind at', 'Tracks stock', 'Still sold'],
    ...rows.map((r) => [r.name, r.spec, r.unit, nairaCell(r.priceKobo), r.trackStock ? r.inStore : '', r.alertAt, r.trackStock ? 'Yes' : 'No', r.active ? 'Yes' : 'No'])], bold: [] };
}

const NAMES: Record<What, string> = { orders: 'Orders', payments: 'Payments', customers: 'Customers', products: 'Products' };

export function ExportButton({ what }: { what: What }) {
  const { company, me } = useCompany();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (me.role === 'SALES') return null;
  const dated = what === 'orders' || what === 'payments';
  const go = async (p?: { from?: string; to?: string; file: string }) => {
    setBusy(true); setProblem(''); setOpen(false);
    try {
      const q = p?.from ? `?from=${p.from}&to=${p.to}` : '';
      const data = await api<{ prefix: string; rows: unknown[] }>(`/companies/${company.id}/export/${what}${q}`);
      const { rows, bold } = sheet(what, data.prefix, data.rows);
      downloadExcel(`${APP_NAME}-${company.name}-${what}${p ? `-${p.file}` : ''}`.replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-'), NAMES[what], rows, bold);
    } catch (e) { setProblem(asApiError(e).message); }
    setBusy(false);
  };
  return (
    <div className="export">
      {dated ? (
        <details className="export-menu" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="button second" aria-disabled={busy}>{busy ? 'Preparing…' : 'Download for Excel'}</summary>
          <div role="menu" aria-label="Which dates">
            {periods().map((p) => <button key={p.label} type="button" role="menuitem" onClick={() => void go(p)}>{p.label}</button>)}
          </div>
        </details>
      ) : (
        <button type="button" className="button second" disabled={busy} onClick={() => void go()}>{busy ? 'Preparing…' : 'Download for Excel'}</button>
      )}
      {problem && <p className="alert" role="alert">{problem}</p>}
    </div>
  );
}
