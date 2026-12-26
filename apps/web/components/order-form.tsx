'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert } from '@/components/ui';
import { amount, money, moneyBox, newRequestId, plural, productName, useTyped, type Customer, type CustomerRow, type Product, type Site } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { kobo, koboOf, orderNo, quantityOf, showRate, work, type Draftline, type OrderView } from '@/lib/orders';
import { HowTo } from '@/components/help';

interface Picked { customer: Customer; sites: Site[]; owedKobo: string }
interface Draft { step: 1 | 2 | 3; requestId: string; customerId: string | null; siteId: string | null; lines: Draftline[];
  discount: string; transport: string; note: string; savedAt: string;
  // Put it on the order board? Left empty, the company's choice in the board settings decides.
  onBoard?: boolean }

const freeAfter = (l: Draftline) => {
  const q = quantityOf(l.quantity, l.decimals);
  return Number(l.free) - (q === null ? 0 : Number(q));
};

/** Taking a new order, or changing one. Everything typed is kept on this device until it is saved. */
export function OrderForm({ editing, startCustomer }: { editing?: OrderView; startCustomer?: string }) {
  const { company, me, settings, refresh, board } = useCompany();
  const router = useRouter();
  const base = `/c/${company.id}`;
  const draftKey = editing ? `sb-order-edit:${editing.order.id}:${editing.order.revision}` : `sb-order-draft:${company.id}`;
  const vatRateBp = editing ? editing.order.vatRateBp : settings.vatOn ? settings.vatRateBp : 0;

  const fresh = (): Draft => editing ? {
    step: 2, requestId: '', customerId: editing.order.customerId, siteId: editing.order.siteId,
    lines: editing.lines.map((l) => ({ productId: l.productId, name: l.name, spec: l.spec, unit: l.unit, decimals: l.decimals,
      listPriceKobo: l.listPriceKobo, trackStock: l.trackStock,
      // Stock this order already promised is free for this order.
      free: String(Number(l.inStore) - Number(l.promised) + Number(l.quantity)), quantity: amount(l.quantity), price: moneyBox(l.priceKobo) })),
    discount: editing.order.discountKobo === '0' ? '' : moneyBox(editing.order.discountKobo),
    transport: editing.order.transportKobo === '0' ? '' : moneyBox(editing.order.transportKobo),
    note: editing.order.note, savedAt: '',
  } : { step: 1, requestId: newRequestId(), customerId: startCustomer ?? null, siteId: startCustomer ? '' : null, lines: [], discount: '', transport: '', note: '', savedAt: '' };

  const [draft, setDraft] = useState<Draft>(fresh);
  const [restored, setRestored] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);
  // Only what the person actually typed is kept, so an untouched page never "comes back".
  const touched = useRef(false);

  // Bring back what was typed before the page closed or the network dropped.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) ?? 'null') as Draft | null;
      if (saved && (saved.lines.length || saved.customerId) && (!startCustomer || saved.customerId === startCustomer)) {
        setDraft(saved);
        setRestored(true);
        touched.current = true;
      }
    } catch { /* nothing saved, or storage is off */ }
    loaded.current = true;
  }, [draftKey, startCustomer]);
  useEffect(() => {
    if (!loaded.current || !touched.current) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ ...draft, savedAt: new Date().toISOString() })); } catch { /* storage full or off */ }
  }, [draft, draftKey]);

  // Load the chosen customer's delivery places and what they owe.
  useEffect(() => {
    if (!draft.customerId) { setPicked(null); return; }
    let live = true;
    api<{ customer: Customer; sites: Site[]; money: { owedKobo: string } }>(`/companies/${company.id}/customers/${draft.customerId}`)
      .then((r) => {
        if (!live) return;
        setPicked({ customer: r.customer, sites: r.sites, owedKobo: r.money.owedKobo });
        setDraft((d) => (d.siteId === '' ? { ...d, siteId: r.sites[0]?.id ?? null } : d));
      })
      .catch((e) => { if (live) setProblem(asApiError(e).message); });
    return () => { live = false; };
  }, [draft.customerId, company.id]);

  const change = (patch: Partial<Draft>) => { touched.current = true; setDraft((d) => ({ ...d, ...patch })); };
  const sums = useMemo(() => work(draft.lines, draft.discount, draft.transport, vatRateBp), [draft.lines, draft.discount, draft.transport, vatRateBp]);

  // What the owner will need to look at.
  const limit = picked ? BigInt(picked.customer.creditLimitKobo) : 0n;
  const owedBefore = picked ? BigInt(picked.owedKobo) - (editing ? BigInt(editing.order.totalKobo) : 0n) : 0n;
  const payFirst = !!picked && limit === 0n;
  const overCredit = !!picked && !payFirst && settings.creditApproval && owedBefore + sums.total > limit;
  const overDiscount = settings.discountLimitBp !== null && sums.list > 0n && sums.given * 10000n > BigInt(settings.discountLimitBp) * sums.list;
  const givenPercent = sums.list > 0n ? Number((sums.given * 1000n) / sums.list) / 10 : 0;

  const startAgain = () => {
    try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
    touched.current = false;
    setDraft(fresh());
    setRestored(false);
    setFields({});
    setProblem('');
  };

  async function save() {
    setBusy(true);
    setProblem('');
    setFields({});
    const body = {
      siteId: draft.siteId, note: draft.note.trim(), discount: draft.discount || '0', transport: draft.transport || '0',
      lines: draft.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, price: l.price })),
      expectedTotal: sums.total.toString(),
    };
    try {
      const result = editing
        ? await api<{ status: string }>(`/companies/${company.id}/orders/${editing.order.id}`, 'PATCH', { ...body, revision: editing.order.revision })
        : await api<{ id: string }>(`/companies/${company.id}/orders`, 'POST', { ...body, requestId: draft.requestId, customerId: draft.customerId,
          ...(board.on ? { onBoard: draft.onBoard ?? board.defaultOn } : {}) });
      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
      await refresh();
      router.push(`${base}/orders/${editing ? editing.order.id : (result as { id: string }).id}?saved=${editing ? 'changed' : 'new'}`);
    } catch (e) {
      const error = asApiError(e);
      setProblem(error.message);
      setFields(error.fields);
      if (error.code === 'TOTAL_CHANGED') await refresh();
      if (Object.keys(error.fields).some((k) => k.startsWith('lines') || k === 'discount' || k === 'transport')) change({ step: 2 });
      if (error.fields.customerId || error.fields.siteId) change({ step: 1 });
      setBusy(false);
    }
  }

  const steps = editing ? [['2', 'Products'], ['3', 'Review']] : [['1', 'Customer'], ['2', 'Products'], ['3', 'Review']];

  return (
    <>
      <div className="page-top">
        <div>
          <Link href={editing ? `${base}/orders/${editing.order.id}` : `${base}/orders`}>← {editing ? orderNo(editing.order.number) : 'Orders'}</Link>
          <h1>{editing ? `Change ${orderNo(editing.order.number)}` : 'New order'}</h1>
          {editing ? <HowTo topic="change-order" /> : <HowTo topic="take-order" />}
        </div>
        <ol className="stepper" aria-label="Steps">
          {steps.map(([n, name], i) => (
            <li key={n} aria-current={String(draft.step) === n ? 'step' : undefined} className={Number(n) < draft.step ? 'done' : undefined}>
              <span>{Number(n) < draft.step ? '✓' : i + 1}</span>{name}
            </li>
          ))}
        </ol>
      </div>

      {restored && (
        <p className="note row-note">
          <span>We brought back the order you were typing{draft.savedAt ? ` (last change at ${new Date(draft.savedAt).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })})` : ''}.</span>
          <button type="button" className="text-button" onClick={startAgain}>{editing ? 'Undo my changes' : 'Start again'}</button>
        </p>
      )}
      <Alert>{problem}</Alert>

      {draft.step === 1 && (
        <CustomerStep picked={picked} draft={draft} fields={fields} change={change}
          next={() => {
            if (!draft.customerId) return setFields({ customerId: 'Choose a customer.' });
            setFields({});
            change({ step: 2 });
          }} />
      )}

      {draft.step >= 2 && picked && (
        <div className="order-grid">
          <div className="stack">
            <section className="card who-card">
              <span className="badge" aria-hidden="true">{initials(picked.customer.name)}</span>
              <div>
                <b>{picked.customer.name}</b>
                <small>{[picked.customer.contactName, picked.customer.phone].filter(Boolean).join(' · ')}</small>
                <small>{draft.siteId ? `To ${picked.sites.find((s) => s.id === draft.siteId)?.address ?? 'a removed place'}` : 'Customer collects from the store'}</small>
              </div>
              <button type="button" className="text-button" onClick={() => change({ step: 1 })}>{editing ? 'Change delivery' : 'Change'}</button>
            </section>

            {draft.step === 2 ? (
              <ProductsStep draft={draft} fields={fields} change={change} totals={sums.totals} />
            ) : (
              <ReviewStep draft={draft} change={change} picked={picked} totals={sums.totals}
                board={board.on && !editing ? (draft.onBoard ?? board.defaultOn) : null} />
            )}
          </div>

          <aside className="card summary" aria-label="Summary">
            <h2>Summary</h2>
            <dl className="sum">
              <dt>Products</dt><dd>{kobo(sums.products)}</dd>
              {sums.list > sums.products && <><dt className="muted">Lower prices given</dt><dd className="muted">−{kobo(sums.list - sums.products)}</dd></>}
              <dt>Discount</dt><dd>{sums.discount ? `−${kobo(sums.discount)}` : '₦0'}</dd>
              <dt>Transport</dt><dd>{kobo(sums.transport)}</dd>
              <dt>VAT{vatRateBp ? ` (${showRate(vatRateBp)} on products)` : ''}</dt><dd>{vatRateBp ? kobo(sums.vat) : 'Off'}</dd>
              <dt className="total">Total</dt><dd className="total">{kobo(sums.total)}</dd>
            </dl>
            {payFirst ? (
              <p className="note"><b>Pays first.</b> {picked.customer.name} has no credit, so the goods leave after they pay.</p>
            ) : overCredit ? (
              <p className="warn-box"><b>Over their credit limit.</b> {picked.customer.name} owes {kobo(owedBefore)}. With this order it is {kobo(owedBefore + sums.total)}, above the {kobo(limit)} limit.{me.role === 'OWNER' ? ' You are the owner, so saving approves it.' : ' The owner must approve it.'}</p>
            ) : (
              <p className="good"><b>Within their credit limit.</b> {picked.customer.name} owes {kobo(owedBefore)}. Limit {kobo(limit)}, so {kobo(limit - owedBefore - sums.total)} is left after this order.</p>
            )}
            {overDiscount && (
              <p className="warn-box"><b>{givenPercent}% off the normal prices.</b> That is above your {showRate(settings.discountLimitBp!)} limit.{me.role === 'OWNER' ? ' You are the owner, so saving approves it.' : ' The owner must approve it before the order counts.'}</p>
            )}
            {draft.step === 2 ? (
              <button type="button" className="button" disabled={!sums.ready} onClick={() => change({ step: 3 })}>Continue to review</button>
            ) : (
              <button type="button" className="button" disabled={!sums.ready || busy} onClick={save}>
                {busy ? 'Saving…' : editing ? 'Save changes' : (overCredit || overDiscount) && me.role !== 'OWNER' ? 'Send for approval' : 'Save order'}
              </button>
            )}
            {!sums.ready && draft.lines.length > 0 && <p className="hint">Fill in every quantity and price to continue.</p>}
            <p className="hint">Saved on this device as you type, even if the network drops.</p>
          </aside>
        </div>
      )}
      {draft.step >= 2 && picked && (
        // On phones the summary is far down the page, so the total and the next button stay in view.
        <div className="phone-go" aria-hidden="true">
          <span><small>Total</small><b>{kobo(sums.total)}</b></span>
          <button type="button" className="button" tabIndex={-1} disabled={!sums.ready || busy}
            onClick={() => (draft.step === 2 ? change({ step: 3 }) : void save())}>
            {draft.step === 2 ? 'Review order' : busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
      {draft.step >= 2 && !picked && <p className="lead" role="status">Loading…</p>}
    </>
  );
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

function CustomerStep({ picked, draft, fields, change, next }: { picked: Picked | null; draft: Draft; fields: Record<string, string>;
  change: (p: Partial<Draft>) => void; next: () => void }) {
  const { company } = useCompany();
  const [search, setSearch] = useState('');
  const q = useTyped(search);
  const { data } = useLoad<{ items: CustomerRow[] }>(`/companies/${company.id}/customers?q=${encodeURIComponent(q)}`, { keep: true });
  const editing = draft.requestId === '';

  if (draft.customerId && picked) {
    return (
      <section className="card narrow-card">
        <div className="who-card plain">
          <span className="badge" aria-hidden="true">{initials(picked.customer.name)}</span>
          <div><b>{picked.customer.name}</b><small>{[picked.customer.contactName, picked.customer.phone].filter(Boolean).join(' · ')}</small></div>
          {!editing && <button type="button" className="text-button" onClick={() => change({ customerId: null, siteId: null })}>Choose another</button>}
        </div>
        <fieldset className="places">
          <legend>Where do the goods go?</legend>
          {picked.sites.map((s) => (
            <label key={s.id} className={draft.siteId === s.id ? 'role on' : 'role'}>
              <input type="radio" name="site" checked={draft.siteId === s.id} onChange={() => change({ siteId: s.id })} />
              <span><b>{s.address}</b><small>{s.receiverName} receives it · {s.receiverPhone}{s.landmark ? ` · ${s.landmark}` : ''}</small></span>
            </label>
          ))}
          <label className={draft.siteId === null ? 'role on' : 'role'}>
            <input type="radio" name="site" checked={draft.siteId === null} onChange={() => change({ siteId: null })} />
            <span><b>Customer collects from the store</b><small>No delivery needed</small></span>
          </label>
        </fieldset>
        {fields.siteId && <p className="field-error">{fields.siteId}</p>}
        <Link href={`/c/${company.id}/customers/${picked.customer.id}`} className="small">Add or change delivery places</Link>
        <button type="button" className="button" onClick={next}>{editing ? 'Back to products' : 'Next: products'}</button>
      </section>
    );
  }
  if (draft.customerId) return <p className="lead" role="status">Loading…</p>;

  return (
    <section className="card narrow-card">
      <h2>Who is buying?</h2>
      <input className="search" type="search" autoFocus aria-label="Search customers" placeholder="Search by name or phone number"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      {fields.customerId && <p className="field-error">{fields.customerId}</p>}
      <ul className="pick">
        {data?.items.slice(0, 12).map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => change({ customerId: c.id, siteId: '' })}>
              <span className="badge" aria-hidden="true">{initials(c.name)}</span>
              <span><b>{c.name}</b><small>{[c.contactName, c.phone].filter(Boolean).join(' · ')}</small></span>
              <small>{c.creditLimitKobo === '0' ? 'Pays first' : `Limit ${money(c.creditLimitKobo)}`}</small>
            </button>
          </li>
        ))}
      </ul>
      {data && data.items.length === 0 && <p className="muted">{q ? `No customer matches “${q}”.` : 'No customers yet.'}</p>}
      <Link className="button second" href={`/c/${company.id}/customers/new`}>+ New customer</Link>
    </section>
  );
}

