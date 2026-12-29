'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { money, productName } from '@/lib/catalogue';
import { api } from '@/lib/client';
import { deliveryNo, orderNo, receiptNo, shortDate } from '@/lib/orders';

const statusName: Record<string, string> = { NEEDS_APPROVAL: 'Waiting for approval', CONFIRMED: 'Confirmed', CANCELLED: 'Cancelled' };

type Group<T> = { items: T[]; more: boolean };
interface Results {
  q: string;
  orders: Group<{ id: string; number: number; status: string; customer: string; totalKobo: string; createdAt: string }>;
  customers: Group<{ id: string; name: string; contactName: string; phone: string }>;
  products: Group<{ id: string; name: string; spec: string; unit: string; priceKobo: string }>;
  payments: Group<{ id: string; number: number; amountKobo: string; paidOn: string; customer: string; reversed: boolean }>;
  deliveries: Group<{ id: string; number: number; status: string; orderNumber: number; customer: string; driver: string; vehicle: string }>;
}
interface Row { key: string; href: string; title: string; detail: string }

const SearchIcon = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
  </svg>
);

/** Turns the backend's answer into labelled groups of links, in the order people look for things. */
function groupsFor(r: Results, base: string) {
  const q = encodeURIComponent(r.q);
  return [
    { name: 'Orders', all: `${base}/orders?q=${q}`, more: r.orders.more, rows: r.orders.items.map((o): Row => ({
      key: `o${o.id}`, href: `${base}/orders/${o.id}`, title: `${orderNo(o.number)} · ${o.customer}`,
      detail: `${money(o.totalKobo)} · ${statusName[o.status] ?? o.status} · ${shortDate(o.createdAt)}` })) },
    { name: 'Customers', all: `${base}/customers?q=${q}`, more: r.customers.more, rows: r.customers.items.map((c): Row => ({
      key: `c${c.id}`, href: `${base}/customers/${c.id}`, title: c.name, detail: [c.contactName, c.phone].filter(Boolean).join(' · ') })) },
    { name: 'Products', all: `${base}/products?q=${q}`, more: r.products.more, rows: r.products.items.map((p): Row => ({
      key: `p${p.id}`, href: `${base}/products/${p.id}`, title: productName(p), detail: `${money(p.priceKobo)} per ${p.unit}` })) },
    { name: 'Payments', all: `${base}/payments?q=${q}`, more: r.payments.more, rows: r.payments.items.map((p): Row => ({
      key: `r${p.id}`, href: `${base}/payments/${p.id}`, title: `${receiptNo(p.number)} · ${p.customer}`,
      detail: `${money(p.amountKobo)}${p.reversed ? ' · reversed' : ''}` })) },
    { name: 'Deliveries', all: null, more: false, rows: r.deliveries.items.map((d): Row => ({
      key: `d${d.id}`, href: `${base}/deliveries/${d.id}`, title: `${deliveryNo(d.number)} · ${d.customer}`,
      detail: [orderNo(d.orderNumber), d.driver, d.vehicle].filter(Boolean).join(' · ') })) },
  ].filter((g) => g.rows.length);
}

/**
 * The search at the top. On a laptop it is a box in the top bar (press "/" to jump into it);
 * on a phone, `phone` makes it a button that opens a full-screen search.
 */
export function Search({ companyId, phone = false }: { companyId: string; phone?: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const path = usePathname();
  const listId = useId();
  const base = `/c/${companyId}`;

  // Ask as the person types, after a short pause; only the newest answer counts.
  useEffect(() => {
    const q = text.trim();
    if (q.length < 2 && !/^\d$/.test(q)) { setResults(null); setBusy(false); return; }
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const r = await api<Results>(`/companies/${companyId}/search?q=${encodeURIComponent(q)}`);
        if (r.q === text.trim().replace(/\s+/g, ' ').slice(0, 80)) { setResults(r); setFailed(false); setActive(-1); }
      } catch { setFailed(true); } finally { setBusy(false); }
    }, 250);
    return () => clearTimeout(timer);
  }, [text, companyId]);

  const groups = useMemo(() => (results ? groupsFor(results, base) : []), [results, base]);
  const rows = groups.flatMap((g) => g.rows);

  useEffect(() => { setOpen(false); setText(''); }, [path]);
  // "/" jumps into the search box from anywhere, unless someone is typing.
  useEffect(() => {
    if (phone) return;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || t.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      input.current?.focus();
      setOpen(true);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [phone]);
  useEffect(() => {
    if (!open || phone) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open, phone]);
  useEffect(() => { if (open && phone) input.current?.focus(); }, [open, phone]);

  const q = text.trim();
  const showList = open && (q.length >= 2 || /^\d$/.test(q));
  const field = (
    <input ref={input} type="search" role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
      aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} aria-label="Search orders, customers, products, payments and deliveries"
      placeholder={phone ? 'Search everything' : 'Search  ( / )'} value={text} enterKeyHint="search"
      onFocus={() => setOpen(true)}
      onChange={(e) => { setText(e.target.value); setOpen(true); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, rows.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)); }
        else if (e.key === 'Enter' && rows[active >= 0 ? active : 0]) { e.preventDefault(); router.push(rows[active >= 0 ? active : 0]!.href); }
        else if (e.key === 'Escape') { setOpen(false); if (phone) setText(''); else input.current?.blur(); }
      }} />
  );
  let n = -1;
  const list = showList && (
    <div className="search-results" id={listId} role="listbox" aria-label="Search results">
      {busy && !results && <p className="hint search-empty">Searching…</p>}
      {failed && <p className="hint search-empty">Could not search just now. Check the connection and try again.</p>}
      {results && !groups.length && !busy && <p className="hint search-empty">Nothing found for “{results.q}”. Try part of a name, a phone number, or an order number like 1042.</p>}
      {groups.map((g) => (
        <div key={g.name} className="search-group" role="group" aria-label={g.name}>
          <div className="search-head"><span>{g.name}</span>{g.more && g.all && <Link href={g.all}>See all</Link>}</div>
          {g.rows.map((r) => {
            n += 1;
            const i = n;
            return (
              <Link key={r.key} id={`${listId}-${i}`} role="option" aria-selected={active === i} href={r.href}
                className={active === i ? 'search-row on' : 'search-row'} onMouseEnter={() => setActive(i)}>
                <b>{r.title}</b>{r.detail && <small>{r.detail}</small>}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );

  if (phone) {
    return (
      <>
        <button type="button" className="search-open" aria-label="Search" onClick={() => setOpen(true)}><SearchIcon /></button>
        {open && (
          <div className="search-screen" role="dialog" aria-modal="true" aria-label="Search">
            <div className="search-bar"><SearchIcon />{field}
              <button type="button" className="text-button" onClick={() => { setOpen(false); setText(''); }}>Cancel</button></div>
            {list || <p className="hint search-empty">Type a customer, a phone number, a product, or a number like 1042, R-0004 or WB-0003.</p>}
          </div>
        )}
      </>
    );
  }
  return <div className="search-box" ref={box}><SearchIcon />{field}{list}</div>;
}
