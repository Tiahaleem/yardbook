'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Dialog, Loading, RolePicker, ShareLink } from '@/components/ui';
import { api, asApiError, roleName, useLoad, when, type Role } from '@/lib/client';
import { HowTo } from '@/components/help';

interface Person { id: string; name: string; email: string; role: Role; version: number; lastSeen: string | null; isYou: boolean }
interface Waiting { id: string; name: string; email: string; role: Role; expiresAt: string; expired: boolean }
type Open = { kind: 'role' | 'remove'; person: Person } | { kind: 'cancel'; invite: Waiting } | { kind: 'link'; token: string; name: string };

export default function StaffPage() {
  const { company, me, refresh } = useCompany();
  const { data, error, reload } = useLoad<{ staff: Person[]; invitations: Waiting[] }>(`/companies/${company.id}/staff`);
  const [open, setOpen] = useState<Open>();
  const [role, setRole] = useState<Role>('SALES');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `/companies/${company.id}`;

  if (me.role !== 'OWNER') return <p className="note">Only the owner can see the staff list.</p>;
  if (!data) return <Loading error={error} retry={reload} />;

  async function act(work: () => Promise<Open | undefined>) {
    setBusy(true);
    setProblem('');
    try {
      setOpen(await work());
    } catch (e) {
      setProblem(asApiError(e).message);
    }
    await Promise.all([reload(), refresh()]);
    setBusy(false);
  }
  const show = (next: Open) => { setProblem(''); if (next.kind === 'role') setRole(next.person.role); setOpen(next); };
  const current = (p: Person) => data.staff.find((s) => s.id === p.id)?.version ?? p.version;

  return (
    <>
      <div className="page-top"><div><h1>Staff</h1><HowTo topic="add-staff" label="How do I add staff?" /></div><Link className="button" href={`/c/${company.id}/staff/add`}>+ Add staff</Link></div>
      {!open && <Alert>{problem}</Alert>}
      <section className="card">
        <ul className="list staff">
          {data.staff.map((p) => (
            <li key={p.id}>
              <span><b>{p.name}{p.isYou && ' (you)'}</b><small>{p.email}</small></span>
              <span>{roleName[p.role]}</span>
              <small>{p.lastSeen ? `Last used ${when(p.lastSeen)}` : 'Not used yet'}</small>
              <span className="actions">
                <button className="text-button" onClick={() => show({ kind: 'role', person: p })} aria-label={`Change what ${p.name} can do`}>Change</button>
                <button className="text-button red" onClick={() => show({ kind: 'remove', person: p })} aria-label={`Remove ${p.name}`}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      {data.invitations.length > 0 && (
        <section className="card">
          <h2>Waiting to join</h2>
          <ul className="list staff">
            {data.invitations.map((i) => (
              <li key={i.id}>
                <span><b>{i.name}</b><small>{i.email}</small></span>
                <span>{roleName[i.role]}</span>
                <span className="tag">{i.expired ? 'Link is too old' : `Link ends ${when(i.expiresAt, false)}`}</span>
                <span className="actions">
                  <button className="text-button" disabled={busy} aria-label={`New link for ${i.name}`} onClick={() => void act(async () => {
                    const { token } = await api<{ token: string }>(`${base}/invitations/${i.id}/renew`, 'POST');
                    return { kind: 'link', token, name: i.name };
                  })}>New link</button>
                  <button className="text-button red" onClick={() => show({ kind: 'cancel', invite: i })} aria-label={`Cancel the link for ${i.name}`}>Cancel</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="hint">When you remove someone, they are locked out at once. Their name stays in history.</p>

      {open?.kind === 'link' && (
        <Dialog title={`New link for ${open.name}`} onClose={() => setOpen(undefined)}>
          <ShareLink token={open.token} name={open.name} company={company.name} />
          <button className="text-button" onClick={() => setOpen(undefined)}>Done</button>
        </Dialog>
      )}
      {open?.kind === 'role' && (
        <Dialog title={`Change ${open.person.name}`} onClose={() => setOpen(undefined)}>
          <RolePicker value={role} onChange={setRole} />
          <Alert>{problem}</Alert>
          <button className="button" disabled={busy} onClick={() => void act(async () => {
            await api(`${base}/staff/${open.person.id}`, 'PATCH', { role, version: current(open.person) });
            return undefined;
          })}>Save</button>
          <button className="button second" onClick={() => setOpen(undefined)}>Back</button>
        </Dialog>
      )}
      {open?.kind === 'remove' && (
        <Dialog title={`Remove ${open.person.name}?`} onClose={() => setOpen(undefined)}>
          <p>{open.person.isYou ? 'You' : 'They'} will not be able to open {company.name} any more. Everything already recorded stays.</p>
          <Alert>{problem}</Alert>
          <button className="button danger" disabled={busy} onClick={() => void act(async () => {
            await api(`${base}/staff/${open.person.id}/remove`, 'POST', { version: current(open.person) });
            return undefined;
          })}>Remove</button>
          <button className="button second" onClick={() => setOpen(undefined)}>Keep</button>
        </Dialog>
      )}
      {open?.kind === 'cancel' && (
        <Dialog title={`Cancel the link for ${open.invite.name}?`} onClose={() => setOpen(undefined)}>
          <p>The link will stop working. You can add them again later.</p>
          <Alert>{problem}</Alert>
          <button className="button danger" disabled={busy} onClick={() => void act(async () => {
            await api(`${base}/invitations/${open.invite.id}/cancel`, 'POST');
            return undefined;
          })}>Cancel the link</button>
          <button className="button second" onClick={() => setOpen(undefined)}>Keep it</button>
        </Dialog>
      )}
    </>
  );
}