function ProductsStep({ draft, fields, change, totals }: { draft: Draft; fields: Record<string, string>; change: (p: Partial<Draft>) => void;
  totals: (bigint | null)[] }) {
  const { company } = useCompany();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(draft.lines.length === 0);
  const q = useTyped(search, 150);
  const { data } = useLoad<{ items: (Product & { promised: string })[] }>(`/companies/${company.id}/products?q=${encodeURIComponent(q)}`, { keep: true });
  const box = useRef<HTMLInputElement>(null);
  const [focus, setFocus] = useState('');
  // Jump straight to a new line's quantity box once it is on screen.
  useEffect(() => {
    if (!focus) return;
    document.getElementById(`qty-${focus}`)?.focus();
    setFocus('');
  }, [focus, draft.lines]);
  const setLine = (i: number, patch: Partial<Draftline>) => change({ lines: draft.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const add = (p: Product & { promised: string }) => {
    if (draft.lines.some((l) => l.productId === p.id)) return;
    change({ lines: [...draft.lines, { productId: p.id, name: p.name, spec: p.spec, unit: p.unit, decimals: p.decimals, listPriceKobo: p.priceKobo,
      trackStock: p.trackStock, free: String(Number(p.inStore) - Number(p.promised)), quantity: '', price: moneyBox(p.priceKobo) }] });
    setSearch('');
    setOpen(false);
    setFocus(p.id);
  };

  return (
    <section className="card">
      <div className="page-top" style={{ alignItems: 'baseline' }}>
        <h2>Products</h2>
        <span className="muted">{draft.lines.length} {draft.lines.length === 1 ? 'product' : 'products'}</span>
      </div>
      {fields.lines && <p className="field-error">{fields.lines}</p>}
      {draft.lines.length > 0 && (
        <ul className="lines">
          <li className="head" aria-hidden="true"><span>Product</span><span>Quantity</span><span>Price for one</span><span>Total</span><span /></li>
          {draft.lines.map((l, i) => {
            const left = freeAfter(l);
            const priceKobo = koboOf(l.price);
            const lower = priceKobo !== null && priceKobo < BigInt(l.listPriceKobo);
            return (
              <li key={l.productId}>
                <div>
                  <b>{productName(l)}</b>
                  <small className={l.trackStock && left < 0 ? 'short' : undefined}>
                    {!l.trackStock ? 'Made to order' : left < 0 ? `Only ${amount(Number(l.free).toFixed(3))} free to sell. ${amount((-left).toFixed(3))} short` : `${amount(Number(l.free).toFixed(3))} free to sell · ${amount(left.toFixed(3))} left after this`}
                  </small>
                  {fields[`lines.${i}.productId`] && <span className="field-error">{fields[`lines.${i}.productId`]}</span>}
                </div>
                <label className="field in">
                  <span className="mini">Quantity</span>
                  <span className="with-unit">
                    <input id={`qty-${l.productId}`} inputMode={l.decimals ? 'decimal' : 'numeric'} value={l.quantity} placeholder="0"
                      aria-invalid={fields[`lines.${i}.quantity`] || (l.quantity && quantityOf(l.quantity, l.decimals) === null) ? true : undefined}
                      onChange={(e) => setLine(i, { quantity: e.target.value })} />
                    <span>{plural(l.unit, l.quantity || '2')}</span>
                  </span>
                  {(fields[`lines.${i}.quantity`] || (l.quantity && quantityOf(l.quantity, l.decimals) === null)) && (
                    <span className="field-error">{fields[`lines.${i}.quantity`] ?? (l.decimals ? 'Enter a number, such as 2.5.' : 'Use a whole number.')}</span>
                  )}
                </label>
                <label className="field in">
                  <span className="mini">Price for one</span>
                  <span className="with-unit naira"><span>₦</span>
                    <input inputMode="decimal" value={l.price} aria-invalid={fields[`lines.${i}.price`] || priceKobo === null ? true : undefined}
                      onChange={(e) => setLine(i, { price: e.target.value })} /></span>
                  {lower && <small>Normal price {money(l.listPriceKobo)}</small>}
                  {priceKobo === null && <span className="field-error">Enter a price, such as 15000.</span>}
                </label>
                <b className="line-total"><span className="mini">Total </span>{totals[i] === null || totals[i] === undefined ? '—' : kobo(totals[i]!)}</b>
                <button type="button" className="remove" aria-label={`Remove ${productName(l)}`}
                  onClick={() => change({ lines: draft.lines.filter((_, j) => j !== i) })}>×</button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="adder">
        <input ref={box} className="search" type="search" aria-label="Add a product" placeholder="+ Add a product: search by name or size"
          value={search} onFocus={() => setOpen(true)} onChange={(e) => { setSearch(e.target.value); setOpen(true); }} />
        {open && data && (
          <ul className="pick">
            {data.items.slice(0, 8).map((p) => {
              const added = draft.lines.some((l) => l.productId === p.id);
              const free = Number(p.inStore) - Number(p.promised);
              return (
                <li key={p.id}>
                  <button type="button" disabled={added} onClick={() => add(p)}>
                    <span><b>{productName(p)}</b><small>{money(p.priceKobo)} per {p.unit}</small></span>
                    <small>{added ? 'Added' : !p.trackStock ? 'Made to order' : `${amount(free.toFixed(3))} free`}</small>
                  </button>
                </li>
              );
            })}
            {data.items.length === 0 && <li className="muted">{q ? `Nothing matches “${q}”.` : 'No products yet.'}</li>}
          </ul>
        )}
      </div>

      <div className="two">
        <label className="field">
          <span>Discount (optional)</span>
          <span className="with-unit naira"><span>₦</span><input inputMode="decimal" placeholder="0" value={draft.discount}
            aria-invalid={fields.discount || koboOf(draft.discount) === null ? true : undefined} onChange={(e) => change({ discount: e.target.value })} /></span>
          {(fields.discount || koboOf(draft.discount) === null) && <span className="field-error">{fields.discount ?? 'Enter an amount, such as 5000.'}</span>}
        </label>
        <label className="field">
          <span>Transport (optional)</span>
          <span className="with-unit naira"><span>₦</span><input inputMode="decimal" placeholder="0" value={draft.transport}
            aria-invalid={fields.transport || koboOf(draft.transport) === null ? true : undefined} onChange={(e) => change({ transport: e.target.value })} /></span>
          {(fields.transport || koboOf(draft.transport) === null) ? <span className="field-error">{fields.transport ?? 'Enter an amount, such as 20000.'}</span>
            : <span className="hint">Shown on its own line. No VAT on transport.</span>}
        </label>
      </div>
    </section>
  );
}

function ReviewStep({ draft, change, picked, totals, board }:
  { draft: Draft; change: (p: Partial<Draft>) => void; picked: Picked; totals: (bigint | null)[]; board: boolean | null }) {
  const site = picked.sites.find((s) => s.id === draft.siteId);
  return (
    <section className="card">
      <div className="page-top" style={{ alignItems: 'baseline' }}>
        <h2>Check the order</h2>
        <button type="button" className="text-button" onClick={() => change({ step: 2 })}>Change products</button>
      </div>
      <ul className="list rows items">
        <li className="head" aria-hidden="true"><span>Product</span><span>Quantity</span><span>Price</span><span>Total</span></li>
        {draft.lines.map((l, i) => (
          <li key={l.productId}>
            <b>{productName(l)}</b>
            <span>{amount(quantityOf(l.quantity, l.decimals) ?? '0')} {plural(l.unit, l.quantity)}</span>
            <span>{money(koboOf(l.price)!.toString())}</span>
            <b>{totals[i] ? kobo(totals[i]!) : '—'}</b>
          </li>
        ))}
      </ul>
      <dl className="facts">
        <dt>Deliver to</dt>
        <dd>{site ? <>{site.address}<br /><small>{site.receiverName} receives it · {site.receiverPhone}</small></> : 'Customer collects from the store'}</dd>
      </dl>
      <label className="field">
        <span>Note (optional)</span>
        <textarea rows={3} maxLength={500} placeholder="For example: call Sade before you arrive" value={draft.note}
          onChange={(e) => change({ note: e.target.value })} />
      </label>
      {board !== null && (
        <div className="switch-row board-switch">
          <div><b>Put this order on the order board</b>
            <small>{board ? 'It goes to the first stage. Turn off for goods already in stock that the customer just collects.'
              : 'This order won’t be on the board. You can still add it later from the order page.'}</small></div>
          <button type="button" role="switch" aria-checked={board} aria-label="Put this order on the order board"
            className={board ? 'switch on' : 'switch'} onClick={() => change({ onBoard: !board })}><span /></button>
        </div>
      )}
    </section>
  );
}
