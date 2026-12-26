'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Dialog, Loading } from '@/components/ui';
import { storyWords, type CardView } from '@/lib/board';
import { amount, money, plural, productName } from '@/lib/catalogue';
import { api, asApiError, useLoad, when } from '@/lib/client';
import { orderNo } from '@/lib/orders';

/** Pick any stage: the next one, back (with a reason), or skip ahead. */
export function MoveDialog({ card, from, stages, start, onClose, onMove }: {
  card: { number: number }; from: { id: string; name: string }; stages: { id: string; name: string }[]; start?: string;
  onClose: () => void; onMove: (to: string, reason: string) => Promise<void>;
}) {
  const here = stages.findIndex((s) => s.id === from.id);
  const [to, setTo] = useState(start ?? stages[here + 1]?.id ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const back = stages.findIndex((s) => s.id === to) < here;
  return (
    <Dialog title={`Move ${orderNo(card.number)} to…`} onClose={onClose} className="move-dialog">
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        if (!to) { setError('Choose a stage.'); return; }
        if (back && !reason.trim()) { setError('Say why it is going back, so the team knows.'); return; }
        setBusy(true);
        setError('');
        try { await onMove(to, back ? reason.trim() : ''); } catch (err) { setError(asApiError(err).message); setBusy(false); }
      }}>
        <p className="hint">Pick any stage. You can go back, or skip one it doesn’t need.</p>
        <fieldset className="stage-pick">
          <legend className="visually-hidden">Stage</legend>
          {stages.map((s, i) => (
            <label key={s.id} className={to === s.id ? 'on' : i === here ? 'here' : ''}>
              <input type="radio" name="to" value={s.id} checked={to === s.id} disabled={i === here} onChange={() => { setTo(s.id); setError(''); }} />
              <span>{s.name}</span>
              <small>{i === here ? 'Now here' : i === here + 1 ? 'Next' : i < here ? 'Back' : 'Skip ahead'}</small>
            </label>
          ))}
        </fieldset>
        {back && (
          <label className="field">
            <span>Why is it going back?</span>
            <textarea rows={2} maxLength={200} value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }}
              placeholder="For example: wrong thickness" />
          </label>
        )}
        <p className="field-error" role="alert">{error}</p>
        <button className="button" disabled={busy}>{busy ? 'Moving…' : 'Move'}</button>
        <button type="button" className="text-button" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}

