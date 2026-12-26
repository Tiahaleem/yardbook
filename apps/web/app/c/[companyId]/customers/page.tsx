'use client';
import Link from 'next/link';
import { ExportButton } from '@/components/export';
import { useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Loading } from '@/components/ui';
import { money, useTyped, type CustomerRow } from '@/lib/catalogue';
import { useLoad } from '@/lib/client';
import { HowTo } from '@/components/help';

export default function CustomersPage() {
  const { company } = useCompany();
  const [search, setSearch] = useState('');
  // Opened from the search at the top ("See all"): start with that search.
  useEffect(() => { const asked = new URLSearchParams(location.search).get('q'); if (asked) setSearch(asked); }, []);
  const q = useTyped(search);
  const { data, error, reload } = useLoad<{ items: CustomerRow[]; more: boolean }>(
    `/companies/${company.id}/customers?q=${encodeURIComponent(q)}`, { keep: true });
  const base = `/c/${company.id}/customers`;

  return (
    <>
      <div className="page-top">
        <div><h1>Customers</h1><p className="lead">Saved once, then picked from a list when you take an order.</p>
          <HowTo topic="add-customer" /></div>
        <div className="quick">
          <ExportButton what="customers" />
          <Link className="button" href={`${base}/new`}>+ New customer</Link>
        </div>
      </div>
      <input className="search" type="search" aria-label="Search customers" placeholder="Search by name or phone number"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      {!data ? <Loading error={error} retry={reload} /> : (
        <section className="card" aria-live="polite">
          {error && <p className="alert">{error.message}</p>}
          {data.items.length === 0 ? (
            <div className="empty">
              {q ? <p>Nothing matches “{q}”.</p> : <p>No customers yet. Save the people and companies you sell to.</p>}
              {!q && <Link className="button" href={`${base}/new`}>+ Add your first customer</Link>}
            </div>
          ) : (
            <ul className="list rows customers">
              <li className="head" aria-hidden="true"><span>Customer</span><span>Contact</span><span>Delivers to</span><span>Credit limit</span></li>
              {data.items.map((c) => (
                <li key={c.id}>
                  <Link href={`${base}/${c.id}`}><b>{c.name}</b></Link>
                  <span>{c.contactName && <>{c.contactName}<br /></>}<a className="phone" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{c.phone}</a></span>
                  <small>{c.mainAddress}</small>
                  <span>{c.creditLimitKobo === '0' ? <span className="tag grey">Pays first</span>
                    : <><small className="label">Credit limit </small>{money(c.creditLimitKobo)}</>}</span>
                </li>
              ))}
            </ul>
          )}
          {data.more && <p className="hint">Showing the first 200. Search to find others.</p>}
        </section>
      )}
      <p className="hint">Open a customer to see or add delivery places. Only the owner can change a credit limit. What each customer owes will show here once orders are added.</p>
    </>
  );
}
