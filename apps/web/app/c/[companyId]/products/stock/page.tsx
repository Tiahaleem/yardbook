'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Choice, Field, Form, Loading } from '@/components/ui';
import { REASONS, amount, newRequestId, plural, productName, showNumber, typed, type Product } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { HowTo } from '@/components/help';

export default function StockPage() {
  return <Suspense fallback={<Loading />}><Stock /></Suspense>;
}

function Stock() {
  const { company, me } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const adding = params.get('kind') !== 'correct';
  const { data, error, reload } = useLoad<{ items: Product[] }>(`/companies/${company.id}/products?show=all`);
  const [chosen, setChosen] = useState(params.get('product') ?? '');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [requestId] = useState(newRequestId);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const back = chosen ? `/c/${company.id}/products/${chosen}` : `/c/${company.id}/products`;

  if (me.role === 'SALES') return <p className="note">Only a manager or the owner can change stock.</p>;
  if (!data) return <Loading error={error} retry={reload} />;
  const counted = data.items.filter((p) => p.trackStock);
  const product = counted.find((p) => p.id === chosen);
  const n = typed(quantity);
  const now = product ? Number(product.inStore) : 0;
  const next = n === null ? null : adding ? now + n : n;
  const difference = next === null ? null : next - now;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());

  async function submit(event: FormEvent<HTMLFormElement>) {
    if (!product) { setFields({ product: 'Choose a product.' }); return; }
    const form = new FormData(event.currentTarget);
    const body = adding
      ? { kind: 'ADDED', requestId, quantity, date: String(form.get('date') || today), note: String(form.get('note') ?? '') }
      : { kind: 'CORRECTED', requestId, counted: quantity, expected: product.inStore, reason, note: String(form.get('note') ?? '') };
    setBusy(true);
    setProblem('');
    setFields({});
    try {
      await api(`/companies/${company.id}/products/${product.id}/stock`, 'POST', body);
      router.push(`/c/${company.id}/products/${product.id}`);
      return;
    } catch (e) {
      const issue = asApiError(e);
      setFields(issue.fields);
      setProblem(issue.message);
      if (issue.code === 'STOCK_CHANGED') await reload();
    }
    setBusy(false);
  }

  const unit = product?.unit ?? '';
  return (
    <div className="stack narrow">
      <Link href={back}>Cancel</Link>
      <div><h1>{adding ? 'Add new stock' : 'Correct stock'}</h1>
        <p className="lead">{adding ? 'Use this when more goods come into your store.' : 'Use this when the app and your store do not match.'}</p>
          <HowTo topic="add-stock" /></div>
      {counted.length === 0 ? <p className="note">You have no counted products yet. Add a product first.</p> : (
        <Form onSubmit={submit} busy={busy} busyText="Saving…"
          button={!product || next === null ? (adding ? 'Add to stock' : 'Change the count')
            : adding ? `Add ${showNumber(n!)} to stock` : `Change count to ${showNumber(next)}`}>
          <Choice label="Product" value={chosen} required error={fields.product}
            onChange={(e) => { setChosen(e.target.value); setFields({}); setProblem(''); }}>
            <option value="" disabled>Choose a product</option>
            {counted.map((p) => <option key={p.id} value={p.id}>{productName(p)}</option>)}
          </Choice>
          {product && !adding && <div className="figures one"><div><small>The app says</small><b>{amount(product.inStore)}</b><small>{plural(unit, product.inStore)}</small></div></div>}
          <Field label={adding ? 'How many came in?' : 'How many did you count?'} inputMode="decimal" autoComplete="off" required
            value={quantity} onChange={(e) => setQuantity(e.target.value)} error={fields.quantity ?? fields.counted}
            hint={product ? (product.decimals === 3 ? `In ${unit}s. Part amounts like 2.5 are fine.` : `In ${unit}s, whole numbers only.`) : undefined} />
          {adding ? (
            <Field label="When did it come in?" name="date" type="date" max={today} defaultValue={today} error={fields.date} />
          ) : (
            <fieldset className="chips">
              <legend>Why is it different?</legend>
              {REASONS.map((r) => (
                <label key={r} className={reason === r ? 'chip on' : 'chip'}>
                  <input type="radio" name="reason" required checked={reason === r} onChange={() => setReason(r)} />{r}
                </label>
              ))}
              {fields.reason && <p className="field-error">{fields.reason}</p>}
            </fieldset>
          )}
          <Field label={!adding && reason === 'Other' ? 'What happened?' : 'Note (optional)'} name="note" maxLength={300} autoComplete="off"
            required={!adding && reason === 'Other'} placeholder={adding ? 'e.g. From the factory, truck 2' : 'e.g. 2 panels cracked in the rain'} />
          {product && next !== null && difference !== null && (
            <div className="figures">
              <div><small>In store now</small><b>{amount(product.inStore)}</b></div>
              <div><small>{adding ? 'Coming in' : 'Difference'}</small><b>{difference > 0 ? '+' : ''}{showNumber(difference)}</b></div>
              <div><small>New count</small><b>{showNumber(next)}</b></div>
            </div>
          )}
          {!adding && <p className="hint">History will show your name, the old count and the reason.</p>}
          <Alert>{problem}</Alert>
        </Form>
      )}
    </div>
  );
}
