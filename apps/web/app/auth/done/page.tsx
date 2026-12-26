'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthPage, Loading } from '@/components/ui';
import { asApiError, login, nextPage } from '@/lib/client';

/** Google sends people back here. Finish signing in, then carry on where they were going. */
export default function AuthDonePage() {
  const router = useRouter();
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('error')) {
      // Email links that are too old come back as an error too, not only a cancelled Google sign-in.
      const code = params.get('error_code') ?? '';
      setProblem(code === 'otp_expired' ? 'That link has expired or was already used. Log in, or ask for a new link.'
        : params.get('error') === 'access_denied' && !code ? 'Google sign-in was cancelled. You can try again, or use your email instead.'
        : 'We could not sign you in. Please try again.');
      return;
    }
    void (async () => {
      // The login library swaps the one-time code for a session on its own; wait for it.
      const code = params.get('code');
      let session = (await login().getSession()).data.session;
      if (!session && code) {
        const swapped = await login().exchangeCodeForSession(code);
        session = swapped.data.session;
      }
      if (!session) {
        setProblem('That sign-in link has expired or was already used. Please try again.');
        return;
      }
      try {
        router.replace(await nextPage());
      } catch (e) {
        setProblem(asApiError(e).message);
      }
    })();
  }, [router]);

  return (
    <AuthPage title={problem ? 'Sign-in did not finish' : 'Signing you in'} lead={problem || undefined}>
      {problem ? <Link className="button" href="/login">Back to log in</Link> : <Loading />}
    </AuthPage>
  );
}
