'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Field, Form, Tick } from '@/components/ui';
import { api, asApiError } from '@/lib/client';
import { HowTo } from '@/components/help';

const percent = (bp: number | null) => (bp === null ? '' : String(bp / 100));

export default function SettingsPage() {
  const { company, settings, me, refresh, plan, board } = useCompany();
  const [values, setValues] = useState({
    name: company.name, phone: company.phone, address: company.address ?? '',
    vatOn: settings.vatOn, vatRateBp: percent(settings.vatRateBp), discountLimitBp: percent(settings.discountLimitBp),
    creditApproval: settings.creditApproval, payDays: String(settings.payDays),
    rcNumber: company.rcNumber ?? '', tin: company.tin ?? '', bankName: company.bankName ?? '', accountName: company.accountName ?? '',
    accountNumber: company.accountNumber ?? '', invoiceNote: company.invoiceNote ?? '', orderPrefix: company.orderPrefix,
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof values>) => { setValues((v) => ({ ...v, ...patch })); setSaved(false); };

  if (me.role !== 'OWNER') {
    return <section className="card narrow"><h1>Settings</h1><p className="muted">Only the owner can see and change settings.</p></section>;
  }

  return (
    <>
      <div className="page-top">
        <div><h1>Settings</h1><p className="lead">Only you, the owner, can change these. Every change is written in History.</p>
          <HowTo topic="settings" label="How do I change settings?" /></div>
      </div>
      <Form busy={busy} button="Save changes" busyText="Saving…" onSubmit={async () => {
        setBusy(true);
        setProblem('');
        setFields({});
        try {
          const days = values.payDays.trim();
          await api(`/companies/${company.id}/settings`, 'PATCH', { ...values, vatRateBp: values.vatRateBp.trim() || '0',
            payDays: /^\d{1,3}$/.test(days) ? Number(days) : -1 });
          await refresh();
          setSaved(true);
        } catch (e) {
          const err = asApiError(e);
          setProblem(err.message);
          setFields(err.fields);
        }
        setBusy(false);
      }}>
        <div className="settings-grid">
          <section className="card">
            <h2>Company</h2>
            <Field label="Company name" value={values.name} error={fields.name} onChange={(e) => set({ name: e.target.value })} />
            <Field label="Phone number" type="tel" value={values.phone} error={fields.phone} onChange={(e) => set({ phone: e.target.value })} />
            <Field label="Store address (optional)" value={values.address} error={fields.address} hint="Shown on invoices and delivery notes."
              onChange={(e) => set({ address: e.target.value })} />
          </section>

          <section className="card">
            <h2>Money and VAT</h2>
            <Tick label="Charge VAT" hint="Added to products and shown on its own line. Transport is not taxed. Changing this only affects new orders."
              checked={values.vatOn} onChange={(e) => set({ vatOn: e.target.checked })} />
            {values.vatOn && (
              <Field label="VAT rate (%)" inputMode="decimal" value={values.vatRateBp} error={fields.vatRateBp}
                hint="Check the current rate with your accountant." onChange={(e) => set({ vatRateBp: e.target.value })} />
            )}
          </section>

          <section className="card">
            <h2>Approvals and credit</h2>
            <Field label="Discounts need your approval above (%)" inputMode="decimal" value={values.discountLimitBp} error={fields.discountLimitBp}
              hint="Counts both lower prices and the discount box. Leave empty if discounts never need you." placeholder="No limit"
              onChange={(e) => set({ discountLimitBp: e.target.value })} />
            <Tick label="Orders over a customer’s credit limit wait for your approval"
              hint="Customers with no credit (“pays first”) never wait. Their goods leave after they pay."
              checked={values.creditApproval} onChange={(e) => set({ creditApproval: e.target.checked })} />
            <Field label="Normal time to pay (days)" inputMode="numeric" value={values.payDays} error={fields.payDays}
              hint="Used to work out when an order on credit is due." onChange={(e) => set({ payDays: e.target.value })} />
          </section>

          <section className="card">
            <h2>Invoices</h2>
            <Field label="Letters at the start of order numbers" value={values.orderPrefix} error={fields.orderPrefix} maxLength={4}
              autoCapitalize="characters" className="letters"
              hint={`2 to 4 letters. Orders will show as ${(values.orderPrefix.trim().toUpperCase() || company.orderPrefix)}-1042. The numbers stay the same.`}
              onChange={(e) => set({ orderPrefix: e.target.value.replace(/[^a-z]/gi, '').toUpperCase() })} />
            <div className="two">
              <Field label="RC number (optional)" value={values.rcNumber} error={fields.rcNumber} onChange={(e) => set({ rcNumber: e.target.value })} />
              <Field label="TIN (optional)" value={values.tin} error={fields.tin} onChange={(e) => set({ tin: e.target.value })} />
            </div>
            <Field label="Note at the bottom of invoices (optional)" value={values.invoiceNote} error={fields.invoiceNote} maxLength={300}
              placeholder="For example: goods once delivered in good condition cannot be returned" onChange={(e) => set({ invoiceNote: e.target.value })} />
          </section>

          <section className="card">
            <h2>Bank account for payments</h2>
            <p className="muted small">Shown on invoices, so customers know where to pay.</p>
            <Field label="Bank" value={values.bankName} error={fields.bankName} placeholder="For example: GTBank" onChange={(e) => set({ bankName: e.target.value })} />
            <Field label="Account name" value={values.accountName} error={fields.accountName} onChange={(e) => set({ accountName: e.target.value })} />
            <Field label="Account number" inputMode="numeric" value={values.accountNumber} error={fields.accountNumber} onChange={(e) => set({ accountNumber: e.target.value })} />
          </section>

          <section className="card">
            <h2>Order board</h2>
            <p className="small">{board.on ? 'On. Orders move through your stages as the work gets done.' : 'Off. Turn it on if your orders go through steps, like production and dispatch.'}</p>
            <Link className="button soft" href={`/c/${company.id}/board/setup`}>{board.on ? 'Stages and teams' : 'Set up the order board'}</Link>
          </section>

          <section className="card">
            <h2>Plan and billing</h2>
            <p className="small">{plan.status === 'ACTIVE' ? `${plan.plan?.[0]}${plan.plan?.slice(1).toLowerCase()} plan, paid until ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(plan.paidUntil!))}.`
              : plan.status === 'TRIAL' ? `Free trial: ${plan.daysLeft} ${plan.daysLeft === 1 ? 'day' : 'days'} left.` : 'Your plan has ended.'}</p>
            <Link className="button soft" href={`/c/${company.id}/settings/billing`}>{plan.status === 'ACTIVE' ? 'See your plan and payments' : 'Choose a plan'}</Link>
          </section>
        </div>
        <Alert>{problem}</Alert>
        {saved && <p className="good" role="status">Settings saved.</p>}
      </Form>
    </>
  );
}
