'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Dialog, Loading } from '@/components/ui';
import { amount, money, plural, productName, type Product, type StockMove } from '@/lib/catalogue';
import { api, asApiError, useLoad, when } from '@/lib/client';

const KIND = { OPENING: 'Starting stock', ADDED: 'Came in', CORRECTED: 'Corrected', LOADED: 'Left on a delivery', RETURNED: 'Sent back by customer', UNLOADED: 'Delivery cancelled' };

export default function ProductPage() {
  const { company, me, refresh } = useCompany();
  const { productId } = useParams<{ productId: string }>();
  const { data, error, reload } = useLoad<{ product: Product; moves: StockMove[] }>(`/companies/${company.id}/products/${productId}`);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `/c/${company.id}/products`;

  if (!data) return <><Link href={base}>← Back to products</Link><Loading error={error} retry={reload} /></>;
  const p = data.product;
  const leader = me.role !== 'SALES';

  async function archive() {
    setBusy(true);
    setProblem('');
    try {
      await api(`/companies/${company.id}/products/${p.id}/archive`, 'POST', { version: p.version, archived: p.active });
      setAsking(false);
      void refresh();
    } catch (e) {
      setProblem(asApiError(e).message);
    }
    await reload();
    setBusy(false);
  }

  return (
    <>
      <Link href={base}>← Back to products</Link>
      <div className="page-top">
        <div><h1>{productName(p)}</h1><p className="lead">{money(p.priceKobo)} per {p.unit}{p.decimals === 3 ? ' · part amounts allowed' : ''}</p></div>
        {leader && <Link className="button second" href={`${base}/${p.id}/edit`}>Change details</Link>}
      </div>
      {!p.active && <p className="note">This product is no longer sold, so it will not show when taking orders.</p>}

      {p.trackStock ? (
        <section className="card">
          <div className="figures">
            <div><small>In store</small><b>{amount(p.inStore)}</b><small>{plural(p.unit, p.inStore)}</small></div>
            <div><small>Reminder at</small><b>{p.alertAt ? amount(p.alertAt) : '–'}</b><small>{p.low ? <span className="tag">Running low</span> : p.alertAt ? 'Enough for now' : 'No reminder set'}</small></div>
          </div>
          {leader && p.active && (
            <div className="quick">
              <Link className="button" href={`${base}/stock?kind=add&product=${p.id}`}>Add new stock</Link>
              <Link className="button second" href={`${base}/stock?kind=correct&product=${p.id}`}>Correct stock</Link>
            </div>
          )}
        </section>
      ) : <p className="note">Made to order, so stock is not counted.</p>}

      {data.moves.length > 0 && (
        <section className="card">
          <h2>Stock history</h2>
          <ul className="list rows moves">
            {data.moves.map((m) => (
              <li key={m.id}>
                <span><b>{KIND[m.kind]}</b><small>{when(m.date, false)} · {m.who}</small></span>
                <span className={m.change.startsWith('-') ? 'down' : 'up'}>{m.change.startsWith('-') ? '' : '+'}{amount(m.change)}</span>
                <span><small>Now </small>{amount(m.after)}</span>
                {(m.reason || m.note) && <small className="why">{[m.reason, m.note].filter(Boolean).join(' · ')}</small>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {leader && (
        <button className={p.active ? 'text-button red' : 'text-button'} onClick={() => { setProblem(''); setAsking(true); }}>
          {p.active ? 'Stop selling this product' : 'Sell this product again'}
        </button>
      )}
      {asking && (
        <Dialog title={p.active ? `Stop selling ${productName(p)}?` : `Sell ${productName(p)} again?`} onClose={() => setAsking(false)}>
          <p>{p.active ? 'It will be hidden when taking orders. Its history stays, and you can bring it back any time.'
            : 'It will show again when taking orders.'}</p>
          <Alert>{problem}</Alert>
          <button className={p.active ? 'button danger' : 'button'} disabled={busy} onClick={() => void archive()}>
            {p.active ? 'Stop selling' : 'Sell again'}</button>
          <button className="button second" onClick={() => setAsking(false)}>Back</button>
        </Dialog>
      )}
    </>
  );
}
