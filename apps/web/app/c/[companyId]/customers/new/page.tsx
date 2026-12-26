'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Field, Form, Tick } from '@/components/ui';
import { newRequestId } from '@/lib/catalogue';
import { api, asApiError } from '@/lib/client';

export default function NewCustomerPage() {
  const { company, me, refresh } = useCompany();
  const router = useRouter();
  const [requestId] = useState(newRequestId);
  const [contact, setContact] = useState('');
  const [sameReceiver, setSameReceiver] = useState(true);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '');
    setBusy(true);
    setError('');
    setFields({});
    try {
      const { id } = await api<{ id: string }>(`/companies/${company.id}/customers`, 'POST', {
        requestId, name: text('name'), contactName: text('contactName'), phone: text('phone'), email: text('email'),
        address: text('address'), landmark: text('landmark'), receiverIsContact: sameReceiver,
        receiverName: text('receiverName'), receiverPhone: text('receiverPhone'),
        ...(me.role === 'OWNER' ? { creditLimit: text('creditLimit') || '0' } : {}),
      });
      void refresh();
      router.push(`/c/${company.id}/customers/${id}`);
      return;
    } catch (e) {
      const problem = asApiError(e);
      setFields(problem.fields);
      setError(problem.message);
    }
    setBusy(false);
  }

  return (
    <div className="stack narrow">
      <Link href={`/c/${company.id}/customers`}>← Back to customers</Link>
      <div><h1>New customer</h1><p className="lead">You only fill this in once.</p></div>
      <Form onSubmit={submit} busy={busy} button="Save customer" busyText="Saving…">
        <section className="card">
          <Field label="Company or person’s name" name="name" maxLength={120} required autoComplete="off" placeholder="e.g. Bolu Builders" error={fields.name} />
          <Field label="Who do we talk to? (optional)" name="contactName" maxLength={120} autoComplete="off" placeholder="e.g. Mr Bolu"
            value={contact} onChange={(e) => setContact(e.target.value)} error={fields.contactName} />
          <Field label="Phone number" name="phone" type="tel" required autoComplete="off" placeholder="e.g. 0803 123 4567" error={fields.phone} />
          <Field label="Email (optional)" name="email" type="email" autoComplete="off" error={fields.email} />
        </section>
        <section className="card">
          <h2>Where do we deliver?</h2>
          <Field label="Address" name="address" maxLength={300} required autoComplete="off" placeholder="e.g. Plot 7, Admiralty Way, Lekki" error={fields.address} />
          <Field label="Landmark or directions (optional)" name="landmark" maxLength={200} autoComplete="off" placeholder="e.g. Use the east gate" error={fields.landmark} />
          <Tick label={`${contact.trim() || 'The same person'} will also receive the goods`} checked={sameReceiver}
            onChange={(e) => setSameReceiver(e.target.checked)} />
          {!sameReceiver && (
            <>
              <Field label="Who receives the goods?" name="receiverName" maxLength={120} required autoComplete="off" placeholder="e.g. Sade, storekeeper" error={fields.receiverName} />
              <Field label="Their phone number" name="receiverPhone" type="tel" required autoComplete="off" error={fields.receiverPhone} />
            </>
          )}
          <p className="hint">You can add more delivery places later, for customers with many sites.</p>
        </section>
        {me.role === 'OWNER' ? (
          <section className="card">
            <h2>Credit</h2>
            <Field label="Credit limit (₦)" name="creditLimit" inputMode="decimal" autoComplete="off" placeholder="0" error={fields.creditLimit}
              hint="How much they can owe at once. Leave at 0 if they pay first." />
          </section>
        ) : <p className="note">Pays first, no credit. The owner can set a credit limit later.</p>}
        <Alert>{error}</Alert>
      </Form>
    </div>
  );
}
