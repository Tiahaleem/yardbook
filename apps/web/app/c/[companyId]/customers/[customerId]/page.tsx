'use client';
import { RemindButton, remindedText } from '@/components/reminder';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Dialog, Field, Form, Loading } from '@/components/ui';
import { money, moneyBox, newRequestId, type Customer, type Site } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { methodName, orderNo, receiptNo, shortDate, stateTag, type Method, type OrderStatus } from '@/lib/orders';

type Open = { kind: 'contact' } | { kind: 'credit' } | { kind: 'site'; site?: Site; requestId: string } | { kind: 'remove'; site: Site };
const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

export default function CustomerPage() {
  const { company, me } = useCompany();
  const { customerId } = useParams<{ customerId: string }>();
  const path = `/companies/${company.id}/customers/${customerId}`;
  const { data, error, reload } = useLoad<{ customer: Customer; sites: Site[]; lastReminder: { at: string; by: string } | null; money: { owedKobo: string; lateKobo: string; yearKobo: string; orders: number };
    orders: { id: string; number: number; status: OrderStatus; createdAt: string; totalKobo: string; owedKobo: string; payFirst: boolean; dueOn: string; what: string }[];
    payments: { id: string; number: number; amountKobo: string; method: Method; paidOn: string; reversed: boolean; orders: number[] | null }[] }>(path);
  const [open, setOpen] = useState<Open>();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const back = <Link href={`/c/${company.id}/customers`}>← Back to customers</Link>;

  if (!data) return <>{back}<Loading error={error} retry={reload} /></>;
  const c = data.customer;
  const show = (next: Open) => { setFields({}); setProblem(''); setOpen(next); };

  async function save(work: () => Promise<unknown>) {
    setBusy(true);
    setFields({});
    setProblem('');
    try {
      await work();
      setOpen(undefined);
    } catch (e) {
      const issue = asApiError(e);
      setFields(issue.fields);
      setProblem(issue.message);
    }
    await reload();
    setBusy(false);
  }
  const read = (e: FormEvent<HTMLFormElement>) => {
    const form = new FormData(e.currentTarget);
    return (key: string) => String(form.get(key) ?? '');
  };

  return (
    <>
      {back}
      <div className="page-top">
        <div><h1>{c.name}</h1><p className="lead">{c.creditLimitKobo === '0' ? 'Pays first, no credit' : `Credit limit ${money(c.creditLimitKobo)}`}</p></div>
        <div className="quick">
          <button className="button second" onClick={() => show({ kind: 'contact' })}>Change details</button>
          {data.money.owedKobo !== '0' && <Link className="button second" href={`/c/${company.id}/payments/new?customer=${c.id}`}>Record payment</Link>}
          {data.money.owedKobo !== '0' && <RemindButton customerId={c.id} onSent={() => void reload()} />}
          <Link className="button second" href={`/c/${company.id}/customers/${c.id}/statement`}>Statement</Link>
          <Link className="button" href={`/c/${company.id}/orders/new?customer=${c.id}`}>New order for them</Link>
        </div>
      </div>
      <section className="stats" aria-label="Money">
        <div className="stat dark"><span>Owes now</span><b>{money(data.money.owedKobo)}</b>
          {data.lastReminder && data.money.owedKobo !== '0' && <small className="reminded">{remindedText(data.lastReminder.at, data.lastReminder.by)}</small>}
          <small>{c.creditLimitKobo === '0' ? 'Pays first' : BigInt(data.money.owedKobo) > BigInt(c.creditLimitKobo)
            ? `Over the ${money(c.creditLimitKobo)} limit` : `Of a ${money(c.creditLimitKobo)} limit · ${money(String(BigInt(c.creditLimitKobo) - BigInt(data.money.owedKobo)))} left`}</small></div>
        <div className="stat"><span>Late</span><b style={data.money.lateKobo !== '0' ? { color: 'var(--bad)' } : undefined}>{money(data.money.lateKobo)}</b>
          <small>{data.money.lateKobo === '0' ? 'Nothing past its due date' : 'Past the due date'}</small></div>
        <div className="stat"><span>Bought this year</span><b>{money(data.money.yearKobo)}</b><small>Not counting cancelled orders</small></div>
        <div className="stat"><span>Orders</span><b>{data.money.orders}</b><small>Since they were added</small></div>
      </section>
      <section className="card">
        <h2>Contact</h2>
        <dl className="facts">
          {c.contactName && <><dt>Talk to</dt><dd>{c.contactName}</dd></>}
          <dt>Phone</dt><dd><a href={tel(c.phone)}>{c.phone}</a></dd>
          {c.email && <><dt>Email</dt><dd>{c.email}</dd></>}
          <dt>Credit limit</dt><dd>{c.creditLimitKobo === '0' ? '₦0, pays first' : money(c.creditLimitKobo)}
            {me.role === 'OWNER' && <> <button className="text-button" onClick={() => show({ kind: 'credit' })}>Change</button></>}</dd>
        </dl>
      </section>
      <section className="card">
        <div className="page-top"><h2>Delivery places</h2>
          <button className="text-button" onClick={() => show({ kind: 'site', requestId: newRequestId() })}>+ Add a place</button></div>
        <ul className="list">
          {data.sites.map((s) => (
            <li key={s.id}>
              <span><b>{s.address}</b>{s.landmark && <small>{s.landmark}</small>}</span>
              <span>{s.receiverName} receives it · <a href={tel(s.receiverPhone)}>{s.receiverPhone}</a></span>
              <span className="actions">
                <button className="text-button" aria-label={`Change ${s.address}`} onClick={() => show({ kind: 'site', site: s, requestId: '' })}>Change</button>
                {data.sites.length > 1 && <button className="text-button red" aria-label={`Remove ${s.address}`} onClick={() => show({ kind: 'remove', site: s })}>Remove</button>}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2>Their orders</h2>
        {data.orders.length === 0 ? <p className="muted">No orders yet.</p> : (
          <ul className="list rows cust-orders">
            <li className="head" aria-hidden="true"><span>Order</span><span>Date</span><span>What they bought</span><span>Total</span><span>State</span></li>
            {data.orders.map((o) => {
              const tag = stateTag(o);
              return (
                <li key={o.id}>
                  <Link href={`/c/${company.id}/orders/${o.id}`}><b>{orderNo(o.number)}</b></Link>
                  <span className="muted">{shortDate(o.createdAt)}</span>
                  <span className="what">{o.what}</span>
                  <b>{money(o.totalKobo)}</b>
                  <span><span className={`tag ${tag.tone}`}>{tag.text}</span></span>
                </li>
              );
            })}
          </ul>
        )}
        {data.orders.length >= 20 && <p className="hint">Showing the newest 20. Search the Orders page for older ones.</p>}
      </section>
      <section className="card">
        <div className="page-top" style={{ alignItems: 'baseline' }}><h2>Last payments</h2>
          {data.money.owedKobo !== '0' && <Link className="small" href={`/c/${company.id}/payments/new?customer=${c.id}`}>+ Record payment</Link>}</div>
        {data.payments.length === 0 ? <p className="muted">No payments yet.</p> : (
          <ul className="list pay-list">
            {data.payments.map((p) => (
              <li key={p.id} className={p.reversed ? 'reversed' : undefined}>
                <span><Link href={`/c/${company.id}/payments/${p.id}`}><b>{receiptNo(p.number)}</b></Link>
                  <small>{shortDate(p.paidOn)} · {methodName[p.method]} · for {(p.orders ?? []).map(orderNo).join(', ')}</small></span>
                <b>{p.reversed ? <span className="tag grey">Reversed</span> : money(p.amountKobo)}</b>
              </li>
            ))}
          </ul>
        )}
      </section>

      {open?.kind === 'contact' && (
        <Dialog title="Change details" onClose={() => setOpen(undefined)}>
          <Form busy={busy} button="Save" busyText="Saving…" onSubmit={(e) => { const t = read(e); void save(() => api(path, 'PATCH', {
            version: c.version, name: t('name'), contactName: t('contactName'), phone: t('phone'), email: t('email') })); }}>
            <Field label="Company or person’s name" name="name" required maxLength={120} defaultValue={c.name} error={fields.name} />
            <Field label="Who do we talk to? (optional)" name="contactName" maxLength={120} defaultValue={c.contactName} error={fields.contactName} />
            <Field label="Phone number" name="phone" type="tel" required defaultValue={c.phone} error={fields.phone} />
            <Field label="Email (optional)" name="email" type="email" defaultValue={c.email} error={fields.email} />
            <Alert>{problem}</Alert>
          </Form>
          <button className="button second" onClick={() => setOpen(undefined)}>Back</button>
        </Dialog>
      )}
      {open?.kind === 'credit' && (
        <Dialog title={`Credit limit for ${c.name}`} onClose={() => setOpen(undefined)}>
          <Form busy={busy} button="Save" busyText="Saving…" onSubmit={(e) => { const t = read(e); void save(() => api(`${path}/credit`, 'POST', {
            version: c.version, creditLimit: t('creditLimit') || '0' })); }}>
            <Field label="Credit limit (₦)" name="creditLimit" inputMode="decimal" autoComplete="off" defaultValue={moneyBox(c.creditLimitKobo)}
              error={fields.creditLimit} hint="How much they can owe at once. 0 means they pay first. History records the change." />
            <Alert>{problem}</Alert>
          </Form>
          <button className="button second" onClick={() => setOpen(undefined)}>Back</button>
        </Dialog>
      )}
      {open?.kind === 'site' && (
        <Dialog title={open.site ? 'Change delivery place' : 'Add a delivery place'} onClose={() => setOpen(undefined)}>
          <Form busy={busy} button="Save" busyText="Saving…" onSubmit={(e) => {
            const t = read(e);
            const body = { address: t('address'), landmark: t('landmark'), receiverName: t('receiverName'), receiverPhone: t('receiverPhone') };
            void save(() => open.site ? api(`${path}/sites/${open.site.id}`, 'PATCH', { ...body, version: open.site.version })
              : api(`${path}/sites`, 'POST', { ...body, requestId: open.requestId }));
          }}>
            <Field label="Address" name="address" required maxLength={300} defaultValue={open.site?.address} error={fields.address} />
            <Field label="Landmark or directions (optional)" name="landmark" maxLength={200} defaultValue={open.site?.landmark} error={fields.landmark} />
            <Field label="Who receives the goods?" name="receiverName" required maxLength={120}
              defaultValue={open.site?.receiverName ?? (c.contactName || c.name)} error={fields.receiverName} />
            <Field label="Their phone number" name="receiverPhone" type="tel" required defaultValue={open.site?.receiverPhone ?? c.phone} error={fields.receiverPhone} />
            <Alert>{problem}</Alert>
          </Form>
          <button className="button second" onClick={() => setOpen(undefined)}>Back</button>
        </Dialog>
      )}
      {open?.kind === 'remove' && (
        <Dialog title="Remove this delivery place?" onClose={() => setOpen(undefined)}>
          <p>{open.site.address}. It will not show for new orders. Past orders keep it.</p>
          <Alert>{problem}</Alert>
          <button className="button danger" disabled={busy} onClick={() => void save(() =>
            api(`${path}/sites/${open.site.id}/remove`, 'POST', { version: open.site.version }))}>Remove</button>
          <button className="button second" onClick={() => setOpen(undefined)}>Keep it</button>
        </Dialog>
      )}
    </>
  );
}
