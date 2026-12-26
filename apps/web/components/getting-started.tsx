'use client';
// The owner's "Getting started" card, a welcome for new staff, and the practice company's banner.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Dialog } from '@/components/ui';
import { api, asApiError, roleName } from '@/lib/client';

type Step = 'product' | 'customer' | 'order' | 'payment' | 'bank' | 'staff';
const STEPS: { key: Step; title: string; note: string; href: string }[] = [
  { key: 'product', title: 'Add your first product', note: 'What you sell, your price, and how many are in store.', href: 'products/new' },
  { key: 'customer', title: 'Add a customer', note: 'So you can pick them from a list when taking orders.', href: 'customers/new' },
  { key: 'order', title: 'Take your first order', note: 'Pick the customer, then the products. The invoice is made for you.', href: 'orders/new' },
  { key: 'payment', title: 'Record a payment', note: 'Cash, transfer or POS. A receipt is made for you.', href: 'payments/new' },
  { key: 'bank', title: 'Add your bank details', note: 'So customers know where to pay. They show on every invoice.', href: 'settings' },
  { key: 'staff', title: 'Invite your staff (optional)', note: 'Each person gets their own login and only sees what their role allows.', href: 'staff/add' },
];

/** Opens the person's practice company, making it the first time. */
export function PracticeButton({ className = 'button second' }: { className?: string }) {
  const { me } = useCompany();
  const router = useRouter();
  const requestId = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={async () => {
        setBusy(true);
        setProblem('');
        requestId.current ??= crypto.randomUUID();
        try {
          const { id } = await api<{ id: string }>('/practice', 'POST', { requestId: requestId.current, yourName: me.name });
          router.push(`/c/${id}`);
        } catch (e) { setProblem(asApiError(e).message); setBusy(false); }
      }}>{busy ? 'Filling in sample data…' : 'Try it with sample data'}</button>
      {problem && <p className="alert">{problem}</p>}
    </>
  );
}

export function GettingStarted() {
  const { company, me, setup, refresh } = useCompany();
  const [busy, setBusy] = useState(false);
  if (!setup || setup.hidden) return null;
  const base = `/c/${company.id}`;
  const done = STEPS.filter((s) => setup.steps[s.key]).length;
  const next = STEPS.find((s) => !setup.steps[s.key]);
  const firstName = me.name.split(' ')[0];
  const hide = async () => { setBusy(true); try { await api(`/companies/${company.id}/setup`, 'PATCH', { hidden: true }); await refresh(); } catch { setBusy(false); } };

  if (done === STEPS.length) {
    return (
      <section className="card setup all-set" aria-label="Getting started">
        <div><h2>You’re all set 🎉</h2><p className="lead">{company.name} is ready. Everything else is in the menu, and <Link href={`${base}/help`}>Help</Link> has a guide for each job.</p></div>
        <button type="button" className="button second" disabled={busy} onClick={hide}>Close</button>
      </section>
    );
  }
  return (
    <section className="card setup" aria-label="Getting started">
      <div className="setup-head">
        <div>
          <h2>{done === 0 ? `Welcome to Yardbook, ${firstName} 👋` : 'Getting started'}</h2>
          <p className="lead">{done === 0 ? `Let’s get ${company.name} ready. It takes about 5 minutes.` : `${done} of ${STEPS.length} done. Next: ${next!.title.toLowerCase()}.`}</p>
        </div>
        <button type="button" className="text-button" disabled={busy} onClick={hide}>Hide this</button>
      </div>
      <div className="setup-bar" role="progressbar" aria-label="Steps done" aria-valuemin={0} aria-valuemax={STEPS.length} aria-valuenow={done}>
        <span style={{ width: `${(done / STEPS.length) * 100}%` }} />
      </div>
      <div className="setup-body">
        <ol className="setup-steps">
          {STEPS.map((s, i) => (
            <li key={s.key}>
              <Link className={setup.steps[s.key] ? 'step done' : s === next ? 'step next' : 'step'} href={`${base}/${s.href}`}>
                <span className="number" aria-hidden="true">{setup.steps[s.key] ? '✓' : i + 1}</span>
                <span><b>{s.title}</b><small>{setup.steps[s.key] ? 'Done' : s.note}</small></span>
              </Link>
            </li>
          ))}
        </ol>
        <aside className="setup-practice">
          <b>Want to look around first?</b>
          <p>Open a practice company filled with sample products, customers and orders. Try anything there. Your real company stays clean.</p>
          <PracticeButton />
        </aside>
      </div>
    </section>
  );
}

const CAN: Record<'MANAGER' | 'SALES', string> = {
  SALES: 'You can take orders, record payments and load deliveries. You see every order, but can only change your own.',
  MANAGER: 'You can do everything sales staff do, plus look after products and stock, change any order, reverse payments and see all history.',
};

/** For staff who just joined: what their role can do, until they close it. */
export function StaffWelcome() {
  const { company, me, refresh } = useCompany();
  const [busy, setBusy] = useState(false);
  if (me.role === 'OWNER' || me.welcomed || company.practice) return null;
  const base = `/c/${company.id}`;
  return (
    <section className="card setup welcome" aria-label="Welcome">
      <h2>Welcome to {company.name}, {me.name.split(' ')[0]} 👋</h2>
      <p>You joined as <b>{roleName[me.role].toLowerCase()}</b>. {CAN[me.role as 'MANAGER' | 'SALES']}</p>
      <div className="quick">
        <Link className="button" href={`${base}/orders/new`}>Take your first order</Link>
        <Link className="button second" href={`${base}/help`}>See how things work</Link>
        <button type="button" className="text-button" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await api(`/companies/${company.id}/welcomed`, 'POST'); await refresh(); } catch { setBusy(false); }
        }}>Got it</button>
      </div>
    </section>
  );
}

/** Across the top of every page in a practice company. */
export function PracticeBanner() {
  const { company, me } = useCompany();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <div className="practice-banner no-print" role="note">
      <span><b>Practice company.</b> This is sample data, so nothing here is real. Try anything.</span>
      <span className="practice-actions">
        <Link href="/companies?choose&real">Go to my company</Link>
        {me.role === 'OWNER' && <button type="button" className="text-button" onClick={() => { setAsking(true); setProblem(''); }}>Remove it</button>}
      </span>
      {asking && (
        <Dialog title="Remove the practice company?" onClose={() => setAsking(false)}>
          <p>{company.name} and all its sample data will be gone from your list for good. Your real company is not touched. You can open a fresh practice company any time.</p>
          {problem && <p className="alert">{problem}</p>}
          <button type="button" className="button danger" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await api(`/companies/${company.id}/practice/remove`, 'POST'); router.replace('/companies'); }
            catch (e) { setProblem(asApiError(e).message); setBusy(false); }
          }}>{busy ? 'Removing…' : 'Yes, remove it'}</button>
          <button type="button" className="button second" onClick={() => setAsking(false)}>Keep it</button>
        </Dialog>
      )}
    </div>
  );
}
