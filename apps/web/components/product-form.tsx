'use client';
import { useState, type FormEvent } from 'react';
import { Alert, Field, Form, Tick, pressedSecond } from '@/components/ui';
import { UNITS, moneyBox, type Product } from '@/lib/catalogue';
import { api, asApiError } from '@/lib/client';

/** Adds a new product, or edits one when `product` is given. */
export function ProductForm({ path, product, requestId, onSaved }: {
  path: string; product?: Product; requestId?: string;
  onSaved: (result: { id: string; again: boolean; name: string }) => void;
}) {
  const [unit, setUnit] = useState(product?.unit ?? 'piece');
  const [ownUnit, setOwnUnit] = useState(product ? !UNITS.includes(product.unit) : false);
  const [parts, setParts] = useState(product ? product.decimals === 3 : false);
  const [counted, setCounted] = useState(product?.trackStock ?? true);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const again = pressedSecond(event);
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '');
    const body = {
      name: text('name'), spec: text('spec'), unit: ownUnit ? text('ownUnit') : unit, partAmounts: parts,
      price: text('price'), trackStock: counted, alertAt: counted ? text('alertAt') : '',
      ...(product ? { version: product.version } : { requestId, inStore: counted ? text('inStore') : '' }),
    };
    setBusy(true);
    setError('');
    setFields({});
    try {
      const result = product
        ? (await api(`${path}/${product.id}`, 'PATCH', body), { id: product.id })
        : await api<{ id: string }>(path, 'POST', body);
      onSaved({ id: result.id, again, name: body.spec ? `${body.name}, ${body.spec}` : body.name });
    } catch (e) {
      const problem = asApiError(e);
      setFields(problem.fields);
      setError(problem.message);
    }
    setBusy(false);
  }

  return (
    <Form onSubmit={submit} busy={busy} button={product ? 'Save changes' : 'Save product'} busyText="Saving…"
      second={product ? undefined : 'Save and add another'}>
      <section className="card">
        <h2>What is it?</h2>
        <Field label="Product name" name="name" maxLength={120} required autoComplete="off" defaultValue={product?.name}
          placeholder="e.g. EPS panel" error={fields.name} />
        <Field label="Size or type (optional)" name="spec" maxLength={120} autoComplete="off" defaultValue={product?.spec}
          placeholder="e.g. 50mm, or Dangote 50kg" error={fields.spec} />
        <fieldset className="chips units">
          <legend>Sold by the</legend>
          {UNITS.map((u) => (
            <label key={u} className={!ownUnit && unit === u ? 'chip on' : 'chip'}>
              <input type="radio" name="unitChoice" checked={!ownUnit && unit === u} onChange={() => { setUnit(u); setOwnUnit(false); }} />{u}
            </label>
          ))}
          <label className={ownUnit ? 'chip on' : 'chip'}>
            <input type="radio" name="unitChoice" checked={ownUnit} onChange={() => setOwnUnit(true)} />Other
          </label>
        </fieldset>
        {ownUnit && <Field label="Your unit" name="ownUnit" maxLength={30} required autoComplete="off" defaultValue={UNITS.includes(unit) ? '' : unit}
          placeholder="e.g. bundle" error={fields.unit} />}
        {!ownUnit && fields.unit && <p className="field-error">{fields.unit}</p>}
        <Field label={`Price for one ${ownUnit ? 'unit' : unit} (₦)`} name="price" inputMode="decimal" required autoComplete="off"
          defaultValue={product ? moneyBox(product.priceKobo) : ''} placeholder="e.g. 21,000" error={fields.price}
          hint={product ? 'A new price only affects new orders.' : undefined} />
        <Tick label="Allow part amounts" hint="For things like 2.5 tonnes of sand. Leave off for pieces and bags."
          checked={parts} onChange={(e) => setParts(e.target.checked)} />
        {fields.partAmounts && <p className="field-error">{fields.partAmounts}</p>}
      </section>
      <section className="card">
        <h2>Stock</h2>
        <Tick label="Count this product" hint="Turn off if you make it to order, so it has no stock."
          checked={counted} onChange={(e) => setCounted(e.target.checked)} />
        {counted && (
          <>
            {!product && <Field label="How many are in store now?" name="inStore" inputMode="decimal" autoComplete="off"
              placeholder="0" error={fields.inStore} hint="Leave empty if none." />}
            <Field label="Remind me when stock drops to (optional)" name="alertAt" inputMode="decimal" autoComplete="off"
              defaultValue={product?.alertAt ? product.alertAt.replace(/\.?0+$/, '') : ''} placeholder="e.g. 15" error={fields.alertAt}
              hint="When the count gets there, you and your managers get a message in the bell." />
          </>
        )}
        {product && counted && <p className="hint">To change how many are in store, use “Add new stock” or “Correct stock”, so history shows why.</p>}
      </section>
      <Alert>{error}</Alert>
    </Form>
  );
}
