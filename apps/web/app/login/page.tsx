'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, AuthPage, Field, Form, GoogleButton } from '@/components/ui';
import { APP_NAME } from '@/components/ui';
import { asApiError, login, loginError, nextPage, withGoogle } from '@/lib/client';

export default function LoginPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const result = await login().signInWithPassword({ email: String(form.get('email')).trim(), password: String(form.get('password')) });
    if (result.error) {
      setError(loginError(result.error));
      return setBusy(false);
    }
    try {
      router.replace(await nextPage());
    } catch (e) {
      setError(asApiError(e).message);
      setBusy(false);
    }
  }

  return (
    <AuthPage title="Welcome back" lead="Log in to your company.">
      <GoogleButton label="Continue with Google" divider="or log in with email" onClick={withGoogle} />
      <Form onSubmit={submit} busy={busy} button="Log in" busyText="Logging in…">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Link className="small forgot" href="/forgot">Forgot your password?</Link>
        <Alert>{error}</Alert>
      </Form>
      <p className="center muted">New to {APP_NAME}? <Link href="/signup">Create your company</Link></p>
      <p className="center small muted legal-links"><Link href="/terms">Terms</Link> · <Link href="/privacy">Privacy</Link></p>
    </AuthPage>
  );
}
