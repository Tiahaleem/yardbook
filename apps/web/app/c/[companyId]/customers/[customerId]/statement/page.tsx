'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { CustomerLinkLine, SendOnWhatsApp, useCustomerLink } from '@/components/customer-link';
import { StatementDoc, statementPeriod, type StatementData } from '@/components/documents';
import { HowTo } from '@/components/help';
import { APP_NAME } from '@/lib/brand';
import { money } from '@/lib/catalogue';
import { useLoad } from '@/lib/client';
import { downloadExcel, nairaCell, type Cell } from '@/lib/excel';
import { receiptNo } from '@/lib/orders';

const lagosToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
const monthsBack = (day: string, months: number) => { const d = new Date(`${day.slice(0, 8)}01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - months); return d.toISOString().slice(0, 10); };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default function StatementPage() {
  const { company } = useCompany();
  const { customerId } = useParams<{ customerId: string }>();
  const today = lagosToday();
  const presets: [string, string | null][] = [['This month', `${today.slice(0, 8)}01`], ['Last 3 months', monthsBack(today, 2)],
    ['This year', `${today.slice(0, 4)}-01-01`], ['Everything', null]];
  const [from, setFrom] = useState<string | null>(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [own, setOwn] = useState(false);
  const query = `${from ? `from=${from}&` : ''}to=${to}`;
  const { data, error } = useLoad<StatementData & { prefix: string }>(`/companies/${company.id}/customers/${customerId}/statement?${query}`, { keep: true });
  const share = useCustomerLink(company.id, 'STATEMENT', customerId);
  const base = `/c/${company.id}`;
  if (error && !data) return <p className="alert" role="alert">{error.message}</p>;
  if (!data) return <p className="muted" role="status">Loading…</p>;
  const no = (n: number) => `${data.prefix}-${n}`;
  const owes = BigInt(data.closingKobo);
  const name = data.customer.contactName || data.customer.name;
  const message = `Hello ${name}, here is your statement from ${company.name} (${statementPeriod(data.from, data.to)}). `
    + (owes > 0n ? `The balance owing is ${money(data.closingKobo)}.` : owes < 0n ? `You are ${money((-owes).toString())} in credit.` : 'Your account is fully paid. Thank you!');
  const excel = () => {
    const rows: Cell[][] = [['Date', 'Details', 'Order or receipt', 'Charged (₦)', 'Paid (₦)', 'Balance (₦)'],
      [data.from ?? '', 'Balance brought forward', '', '', '', nairaCell(data.openingKobo)],
      ...data.lines.map((l) => [l.day, l.kind === 'ORDER' ? `Order · ${l.detail}` : `Payment · ${l.detail}`, l.kind === 'ORDER' ? no(l.number) : receiptNo(l.number),
        l.debitKobo !== '0' ? nairaCell(l.debitKobo) : '', l.creditKobo !== '0' ? nairaCell(l.creditKobo) : '', nairaCell(l.balanceKobo)]),
      [data.to, 'Balance at the end', '', nairaCell(data.ordersKobo), nairaCell(data.paidKobo), nairaCell(data.closingKobo)]];
    downloadExcel(`${APP_NAME}-statement-${data.customer.name}-${data.from ?? 'start'}-to-${data.to}`.replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-'), 'Statement', rows, [rows.length - 1]);
  };
  return (
    <>
      <div className="page-top no-print">
        <div><Link href={`${base}/customers/${customerId}`}>← {data.customer.name}</Link><h1>Statement</h1>
          <p className="lead">Every order and payment for {data.customer.name}, with the running balance.</p><HowTo topic="statement" /></div>
        <div className="quick">
          <button type="button" className="button second" onClick={() => window.print()}>Print or save as PDF</button>
          <button type="button" className="button second" onClick={excel}>Download for Excel</button>
          <SendOnWhatsApp share={share} phone={data.customer.phone} message={message} fresh={{ from, to: to === today ? null : to }} />
        </div>
      </div>
      <div className="tabs no-print" role="group" aria-label="Dates">
        {presets.map(([label, start]) => (
          <button key={label} type="button" aria-pressed={!own && from === start && to === today} onClick={() => { setOwn(false); setFrom(start); setTo(today); }}>{label}</button>
        ))}
        <button type="button" aria-pressed={own} onClick={() => setOwn(true)}>Choose dates</button>
      </div>
      {own && (
        <div className="own-dates no-print">
          <label>From <input type="date" value={from ?? ''} max={to} onChange={(e) => DAY.test(e.target.value) && setFrom(e.target.value)} /></label>
          <label>To <input type="date" value={to} min={from ?? undefined} max={today} onChange={(e) => DAY.test(e.target.value) && setTo(e.target.value)} /></label>
        </div>
      )}
      <CustomerLinkLine share={share} />
      <p className="hint no-print">A statement sent on WhatsApp covers the dates chosen here{to === today ? ', and keeps up to date until today' : ''}.</p>
      <StatementDoc data={data} no={no} />
    </>
  );
}
