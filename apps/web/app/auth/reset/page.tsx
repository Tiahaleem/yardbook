'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, AuthPage, Field, Form, Loading } from '@/components/ui';
import { login, loginError, nextPage } from '@/lib/client';

/** The link in the "reset your password" email opens here. */
export default function ResetPage() {
  const router = useRouter();
  const [ready, setReady] = useState<'checking' | 'yes' | 'no'>('checking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    void (async () => {
      if (params.get('error')) return setReady('no');
      // The login library swaps the one-time code in the link for a session on its own; wait for it.
      let session = (await login().getSession()).data.session;
      const code = params.get('code');
      if (!session && code) session = (await login().exchangeCodeForSession(code)).data.session;
      setReady(session ? 'yes' : 'no');
    })();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    if (password.length < 10) return setFields({ password: 'Use at least 10 characters.' });
    if (password !== String(form.get('again') ?? '')) return setFields({ again: 'The two passwords are not the same.' });
    setFields({});
    setBusy(true);
    setError('');
    const { error: problem } = await login().updateUser({ password });
    if (problem) {
      setError(loginError(problem));
      return setBusy(false);
    }
    router.replace(await nextPage().catch(() => '/companies'));
  }

  if (ready === 'checking') return <AuthPage title="Checking your link"><Loading /></AuthPage>;
  if (ready === 'no') {
    return (
      <AuthPage title="This link has expired" lead="Reset links work once, for a short time, on the device where you asked for them.">
        <Link className="button" href="/forgot">Send me a new link</Link>
        <p className="center muted"><Link href="/login">Back to log in</Link></p>
      </AuthPage>
    );
  }
  return (
    <AuthPage title="Choose a new password" lead="After this, you are logged in with your new password.">
      <Form onSubmit={submit} busy={busy} button="Save my new password" busyText="Saving…">
        <Field label="New password" name="password" type="password" autoComplete="new-password" hint="At least 10 characters." required error={fields.password} />
        <Field label="Type it again" name="again" type="password" autoComplete="new-password" required error={fields.again} />
        <Alert>{error}</Alert>
      </Form>
    </AuthPage>
  );
}
