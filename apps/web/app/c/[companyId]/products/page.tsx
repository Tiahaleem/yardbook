'use client';
import Link from 'next/link';
import { ExportButton } from '@/components/export';
import { useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Loading } from '@/components/ui';
import { amount, money, productName, useTyped, type Product } from '@/lib/catalogue';
import { useLoad } from '@/lib/client';
import { HowTo } from '@/components/help';

const VIEWS = [['all', 'All products'], ['low', 'Running low'], ['made', 'Made to order'], ['archived', 'No longer sold']] as const;

export default function ProductsPage() {
  const { company, me } = useCompany();
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('all');
  const [search, setSearch] = useState('');
  // Opened from the search at the top ("See all"): start with that search.
  useEffect(() => { const asked = new URLSearchParams(location.search).get('q'); if (asked) setSearch(asked); }, []);
  const q = useTyped(search);
  const { data, error, reload } = useLoad<{ items: Product[]; more: boolean }>(
    `/companies/${company.id}/products?show=${view}&q=${encodeURIComponent(q)}`, { keep: true });
  const base = `/c/${company.id}/products`;
  const leader = me.role !== 'SALES';

  return (
    <>
      <div className="page-top">
        <div><h1>Products</h1><p className="lead">What you sell, your prices and what is in store.</p>
          <HowTo topic="add-stock" /></div>
        <div className="quick">
          <ExportButton what="products" />
          <Link className="button second" href={`${base}/prices`}>Price list</Link>
          {leader && <Link className="button" href={`${base}/new`}>+ New product</Link>}
        </div>
      </div>
      {leader && (
        <div className="quick">
          <Link className="button second" href={`${base}/stock?kind=add`}>Add new stock</Link>
          <Link className="button second" href={`${base}/stock?kind=correct`}>Correct stock</Link>
        </div>
      )}
      <input className="search" type="search" aria-label="Search products" placeholder="Search by name or size"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="tabs" role="group" aria-label="Show">
        {VIEWS.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{name}</button>
        ))}
      </div>

      {!data ? <Loading error={error} retry={reload} /> : (
        <section className="card" aria-live="polite">
          {error && <p className="alert">{error.message}</p>}
          {data.items.length === 0 ? (
            <div className="empty">
              {q ? <p>Nothing matches “{q}”.</p>
                : view === 'all' ? <p>No products yet.{leader ? ' Add the things you sell, with their prices.' : ' A manager or the owner adds them.'}</p>
                : <p>Nothing here.</p>}
              {leader && view === 'all' && !q && <Link className="button" href={`${base}/new`}>+ Add your first product</Link>}
            </div>
          ) : (
            <ul className="list rows products">
              <li className="head" aria-hidden="true"><span>Product</span><span>Price</span><span>In store</span><span>Stock</span></li>
              {data.items.map((p) => (
                <li key={p.id}>
                  <Link href={`${base}/${p.id}`}><b>{productName(p)}</b></Link>
                  <span><small className="label">Price </small>{money(p.priceKobo)} <small>per {p.unit}</small></span>
                  <span>{p.trackStock ? <><small className="label">In store </small>{amount(p.inStore)}</> : <small>Not counted</small>}</span>
                  <span>{!p.active ? <span className="tag grey">No longer sold</span>
                    : !p.trackStock ? <span className="tag grey">Made to order</span>
                    : p.low ? <span className="tag">Running low</span>
                    : <span className="tag ok">Enough</span>}</span>
                </li>
              ))}
            </ul>
          )}
          {data.more && <p className="hint">Showing the first 200. Search to find others.</p>}
        </section>
      )}
      <p className="hint">“Running low” uses the reminder number you set for each product. A new price only affects new orders.</p>
    </>
  );
}
