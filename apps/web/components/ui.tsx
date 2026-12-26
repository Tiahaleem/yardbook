'use client';
import { useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react';
import { roleHelp, roleName, type ApiError, type Role } from '@/lib/client';

import { APP_NAME } from '@/lib/brand';
export { APP_NAME };

/** The Yardbook logo: a book spine holding stacked slabs. `onDark` lightens the tile so it shows on the navy menu. */
export const Mark = ({ size = 32, onDark = false }: { size?: number; onDark?: boolean }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 120 120" className="mark">
    <rect width="120" height="120" rx="28" fill={onDark ? '#22337A' : '#0E1A4D'} />
    <rect x="22" y="30" width="9" height="60" rx="3" fill="#fff" />
    <rect x="35" y="30" width="62" height="16" rx="4" fill="#C8F25A" />
    <rect x="35" y="52" width="56" height="16" rx="4" fill="#8FA8F5" />
    <rect x="35" y="74" width="62" height="16" rx="4" fill="#2F5BEA" />
  </svg>
);
/** Logo and name. On the navy menu by default; `dark` text for light pages. */
export const Brand = ({ dark = false }: { dark?: boolean }) => (
  <span className={dark ? 'brand dark' : 'brand'}><Mark onDark={!dark} /><span>Yard<span className="brand-book">book</span></span></span>
);

const CheckMark = () => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C8F25A" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
);

/** Log in, sign up and invite pages: the product on the left (laptop only), the form on the right. */
export function AuthPage({ title, lead, side = 'login', children }:
  { title: string; lead?: ReactNode; side?: 'login' | 'signup'; children?: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <Brand />
        {side === 'signup' ? (
          <>
            <h2>Run your building materials business from one screen.</h2>
            <p>Polystyrene, cement, blocks, sand, roofing or anything you sell. Set it up once, then let your staff take orders.</p>
            <ol className="auth-steps">
              <li><span>1</span><div><b>Add your products and prices</b><small>With how many you have in store</small></div></li>
              <li><span>2</span><div><b>Save your customers</b><small>Pick them from a list when you take an order</small></div></li>
              <li><span>3</span><div><b>Take orders and track payments</b><small>See who has paid, who owes and what is running low</small></div></li>
            </ol>
          </>
        ) : (
          <>
            <h2>Know what you sold, what you are owed and what is in store.</h2>
            <p>One place for your orders, payments, stock and customers. Built for companies that sell building materials.</p>
          </>
        )}
        <ul className="auth-points">
          <li><CheckMark />Your records stay private</li>
          <li><CheckMark />Works on phone and laptop</li>
          <li><CheckMark />Each staff member has their own login</li>
        </ul>
      </aside>
      <main className="auth-main">
        <div className="auth-phone-brand"><Brand dark /></div>
        <div className="auth-form">
          <div><h1>{title}</h1>{lead && <p className="lead">{lead}</p>}</div>
          {children}
        </div>
      </main>
    </div>
  );
}

/** Simple centred pages, such as choosing a company. */
export function PublicPage({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="public">
      <header className="public-top"><Brand dark /></header>
      <main className="public-body">
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
        {children}
      </main>
    </div>
  );
}

const GoogleG = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 48 48">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 7.2-10.4 7.2-17.6z" />
    <path fill="#FBBC05" d="M10.5 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-8-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z" />
  </svg>
);

/** "Continue with Google", then a line saying the email way is below. */
export function GoogleButton({ label, onClick, divider }: { label: string; onClick: () => Promise<void> | void; divider: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <button type="button" className="button google" disabled={busy} onClick={async () => {
        setBusy(true);
        setError('');
        try { await onClick(); } catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); setBusy(false); }
      }}><GoogleG />{busy ? 'Opening Google…' : label}</button>
      <Alert>{error}</Alert>
      <div className="or">{divider}</div>
    </>
  );
}

