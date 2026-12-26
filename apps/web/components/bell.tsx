'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api, asApiError, when } from '@/lib/client';

/** How often each open screen asks "anything new for me?". Only two small numbers come back. */
const CHECK_EVERY = 5000;

interface Note { id: string; kind: 'URGENT' | 'MOVED' | 'APPROVAL' | 'APPROVED' | 'PAYMENT' | 'DELIVERY' | 'LOW_STOCK' | 'GOAL'; who: string; text: string; link: string; when: string; read: boolean }
export interface BellState { unread: number; latest: string; check: () => Promise<void>; companyId: string }

/** One checker per page, shared by the bell in the phone header and the one in the laptop top bar. */
export function useBell(companyId: string): BellState {
  const [count, setCount] = useState({ unread: 0, latest: '0' });
  const check = useCallback(async () => {
    try { setCount(await api<{ unread: number; latest: string }>(`/companies/${companyId}/notifications/count`)); }
    catch { /* offline for a moment: try again next time */ }
  }, [companyId]);
  useEffect(() => {
    void check();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void check(); }, CHECK_EVERY);
    const back = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); };
  }, [check]);
  return { ...count, check, companyId };
}

const BellIcon = () => (
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0" />
  </svg>
);
const kindName: Record<Note['kind'], string> = {
  URGENT: 'Urgent', MOVED: 'Your stage', APPROVAL: 'Approval', APPROVED: 'Approved', PAYMENT: 'Payment', DELIVERY: 'Delivery', LOW_STOCK: 'Low stock', GOAL: 'Goal',
};

export function Bell({ state, boardOn, className }: { state: BellState; boardOn: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ items: Note[]; moves: boolean } | null>(null);
  const [problem, setProblem] = useState('');
  const path = usePathname();
  const panelId = useId();
  const box = useRef<HTMLDivElement>(null);
  const base = `/companies/${state.companyId}/notifications`;

  const load = useCallback(async () => {
    try { setData(await api<{ items: Note[]; moves: boolean }>(base)); setProblem(''); }
    catch (e) { setProblem(asApiError(e).message); }
  }, [base]);

  // Something new arrived while the list is open: show it.
  useEffect(() => { if (open) void load(); }, [open, state.latest, load]);
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  async function read(body: { ids?: number[]; all?: boolean }) {
    try { await api(`${base}/read`, 'POST', body); await state.check(); await load(); } catch (e) { setProblem(asApiError(e).message); }
  }

  const label = state.unread ? `Notifications, ${state.unread} new` : 'Notifications';
  return (
    <div className={className ? `bell ${className}` : 'bell'} ref={box}>
      <button type="button" className="bell-button" aria-label={label} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <BellIcon />
        {state.unread > 0 && <span className="bell-count" aria-hidden="true">{state.unread > 99 ? '99+' : state.unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" id={panelId} role="region" aria-label="Notifications">
          <div className="bell-top">
            <h2>Notifications</h2>
            {state.unread > 0 && <button type="button" className="text-button" onClick={() => void read({ all: true })}>Mark all as read</button>}
          </div>
          {problem && <p className="alert" role="alert">{problem}</p>}
          {!data ? <p className="hint bell-empty">Loading…</p> : data.items.length === 0 ? (
            <p className="hint bell-empty">Nothing yet. You’ll see urgent notes, approvals, payments and deliveries here.</p>
          ) : (
            <ul className="bell-list">
              {data.items.map((n) => (
                <li key={n.id}>
                  <Link href={`/c/${state.companyId}/${n.link}`} className={n.read ? 'bell-item' : 'bell-item new'}
                    onClick={() => { if (!n.read) void read({ ids: [Number(n.id)] }); setOpen(false); }}>
                    <span className={`bell-kind ${n.kind.toLowerCase()}`}>{kindName[n.kind]}</span>
                    <span className="bell-text">{n.text}</span>
                    <small>{n.who} · {when(n.when)}</small>
                    {!n.read && <span className="visually-hidden">New.</span>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {boardOn && data && (
            <label className="tick-inline bell-setting">
              <input type="checkbox" checked={data.moves} onChange={async (e) => {
                const moves = e.target.checked;
                setData({ ...data, moves });
                try { await api(`${base}/settings`, 'PATCH', { moves }); } catch (err) { setProblem(asApiError(err).message); setData({ ...data }); }
              }} />
              Tell me when an order reaches my team’s stage
            </label>
          )}
        </div>
      )}
    </div>
  );
}
