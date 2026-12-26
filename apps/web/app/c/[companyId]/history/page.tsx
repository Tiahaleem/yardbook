'use client';
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Loading } from '@/components/ui';
import { api, asApiError, roleName, useLoad, when, type Role } from '@/lib/client';
import { HowTo } from '@/components/help';

interface Entry { id: string; who: string; action: string; details: string; when: string }
interface Page { items: Entry[]; more: boolean }
const names: Record<string, string> = {
  COMPANY_CREATED: 'Company created', COMPANY_EDITED: 'Company details changed', STAFF_INVITED: 'Staff link made',
  INVITE_RENEWED: 'New staff link made', INVITE_CANCELLED: 'Staff link cancelled', STAFF_JOINED: 'Joined the company',
  ROLE_CHANGED: 'Staff role changed', STAFF_REMOVED: 'Staff removed',
  PRODUCT_ADDED: 'Product added', PRODUCT_EDITED: 'Product changed', PRICE_CHANGED: 'Price changed',
  PRODUCT_ARCHIVED: 'Product no longer sold', PRODUCT_RESTORED: 'Product sold again',
  STOCK_ADDED: 'Stock came in', STOCK_CORRECTED: 'Stock corrected',
  CUSTOMER_ADDED: 'Customer added', CUSTOMER_EDITED: 'Customer changed', CREDIT_LIMIT_CHANGED: 'Credit limit changed',
  SITE_ADDED: 'Delivery place added', SITE_EDITED: 'Delivery place changed', SITE_REMOVED: 'Delivery place removed',
  ORDER_CREATED: 'Order taken', ORDER_EDITED: 'Order changed', ORDER_APPROVED: 'Order approved', ORDER_CANCELLED: 'Order cancelled',
  SETTINGS_CHANGED: 'Settings changed', PAYMENT_RECORDED: 'Payment recorded', PAYMENT_REVERSED: 'Payment reversed',
  DELIVERY_LOADED: 'Goods loaded for delivery', DELIVERY_CONFIRMED: 'Delivery confirmed', DELIVERY_CANCELLED: 'Delivery cancelled',
  DELIVERY_COLLECTED: 'Goods collected by customer', LINK_MADE: 'Customer link made', LINK_STOPPED: 'Customer link switched off', GOAL_SET: 'Goal set', GOAL_REMOVED: 'Goal removed', GOAL_SETTINGS: 'Goal settings changed', REMINDER_SENT: 'Payment reminder',
};
// Anything new that has no label yet still reads well: PRODUCT_ADDED becomes "Product added".
const label = (action: string) => names[action] ?? action.charAt(0) + action.slice(1).toLowerCase().replace(/_/g, ' ');

export default function HistoryPage() {
  const { company, me } = useCompany();
  const { data, error, reload } = useLoad<Page>(`/companies/${company.id}/history`);
  const [older, setOlder] = useState<Page>();
  const [problem, setProblem] = useState('');

  if (me.role === 'SALES') return <p className="note">Only the owner or a manager can see history.</p>;
  if (!data) return <Loading error={error} retry={reload} />;
  const items = [...data.items, ...(older?.items ?? [])];
  const more = older ? older.more : data.more;

  return (
    <>
      <div><h1>History</h1><p className="lead">Everything that happened. Nothing here can be deleted.</p>
          <HowTo topic="history" /></div>
      <section className="card">
        <ul className="list past">
          {items.map((e) => (
            <li key={e.id}><small>{when(e.when)}</small><b>{label(e.action)}</b><span>{e.details in roleName ? roleName[e.details as Role] : e.details}</span><small>{e.who}</small></li>
          ))}
        </ul>
      </section>
      <Alert>{problem}</Alert>
      {more && <button className="button second" onClick={async () => {
        setProblem('');
        try {
          const next = await api<Page>(`/companies/${company.id}/history?before=${items.at(-1)!.id}`);
          setOlder({ items: [...(older?.items ?? []), ...next.items], more: next.more });
        } catch (e) { setProblem(asApiError(e).message); }
      }}>Show older</button>}
    </>
  );
}
