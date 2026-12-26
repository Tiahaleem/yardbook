'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useEffect, useMemo, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Field, Loading } from '@/components/ui';
import { money, moneyBox, newRequestId, useTyped, type CustomerRow } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { kobo, koboOf, lagosToday, longDate, METHODS, orderNo, shortDate, type Method } from '@/lib/orders';
import { HowTo } from '@/components/help';

interface Owed {
  customer: { id: string; name: string; phone: string; creditLimitKobo: string };
  orders: { id: string; number: number; createdAt: string; dueOn: string; totalKobo: string; paidKobo: string; owedKobo: string }[];
  today: string;
}
const uuid = (v: string | null) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

function RecordPayment() {
  const { company, refresh } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const startOrder = uuid(params.get('order'));
  const [customerId, setCustomerId] = useState<string | null>(uuid(params.get('customer')));
  const [orderId, setOrderId] = useState<string | null>(startOrder);
  const [owed, setOwed] = useState<Owed>();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<Method>('TRANSFER');
  const [paidOn, setPaidOn] = useState(lagosToday());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [requestId] = useState(newRequestId);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `/c/${company.id}`;

  // Coming from an order: find whose order it is.
  useEffect(() => {
    if (!startOrder || customerId) return;
    api<{ order: { customerId: string } }>(`/companies/${company.id}/orders/${startOrder}`)
      .then((r) => setCustomerId(r.order.customerId)).catch((e) => setProblem(asApiError(e).message));
  }, [startOrder, customerId, company.id]);

  useEffect(() => {
    if (!customerId) { setOwed(undefined); return; }
    api<Owed>(`/companies/${company.id}/payments/owed/${customerId}`).then((r) => {
      setOwed(r);
      const one = r.orders.find((o) => o.id === startOrder);
      setAmount(moneyBox(one ? one.owedKobo : String(r.orders.reduce((s, o) => s + BigInt(o.owedKobo), 0n))));
    }).catch((e) => setProblem(asApiError(e).message));
  }, [customerId, company.id, startOrder]);

  const owedNow = useMemo(() => (owed ? (orderId ? BigInt(owed.orders.find((o) => o.id === orderId)?.owedKobo ?? '0')
    : owed.orders.reduce((s, o) => s + BigInt(o.owedKobo), 0n)) : 0n), [owed, orderId]);
  const total = owed ? owed.orders.reduce((s, o) => s + BigInt(o.owedKobo), 0n) : 0n;
  const paying = koboOf(amount);
  // Which orders this money will pay, oldest first, just as the backend does it.
  const plan = useMemo(() => {
    if (!owed || paying === null || paying <= 0n) return [];
    let left = paying;
    return owed.orders.filter((o) => !orderId || o.id === orderId).flatMap((o) => {
      if (left <= 0n) return [];
      const part = left < BigInt(o.owedKobo) ? left : BigInt(o.owedKobo);
      left -= part;
      return [{ ...o, part, full: part === BigInt(o.owedKobo) }];
    });
  }, [owed, paying, orderId]);
  const tooMuch = paying !== null && paying > owedNow;

  async function save() {
    setBusy(true);
    setProblem('');
    setFields({});
    try {
      const { id } = await api<{ id: string }>(`/companies/${company.id}/payments`, 'POST',
        { requestId, customerId, orderId, amount: amount || '0', method, paidOn, reference, note });
      await refresh();
      router.push(`${base}/payments/${id}?new=1`);
    } catch (e) {
      const err = asApiError(e);
      setProblem(err.message);
      setFields(err.fields);
      setBusy(false);
    }
  }

  if (!customerId) return <PickCustomer onPick={setCustomerId} />;
  if (!owed) return problem ? <Alert>{problem}</Alert> : <Loading />;

  return (
    <>
      <div className="page-top">
        <div>
          <Link href={startOrder ? `${base}/orders/${startOrder}` : `${base}/payments`}>← {startOrder ? 'Back to the order' : 'Payments'}</Link>
          <h1>Record a payment</h1>
          <p className="lead">From {owed.customer.name}</p>
          <HowTo topic="lump-payment" label="How does one payment pay several orders?" />
        </div>
      </div>

      {owed.orders.length === 0 ? (
        <section className="card narrow">
          <p><b>{owed.customer.name} does not owe anything right now.</b></p>
          <Link className="button second" href={`${base}/customers/${owed.customer.id}`}>Open their page</Link>
        </section>
      ) : (
        <div className="order-grid">
          <section className="card">
            <fieldset className="places">
              <legend>What is it for?</legend>
              {owed.orders.length > 1 && (
                <label className={orderId === null ? 'role on' : 'role'}>
                  <input type="radio" name="for" checked={orderId === null} onChange={() => setOrderId(null)} />
                  <span><b>Their oldest orders first</b><small>{owed.orders.length} orders not fully paid · {kobo(total)} in total</small></span>
                </label>
              )}
              {owed.orders.map((o) => (
                <label key={o.id} className={orderId === o.id || owed.orders.length === 1 ? 'role on' : 'role'}>
                  <input type="radio" name="for" checked={orderId === o.id || owed.orders.length === 1} onChange={() => setOrderId(o.id)} />
                  <span>
                    <b>{orderNo(o.number)} · {money(o.owedKobo)} owed</b>
                    <small>{shortDate(o.createdAt)} · total {money(o.totalKobo)}{o.paidKobo !== '0' ? `, ${money(o.paidKobo)} paid` : ''} ·{' '}
                      {o.dueOn < owed.today ? <span className="late">late since {shortDate(o.dueOn)}</span> : `due ${shortDate(o.dueOn)}`}</small>
                  </span>
                </label>
              ))}
            </fieldset>

            <label className="field">
              <span>Amount paid</span>
              <span className="with-unit naira"><span>₦</span>
                <input inputMode="decimal" value={amount} aria-invalid={fields.amount || paying === null || tooMuch ? true : undefined}
                  onChange={(e) => setAmount(e.target.value)} /></span>
              {fields.amount || paying === null || tooMuch
                ? <span className="field-error">{fields.amount ?? (tooMuch ? `That is more than is owed (${kobo(owedNow)}).` : 'Enter an amount, such as 150000.')}</span>
                : <button type="button" className="text-button left" onClick={() => setAmount(moneyBox(owedNow.toString()))}>Use the full amount owed: {kobo(owedNow)}</button>}
            </label>

            <fieldset className="chips">
              <legend>How did they pay?</legend>
              {METHODS.map(([key, name]) => (
                <label key={key} className={method === key ? 'chip on' : 'chip'}>
                  <input type="radio" name="method" checked={method === key} onChange={() => setMethod(key)} />{name}
                </label>
              ))}
            </fieldset>

            <div className="two">
              <Field label="Date they paid" type="date" max={lagosToday()} value={paidOn} error={fields.paidOn} onChange={(e) => setPaidOn(e.target.value)} />
              <Field label="Reference (optional)" value={reference} maxLength={80} error={fields.reference}
                hint={method === 'TRANSFER' ? 'Bank reference or sender name' : method === 'CHEQUE' ? 'Cheque number' : 'Anything that helps you find it later'}
                onChange={(e) => setReference(e.target.value)} />
            </div>
            <label className="field">
              <span>Note (optional)</span>
              <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </section>

          <aside className="card summary">
            <h2>Receipt preview</h2>
            {plan.length === 0 ? <p className="muted">Enter the amount to see which orders it pays.</p> : (
              <dl className="sum">
                {plan.map((p) => (
                  <Fragment key={p.id}><dt>{orderNo(p.number)} {p.full ? <span className="tag ok">Fully paid</span> : <span className="tag blue">Part</span>}</dt>
                    <dd>{kobo(p.part)}</dd></Fragment>
                ))}
                <dt className="total">Paying now</dt><dd className="total">{kobo(paying ?? 0n)}</dd>
              </dl>
            )}
            {paying !== null && !tooMuch && paying > 0n && (
              <p className="note">After this, {owed.customer.name} owes {kobo(total - paying)}.</p>
            )}
            <p className="muted small">Paid on {longDate(paidOn || lagosToday())} by {METHODS.find(([k]) => k === method)![1].toLowerCase()}.</p>
            <Alert>{problem}</Alert>
            <button type="button" className="button" disabled={busy || paying === null || paying <= 0n || tooMuch} onClick={save}>
              {busy ? 'Saving…' : 'Save and make receipt'}
            </button>
          </aside>
          <div className="phone-go" aria-hidden="true">
            <span><small>Paying now</small><b>{kobo(paying ?? 0n)}</b></span>
            <button type="button" className="button" tabIndex={-1} disabled={busy || paying === null || paying <= 0n || tooMuch} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      )}
    </>
  );
}

function PickCustomer({ onPick }: { onPick: (id: string) => void }) {
  const { company } = useCompany();
  const [search, setSearch] = useState('');
  const q = useTyped(search);
  const { data } = useLoad<{ items: CustomerRow[] }>(`/companies/${company.id}/customers?q=${encodeURIComponent(q)}`, { keep: true });
  return (
    <>
      <div className="page-top"><div><Link href={`/c/${company.id}/payments`}>← Payments</Link><h1>Record a payment</h1></div></div>
      <section className="card narrow-card">
        <h2>Who paid?</h2>
        <input className="search" type="search" autoFocus aria-label="Search customers" placeholder="Search by name or phone number"
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <ul className="pick">
          {data?.items.slice(0, 12).map((c) => (
            <li key={c.id}><button type="button" onClick={() => onPick(c.id)}>
              <span><b>{c.name}</b><small>{[c.contactName, c.phone].filter(Boolean).join(' · ')}</small></span>
            </button></li>
          ))}
        </ul>
        {data && data.items.length === 0 && <p className="muted">{q ? `No customer matches “${q}”.` : 'No customers yet.'}</p>}
      </section>
    </>
  );
}

export default function RecordPaymentPage() {
  return <Suspense><RecordPayment /></Suspense>;
}
