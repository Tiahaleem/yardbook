'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Alert, AuthPage, Field, Form } from '@/components/ui';
import { isDemo, loginError, sendReset } from '@/lib/client';

export default function ForgotPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    if (!email.includes('@')) return setError('Enter the email you log in with.');
    setBusy(true);
    setError('');
    const { error: problem } = await sendReset(email);
    setBusy(false);
    if (problem) return setError(loginError(problem));
    setSent(email);
  }

  return (
    <AuthPage title={sent ? 'Check your email' : 'Forgot your password?'}
      lead={sent ? undefined : 'Enter the email you log in with. We will send you a link to choose a new password.'}>
      {sent ? (
        <div className="stack">
          <p className="good" role="status">If <b>{sent}</b> has an account, we have sent it a link. Open it on this device to choose a new password. It can take a minute to arrive; check spam too.</p>
          {isDemo && <p className="note">This is the demo, so no real email is sent. <a href="/demo-login/mail" target="_blank" rel="noreferrer">Open the practice mailbox</a></p>}
          <button type="button" className="button second" onClick={() => setSent('')}>Use a different email</button>
        </div>
      ) : (
        <Form onSubmit={submit} busy={busy} button="Send me a link" busyText="Sending…">
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <Alert>{error}</Alert>
        </Form>
      )}
      <p className="center muted"><Link href="/login">Back to log in</Link></p>
    </AuthPage>
  );
}
