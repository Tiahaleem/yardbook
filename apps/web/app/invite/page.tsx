'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, AuthPage, Field, Form, GoogleButton, Loading } from '@/components/ui';
import { api, asApiError, login, loginError, recall, remember, roleHelp, roleName, withGoogle, type ApiError, type Role } from '@/lib/client';

interface Invite { companyName: string; name: string; role: Role; email: string; state: 'OPEN' | 'USED' | 'CANCELLED' | 'EXPIRED' }
const closed = {
  USED: 'This link has already been used. If you used it, just log in.',
  CANCELLED: 'This link was cancelled. Ask the owner for a new one.',
  EXPIRED: 'This link is too old. Ask the owner for a new one.',
};

export default function InvitePage() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [invite, setInvite] = useState<Invite>();
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  const [hasAccount, setHasAccount] = useState(false);
  const [problem, setProblem] = useState<ApiError>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    // The secret sits after "#", so it never reaches web server logs. Take it out of the address bar too.
    const secret = window.location.hash.slice(1) || recall('invite') || '';
    if (window.location.hash) window.history.replaceState(null, '', '/invite');
    if (secret) remember('invite', secret);
    setToken(secret);
    void (async () => {
      const email = (await login().getSession()).data.session?.user.email ?? null;
      setSignedInAs(email);
      try {
        const found = await api<Invite>('/invitations/preview', 'POST', { token: secret });
        if (found.state !== 'OPEN') remember('invite', null);
        setInvite(found);
      } catch (e) {
        const failed = asApiError(e);
        if (failed.status >= 400) remember('invite', null);
        setProblem(failed);
      }
    })();
  }, []);

  async function join(event?: FormEvent<HTMLFormElement>) {
    const password = event ? String(new FormData(event.currentTarget).get('password')) : '';
    setError('');
    if (event && !hasAccount && password.length < 10) return setError('Use at least 10 characters for your password.');
    setBusy(true);
    try {
      if (event && invite) {
        const details = { email: invite.email, password };
        const result = hasAccount ? await login().signInWithPassword(details) : await login().signUp(details);
        if (result.error) {
          if (['user_already_exists', 'email_exists'].includes(result.error.code ?? '')) setHasAccount(true);
          setError(loginError(result.error));
          return setBusy(false);
        }
        if (!result.data.session) return setConfirm(true);
        setSignedInAs(invite.email);
      }
      const { companyId } = await api<{ companyId: string }>('/invitations/accept', 'POST', { token });
      remember('invite', null);
      router.replace(`/c/${companyId}`);
    } catch (e) {
      setError(asApiError(e).message);
      setBusy(false);
    }
  }

  if (problem) return <AuthPage title="This link did not work" lead={problem.status === 422 ? 'The link is not complete. Copy all of it and try again.' : problem.message} />;
  if (!invite) return <AuthPage title="Join a company"><Loading /></AuthPage>;
  if (invite.state !== 'OPEN') return <AuthPage title="This link is closed" lead={closed[invite.state]}><a className="button" href="/login">Log in</a></AuthPage>;
  if (confirm) return <AuthPage title="Check your email" lead={`We sent an email to ${invite.email}. Open it, tap the link, then log in on this device to finish joining.`}><a className="button" href="/login">Log in</a></AuthPage>;

  const otherPerson = signedInAs !== null && signedInAs.toLowerCase() !== invite.email;
  return (
    <AuthPage title={`Join ${invite.companyName}`} lead={`Hello ${invite.name}. You are joining as ${roleName[invite.role].toLowerCase()}.`}>
      <p className="note">{roleHelp[invite.role]}</p>
      {otherPerson ? (
        <div className="stack">
          <Alert>You are logged in as {signedInAs}, but this link is for {invite.email}.</Alert>
          <button className="button" onClick={async () => { await login().signOut(); setSignedInAs(null); }}>Log out and continue</button>
        </div>
      ) : signedInAs ? (
        <div className="stack">
          <Alert>{error}</Alert>
          <button className="button" disabled={busy} onClick={() => void join()}>{busy ? 'Joining…' : 'Join now'}</button>
        </div>
      ) : (
        <>
          {invite.email.endsWith('@gmail.com') || invite.email.endsWith('@googlemail.com') ? (
            <GoogleButton label="Join with Google" divider="or use a password" onClick={withGoogle} />
          ) : null}
          <Form onSubmit={join} busy={busy} button={hasAccount ? 'Log in and join' : 'Join now'} busyText="Joining…">
            <Field label="Email" name="email" type="email" autoComplete="username" value={invite.email} readOnly hint="The owner chose this. You will log in with it." />
            <Field key={String(hasAccount)} label={hasAccount ? 'Your password' : 'Choose a password'} name="password" type="password"
              autoComplete={hasAccount ? 'current-password' : 'new-password'} hint={hasAccount ? undefined : 'At least 10 characters. Do not tell anyone, even the owner.'} required />
            <Alert>{error}</Alert>
          </Form>
          <button className="text-button" type="button" onClick={() => { setHasAccount(!hasAccount); setError(''); }}>
            {hasAccount ? 'I do not have an account yet' : 'I already have an account'}
          </button>
        </>
      )}
    </AuthPage>
  );
}
