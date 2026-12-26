'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { HowTo } from '@/components/help';
import { Alert, Loading } from '@/components/ui';
import { CardPanel, MoveDialog } from '@/components/board-card';
import { howLong, initialsOf, isSlow, type Board, type BoardCard, type BoardStage } from '@/lib/board';
import { amount, money, plural } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';
import { orderNo } from '@/lib/orders';

/** How often an open board asks whether anything changed. Only a tiny number comes back unless something did. */
const CHECK_EVERY = 2500;

export default function Page() {
  return <Suspense fallback={null}><BoardPage /></Suspense>;
}

function BoardPage() {
  const { company, me, refresh } = useCompany();
  const path = usePathname();
  const router = useRouter();
  const openId = useSearchParams().get('order');
  const boardPath = `/companies/${company.id}/board`;
  const { data, error, reload } = useLoad<Board>(boardPath, { keep: true });
  const [mineOnly, setMineOnly] = useState(false);
  const [tab, setTab] = useState<string | null>(null);
  const [live, setLive] = useState('');
  const [moving, setMoving] = useState<{ card: BoardCard; stage: BoardStage; to?: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const version = useRef<string | null>(null);
  const before = useRef<Map<string, string> | null>(null);
  const myMoves = useRef(new Set<string>());

  // Live updates: check a small number every few seconds, and reload only when it moved.
  useEffect(() => {
    if (!data) return;
    version.current = data.version;
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const now = await api<{ version: string }>(`${boardPath}/version`);
        if (now.version !== version.current) { version.current = now.version; void reload(); void refresh(); }
      } catch { /* offline for a moment: try again next time */ }
    }, CHECK_EVERY);
    return () => clearInterval(timer);
  }, [data, boardPath, reload, refresh]);

  // Say what someone else just moved, so people notice changes they did not make.
  useEffect(() => {
    if (!data) return;
    const where = new Map(data.stages.flatMap((s) => s.cards.map((c) => [c.id, s.id] as [string, string])));
    if (before.current) {
      for (const s of data.stages) {
        for (const c of s.cards) {
          const was = before.current.get(c.id);
          if (was && was !== s.id && !myMoves.current.has(`${c.id}:${s.id}`)) {
            setLive(`${c.movedBy ?? 'Someone'} moved ${orderNo(c.number)} to ${s.name}`);
          }
        }
      }
    }
    before.current = where;
  }, [data]);

  useEffect(() => {
    if (data && !tab && data.stages.length) setTab((data.stages.find((s) => s.mine) ?? data.stages[0]!).id);
  }, [data, tab]);

  if (!data) return <Loading error={error} retry={reload} />;

  if (!data.on) {
    return (
      <>
        <div className="page-top"><div><h1>Order board</h1>
          <p className="lead">For companies whose orders go through steps, like payment, production and dispatch.</p></div></div>
        <section className="card stack">
          <h2>The order board is off</h2>
          <p>Turn it on to see every order as a card, and move it from stage to stage as the work gets done. Everyone sees moves on their own phone or laptop straight away.</p>
          {data.canSetUp ? <Link className="button" href={`${path}/setup`}>Set up the order board</Link>
            : <p className="hint">The owner or a manager can turn it on.</p>}
        </section>
      </>
    );
  }

  const stages = mineOnly ? data.stages.filter((s) => s.mine) : data.stages;
  const hasMine = data.stages.some((s) => s.mine);
  const urgent = data.stages.reduce((n, s) => n + s.cards.filter((c) => c.urgent).length, 0);
  const open = (orderId: string) => router.push(`${path}?order=${orderId}`, { scroll: false });

  async function moveTo(card: BoardCard, from: BoardStage, to: string, reason = '', fromDialog = false) {
    setBusy(card.id);
    setProblem('');
    myMoves.current.add(`${card.id}:${to}`);
    try {
      const done = await api<{ stage: string }>(`${boardPath}/orders/${card.id}/move`, 'POST', { from: from.id, to, reason });
      setLive(`You moved ${orderNo(card.number)} to ${done.stage}. Everyone sees it now.`);
      setMoving(null);
      await reload();
    } catch (e) {
      const err = asApiError(e);
      await reload();
      // In the move box, the message shows there and the box stays open.
      if (fromDialog) throw err;
      setProblem(err.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <div className="page-top">
        <div>
          <h1>Order board</h1>
          <p className="lead live-line"><span className="live-dot" aria-hidden="true" />Live · updates by itself</p>
          <HowTo topic="board" />
        </div>
        <div className="actions">
          {hasMine && (
            <label className="tick-inline"><input type="checkbox" checked={mineOnly} onChange={(e) => { setMineOnly(e.target.checked); setTab(null); }} />Only my stages</label>
          )}
          {data.canSetUp && <Link className="button second" href={`${path}/setup`}>Edit stages</Link>}
        </div>
      </div>
      <p className="live-note" role="status" aria-live="polite">{live}</p>
      <Alert>{problem}</Alert>
      {urgent > 0 && <p className="board-urgent">{urgent} urgent order{urgent === 1 ? '' : 's'}. They are at the top of their stage, in red.</p>}
      {data.waitingApproval > 0 && (
        <p className="hint">{data.waitingApproval} order{data.waitingApproval === 1 ? ' is' : 's are'} waiting for the owner’s approval. {data.waitingApproval === 1 ? 'It joins' : 'They join'} the board once approved.</p>
      )}

      <div className="tabs board-tabs" role="tablist" aria-label="Stages">
        {stages.map((s) => (
          <button key={s.id} role="tab" aria-selected={tab === s.id} aria-pressed={tab === s.id} onClick={() => setTab(s.id)}>
            {s.name} {s.cards.length}
          </button>
        ))}
      </div>

      <div className="board" style={{ ['--stages' as string]: stages.length }}>
        {stages.map((stage) => {
          const index = data.stages.findIndex((s) => s.id === stage.id);
          const next = data.stages[index + 1];
          const prev = data.stages[index - 1];
          const last = !next;
          return (
            <section key={stage.id} className={tab === stage.id ? 'board-col on' : 'board-col'} aria-label={stage.name}>
              <header>
                <h2>{stage.name} <span className="muted">{stage.cards.length}</span></h2>
                {stage.team && <span className={stage.mine ? 'team-tag mine' : 'team-tag'}>{stage.team}</span>}
              </header>
              {stage.mine && <p className="your-stage">This is your stage. You move these orders on.</p>}
              {stage.cards.length === 0 && <p className="board-empty">No orders here.</p>}
              {stage.cards.map((card) => (
                <article key={card.id} className={card.urgent ? 'board-card urgent' : 'board-card'}>
                  <div className="row">
                    <Link href={`${path}?order=${card.id}`} scroll={false} className="no" aria-label={`Open ${orderNo(card.number)}: details, notes and edit`}>{orderNo(card.number)}</Link>
                    <span className={!last && isSlow(card.since) ? 'age slow' : 'age'}>{howLong(card.since)}{!last && isSlow(card.since) ? ' here' : ''}</span>
                  </div>
                  <b className="who-buys">{card.customer}</b>
                  {card.firstItem && card.firstQuantity && <small className="items">{amount(card.firstQuantity)} {plural(card.firstUnit ?? '', card.firstQuantity)} · {card.firstItem}{card.items > 1 ? `, +${card.items - 1} more` : ''}</small>}
                  {card.urgent && card.urgentNote && (
                    <button type="button" className="urgent-note" onClick={() => open(card.id)}>
                      <span>Urgent · {card.urgentNote.by}</span>{card.urgentNote.text}
                    </button>
                  )}
                  <div className="row">
                    <span className="sum">{money(card.totalKobo)}{card.owedKobo === '0' ? <span className="tag ok">Paid</span> : null}</span>
                    <span className="row-end">
                      {card.notes > 0 && <button type="button" className="note-count" onClick={() => open(card.id)} aria-label={`${card.notes} note${card.notes === 1 ? '' : 's'}`}>✎ {card.notes}</button>}
                      {card.movedBy && <span className="initials" title={`Last moved by ${card.movedBy}`}>{initialsOf(card.movedBy)}</span>}
                    </span>
                  </div>
                  {stage.canMove ? (
                    <>
                      <small className="next">{next ? `Next: ${next.name}` : `Leaves the board after ${data.doneDays} days`}</small>
                      <div className="card-actions">
                        {prev && <button type="button" className="back wide-only" disabled={busy === card.id}
                          aria-label={`Move ${orderNo(card.number)} back to ${prev.name}`} onClick={() => setMoving({ card, stage, to: prev.id })}>←</button>}
                        {next ? (
                          <button type="button" className="button go wide-only" disabled={busy === card.id}
                            aria-label={`Move ${orderNo(card.number)} to ${next.name}`} onClick={() => void moveTo(card, stage, next.id)}>
                            {busy === card.id ? 'Moving…' : 'Move on →'}</button>
                        ) : <span className="done wide-only">Done</span>}
                        <button type="button" className="button go phone-only" disabled={busy === card.id} onClick={() => setMoving({ card, stage })}>Move to…</button>
                      </div>
                    </>
                  ) : <small className="next">{stage.team} moves this on</small>}
                </article>
              ))}
            </section>
          );
        })}
      </div>
      {mineOnly && stages.length === 0 && <p className="hint">You are not in a team for any stage yet.</p>}

      {moving && (
        <MoveDialog card={moving.card} from={moving.stage} stages={data.stages} start={moving.to}
          onClose={() => setMoving(null)} onMove={(to, reason) => moveTo(moving.card, moving.stage, to, reason, true)} />
      )}
      {openId && (
        <CardPanel orderId={openId} onClose={() => router.replace(path, { scroll: false })}
          onChanged={async () => { await reload(); await refresh(); }} />
      )}
      <p className="hint">Orders move by hand: forward, back or past a stage they don’t need. Every move is saved in the order’s history.{me.role === 'SALES' ? '' : ' Stages handled by a team can be moved by that team, the owner and managers.'}</p>
    </>
  );
}
