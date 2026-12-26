'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { asApiError, googleName, isDemo, login, loginError, nextPage, recall, remember, withGoogle } from '@/lib/client';
import { Alert, Field, Form, GoogleButton } from './ui';

export function CompanyForm({ needsAccount = false }: { needsAccount?: boolean }) {
  const router = useRouter();
  const requestId = useRef<string>(undefined);
  const accountMade = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [confirmEmail, setConfirmEmail] = useState('');
  const [yourName, setYourName] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  // Someone who came back from Google already has their name filled in.
  useEffect(() => { if (!needsAccount) void googleName().then((name) => setYourName((now) => now || name)); }, [needsAccount]);

  /** If they typed the company details before pressing Google, keep them for when Google sends them back. */
  async function google() {
    const form = formRef.current ? new FormData(formRef.current) : undefined;
    const text = (key: string) => String(form?.get(key) ?? '').trim();
    if (text('name') && text('yourName') && text('phone')) {
      requestId.current ??= crypto.randomUUID();
      remember('company', JSON.stringify({ requestId: requestId.current, name: text('name'), phone: text('phone'), yourName: text('yourName') }));
    }
    await withGoogle();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '').trim();
    const password = String(form.get('password') ?? '');
    setError('');
    setFields({});
    if (needsAccount && !accountMade.current && password.length < 10) {
      return setFields({ password: 'Use at least 10 characters.' });
    }
    setBusy(true);
    // The same id is used if the person taps again, so they never get two companies.
    requestId.current ??= crypto.randomUUID();
    remember('company', JSON.stringify({ requestId: requestId.current, name: text('name'), phone: text('phone'), yourName: text('yourName') }));
    try {
      if (needsAccount && !accountMade.current) {
        const result = await login().signUp({ email: text('email'), password, options: { emailRedirectTo: `${window.location.origin}/auth/done` } });
        if (result.error) {
          remember('company', null);
          setError(loginError(result.error));
          return setBusy(false);
        }
        accountMade.current = true;
        if (!result.data.session) return setConfirmEmail(text('email'));
      }
      const invite = recall('invite');
      if (invite) remember('invite', null);
      router.replace(await nextPage());
    } catch (e) {
      const problem = asApiError(e);
      if (problem.status === 401) return router.replace('/login');
      setFields(problem.fields);
      setError(problem.message);
      setBusy(false);
    }
  }

  if (confirmEmail) {
    return <>
      <p className="good" role="status">Almost done. We sent an email to <b>{confirmEmail}</b>. Open it and tap the link to finish. Your company details are kept on this device.</p>
      {isDemo && <p className="note">This is the demo, so no real email is sent. <a href="/demo-login/mail" target="_blank" rel="noreferrer">Open the practice mailbox</a></p>}
    </>;
  }

  return (
    <>
      {needsAccount && <GoogleButton label="Sign up with Google" divider="or sign up with email" onClick={google} />}
      <Form ref={formRef} onSubmit={submit} busy={busy} button="Create my company" busyText="Creating…">
        <Field label="Company name" name="name" autoComplete="organization" maxLength={120} required error={fields.name} placeholder="e.g. GreenFoam Panels" />
        <div className="two">
          <Field label="Your name" name="yourName" autoComplete="name" maxLength={120} required error={fields.yourName}
            value={yourName} onChange={(e) => setYourName(e.target.value)} />
          <Field label="Phone number" name="phone" type="tel" autoComplete="tel" maxLength={32} required error={fields.phone} placeholder="0803 000 0000" />
        </div>
        {needsAccount && <>
          <Field label="Email" name="email" type="email" autoComplete="email" hint="You will log in with this." required />
          <Field label="Choose a password" name="password" type="password" autoComplete="new-password" hint="At least 10 characters." required error={fields.password} />
        </>}
        <Alert>{error}</Alert>
        <p className="small muted agree">By creating your company you agree to our <Link href="/terms" target="_blank">Terms of Service</Link> and <Link href="/privacy" target="_blank">Privacy Policy</Link>. Your 14-day free trial starts today; no card needed.</p>
      </Form>
      {needsAccount && <p className="center muted">Already have an account? <Link href="/login">Log in</Link></p>}
    </>
  );
}