export function Field({ label, hint, error, type, ...input }:
  { label: string; hint?: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const box = <input id={id} aria-invalid={error ? true : undefined} type={type === 'password' && shown ? 'text' : type}
    aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} {...input} />;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {type === 'password' ? (
        <div className="password">
          {box}
          <button type="button" aria-controls={id} aria-label={shown ? 'Hide password' : 'Show password'}
            onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
        </div>
      ) : box}
      {error ? <span className="field-error" id={`${id}-e`}>{error}</span>
        : hint && <span className="hint" id={`${id}-h`}>{hint}</span>}
    </div>
  );
}

export function Choice({ label, hint, error, children, ...select }:
  { label: string; hint?: string; error?: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} {...select}>{children}</select>
      {error ? <span className="field-error" id={`${id}-e`}>{error}</span>
        : hint && <span className="hint" id={`${id}-h`}>{hint}</span>}
    </div>
  );
}

/** A tick box with a line of help under it. */
export function Tick({ label, hint, ...input }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="tick">
      <input type="checkbox" {...input} />
      <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
    </label>
  );
}

/** True when the person pressed the form's second button ("Save and add another"). */
export const pressedSecond = (e: FormEvent<HTMLFormElement>) =>
  ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'again';

/**
 * Every form uses this. The button stays off until the page is ready, and the form never
 * falls back to the browser's own sending, which would put a password in the web address.
 */
export function Form({ onSubmit, busy, button, busyText, second, children, ref }:
  { onSubmit: (e: FormEvent<HTMLFormElement>) => void; busy: boolean; button: string; busyText: string; second?: string; children: ReactNode;
    ref?: Ref<HTMLFormElement> }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <form ref={ref} method="post" onSubmit={(e) => { e.preventDefault(); if (!busy) onSubmit(e); }}>
      {children}
      <button className="button" disabled={!ready || busy}>{busy ? busyText : button}</button>
      {second && <button className="button second" name="then" value="again" disabled={!ready || busy}>{second}</button>}
    </form>
  );
}

/** Says what went wrong, out loud for screen readers too. */
export const Alert = ({ children }: { children?: ReactNode }) => (
  <div role="alert">{children && <p className="alert">{children}</p>}</div>
);

/** While a page waits for its records: nothing for a quarter second (most loads finish by then), then the logo. */
export function Loading({ error, retry }: { error?: ApiError; retry?: () => void }) {
  const [show, setShow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShow(true), 250); return () => clearTimeout(t); }, []);
  if (!error) {
    return (
      <div className="logo-wait" role="status">
        {show && <><span className="logo-pulse"><Mark size={64} /></span><span className="visually-hidden">Loading…</span></>}
      </div>
    );
  }
  return <div className="card"><p>{error.message}</p>{retry && <button className="button second" onClick={retry}>Try again</button>}</div>;
}

export function RolePicker({ value, onChange }: { value: Role; onChange: (r: Role) => void }) {
  return (
    <fieldset className="roles">
      <legend>What can they do?</legend>
      {(['SALES', 'MANAGER', 'OWNER'] as const).map((role) => (
        <label key={role} className={value === role ? 'role on' : 'role'}>
          <input type="radio" name="role" value={role} checked={value === role} onChange={() => onChange(role)} />
          <span><b>{roleName[role]}</b><small>{roleHelp[role]}</small></span>
        </label>
      ))}
    </fieldset>
  );
}

export function Dialog({ title, onClose, children, className }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose} className={className}>
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}

/** Shows a one-time staff link. It cannot be shown again, only replaced. */
export function ShareLink({ token, name, company }: { token: string; name: string; company: string }) {
  const [copied, setCopied] = useState('');
  const link = `${window.location.origin}/invite#${token}`;
  const message = `Hello ${name}, use this link to join ${company} on ${APP_NAME}. It works once and ends in 7 days: ${link}`;
  return (
    <div className="stack">
      <p>Send this link to {name}. Only their email can use it, and it works once. For safety, we cannot show it again after you leave this page.</p>
      <input className="link-box" readOnly aria-label="Link to send" value={link} onFocus={(e) => e.target.select()} />
      <a className="button" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(message)}`}>Share on WhatsApp</a>
      <button className="button second" type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setCopied('Link copied'); } catch { setCopied('Press and hold the link above to copy it'); }
      }}>Copy link</button>
      <p className="hint center" role="status">{copied}</p>
    </div>
  );
}
