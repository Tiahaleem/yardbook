'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Field, Form, RolePicker, ShareLink } from '@/components/ui';
import { api, asApiError, type Role } from '@/lib/client';

export default function AddStaffPage() {
  const { company, me, plan, refresh } = useCompany();
  const [role, setRole] = useState<Role>('SALES');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsPlan, setNeedsPlan] = useState(false);
  const [sent, setSent] = useState<{ token: string; name: string }>();

  if (me.role !== 'OWNER') return <p className="note">Only the owner can add staff.</p>;

  async function submit(event: FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name')).trim();
    setBusy(true);
    setError('');
    setFields({});
    try {
      const { token } = await api<{ token: string }>(`/companies/${company.id}/invitations`, 'POST', { name, email: form.get('email'), role });
      setSent({ token, name });
      void refresh();
    } catch (e) {
      const problem = asApiError(e);
      setFields(problem.fields);
      setError(problem.message);
      if (problem.code === 'STAFF_LIMIT' || problem.code === 'PLAN_ENDED') { setNeedsPlan(true); void refresh(); }
    }
    setBusy(false);
  }

  const full = plan.status === 'ENDED' || (plan.staffLimit !== null && plan.staffUsed >= plan.staffLimit);

  if (sent) {
    return (
      <div className="stack narrow">
        <h1>Send {sent.name} the link</h1>
        <ShareLink token={sent.token} name={sent.name} company={company.name} />
        <Link className="center" href={`/c/${company.id}/staff`}>Done</Link>
      </div>
    );
  }

  if (plan.practice) {
    return (
      <div className="stack narrow">
        <h1>Add staff</h1>
        <p className="note">A practice company is just for you, so it cannot have staff. Add your staff in your real company. <Link href="/companies?choose&real">Go to my company</Link></p>
      </div>
    );
  }

  return (
    <div className="stack narrow">
      <h1>Add staff</h1>
      {(full || needsPlan) && role !== 'OWNER' && (
        <p className="note">
          {plan.status === 'ENDED' ? 'Your plan has ended, so new staff wait until you pay again.'
            : `Your plan allows ${plan.staffLimit} staff and you have ${plan.staffUsed}. You can still add another owner, or move up to a bigger plan.`}
          {' '}<Link href={`/c/${company.id}/settings/billing`}>See plans</Link>
        </p>
      )}
      <Form onSubmit={submit} busy={busy} button="Make their link" busyText="Making the link…">
        <Field label="Their name" name="name" maxLength={120} autoComplete="off" required error={fields.name} />
        <Field label="Their email" name="email" type="email" autoComplete="off" required error={fields.email} />
        <RolePicker value={role} onChange={setRole} />
        <p className="note">They get a link that works once and choose their own password. You never need to know it.</p>
        <Alert>{error}</Alert>
      </Form>
      <Link className="center" href={`/c/${company.id}/staff`}>Cancel</Link>
    </div>
  );
}