/** One order from the board, in a panel at the side: what was ordered, notes, edit, and its story. */
export function CardPanel({ orderId, onClose, onChanged }: { orderId: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const { company } = useCompany();
  const path = `/companies/${company.id}/board/orders/${orderId}`;
  const { data, error, reload } = useLoad<CardView>(path);
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [noteError, setNoteError] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [moving, setMoving] = useState(false);
  const base = `/c/${company.id}/orders/${orderId}`;

  async function act(what: string, run: () => Promise<unknown>) {
    setBusy(what);
    setProblem('');
    try { await run(); await reload(); await onChanged(); } catch (e) { setProblem(asApiError(e).message); } finally { setBusy(''); }
  }

  const o = data?.order;
  return (
    <Dialog title={o ? `${orderNo(o.number)} · ${o.customer}` : 'Order'} onClose={onClose} className="drawer">
      <button type="button" className="drawer-close" aria-label="Close" onClick={onClose}>✕</button>
      {!data || !o ? <Loading error={error} retry={reload} /> : (
        <div className="stack">
          <div className="chips">
            {o.stage ? <span className="tag blue">{o.stage}{o.team ? ` · ${o.team}` : ''}</span> : <span className="tag grey">Not on the board</span>}
            {o.urgent && <span className="tag bad">Urgent</span>}
            {o.status === 'CANCELLED' && <span className="tag grey">Cancelled</span>}
          </div>
          <div className="panel-actions">
            {data.can.move && <button type="button" className="button" onClick={() => setMoving(true)}>Move to…</button>}
            {data.can.edit && <Link className="button second" href={`${base}/edit`}>Edit order</Link>}
            <Link className="button second" href={base}>Open order</Link>
            {data.can.remove && (
              <button type="button" className="button second" disabled={!!busy}
                onClick={() => act('off', () => api(`${path}/place`, 'POST', { on: false }))}>{busy === 'off' ? 'Taking off…' : 'Take off the board'}</button>
            )}
            {data.can.place && (
              <button type="button" className="button second" disabled={!!busy}
                onClick={() => act('on', () => api(`${path}/place`, 'POST', { on: true }))}>{busy === 'on' ? 'Putting on…' : 'Put on the board'}</button>
            )}
          </div>
          {o.urgent && (
            <button type="button" className="text-button" disabled={!!busy}
              onClick={() => act('calm', () => api(`${path}/calm`, 'POST'))}>{busy === 'calm' ? 'Saving…' : 'Not urgent any more'}</button>
          )}
          <p className="alert" role="alert" hidden={!problem}>{problem}</p>

          <section className="mini-card">
            {data.lines.map((l, i) => (
              <div key={i} className="row"><span>{amount(l.quantity)} {plural(l.unit, l.quantity)} · {productName(l)}</span><b>{money(l.totalKobo)}</b></div>
            ))}
            {o.transportKobo !== '0' && <div className="row"><span>Delivery</span><b>{money(o.transportKobo)}</b></div>}
            <div className="row total"><span className="muted">{o.paidKobo === o.totalKobo ? 'Paid in full' : o.paidKobo === '0' ? 'Not paid yet' : `${money(o.paidKobo)} paid so far`}</span><b>{money(o.totalKobo)}</b></div>
          </section>

          <section className="stack notes">
            <h3>Notes</h3>
            {data.notes.length === 0 && <p className="hint">No notes yet. Write one for the team, like when the customer is coming.</p>}
            {data.notes.map((n) => (
              <div key={n.id} className={n.urgent ? 'board-note urgent' : 'board-note'}>
                <div className="row"><b>{n.who}</b><small className="muted">{when(n.when)}</small></div>
                <p>{n.text}</p>
                {n.urgent && <small className="urgent-word">Marked urgent</small>}
              </div>
            ))}
            {data.can.note && (
              <form className="stack" onSubmit={async (e) => {
                e.preventDefault();
                if (!text.trim()) { setNoteError('Write the note first.'); return; }
                await act('note', async () => {
                  await api(`${path}/notes`, 'POST', { text: text.trim(), urgent });
                  setText('');
                  setUrgent(false);
                });
              }}>
                <label className="field">
                  <span>Write a note for this order</span>
                  <textarea rows={3} maxLength={500} value={text} aria-describedby="note-error"
                    onChange={(e) => { setText(e.target.value); setNoteError(''); }} placeholder="For example: customer is coming Friday morning" />
                  <span className="field-error" id="note-error" role="alert">{noteError}</span>
                </label>
                <div className="row">
                  <label className="tick-inline"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />Mark as urgent</label>
                  <button className="button" disabled={!!busy}>{busy === 'note' ? 'Sending…' : 'Send note'}</button>
                </div>
              </form>
            )}
          </section>

          <section className="stack story">
            <h3>History</h3>
            {data.story.map((e) => (
              <div key={e.id} className="row">
                <span><b>{e.who}</b> {storyWords[e.action] ?? e.action.toLowerCase()}{e.details && e.action !== 'CREATED' ? ` ${e.action === 'EDITED' ? `(${e.details})` : e.details}` : ''}</span>
                <small className="muted">{when(e.when)}</small>
              </div>
            ))}
          </section>
        </div>
      )}
      {moving && data && o?.stageId && (
        <MoveDialog card={o} from={{ id: o.stageId, name: o.stage ?? '' }} stages={data.stages} onClose={() => setMoving(false)}
          onMove={async (to, reason) => {
            await api(`${path}/move`, 'POST', { from: o.stageId, to, reason });
            setMoving(false);
            await reload();
            await onChanged();
          }} />
      )}
    </Dialog>
  );
}
