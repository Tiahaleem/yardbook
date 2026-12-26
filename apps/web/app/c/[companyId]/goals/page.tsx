'use client';
import { useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { GoalLine, GoalRing, MONTHS, Milestones, measureName, percentOf, useGoalsVisible, type GoalYear } from '@/components/goals';
import { HowTo } from '@/components/help';
import { money } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';

/** "1000000000" kobo → "10,000,000" naira, for the edit box. */
const forBox = (kobo: string | null) => (kobo ? (BigInt(kobo) / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') : '');

/** Set, change or remove one goal. */
function GoalEditor({ label, year, month, goalKobo, onSaved, compact = false }:
  { label: string; year: number; month: number; goalKobo: string | null; onSaved: () => void; compact?: boolean }) {
  const { company } = useCompany();
  const [open, setOpen] = useState(!compact && !goalKobo);
  const [value, setValue] = useState(forBox(goalKobo));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setValue(forBox(goalKobo)); setOpen(!compact && !goalKobo); }, [goalKobo, compact, year]);
  const save = async (amount: string) => {
    setBusy(true); setProblem('');
    try { await api(`/companies/${company.id}/goals`, 'PUT', { year, month, amount }); setOpen(false); onSaved(); }
    catch (e) { setProblem(asApiError(e).fields?.amount ?? asApiError(e).message); }
    setBusy(false);
  };
  if (!open) {
    return <button type="button" className="text-button" onClick={() => setOpen(true)}>{goalKobo ? 'Change' : compact ? 'Set a goal' : `Set ${label.toLowerCase()}`}</button>;
  }
  return (
    <form className={compact ? 'goal-edit compact' : 'goal-edit'} onSubmit={(e) => { e.preventDefault(); void save(value); }}>
      <label htmlFor={`goal-${year}-${month}`} className={compact ? 'visually-hidden' : undefined}>{label}</label>
      <div className="with-unit">
        <span>₦</span>
        <input id={`goal-${year}-${month}`} inputMode="decimal" autoComplete="off" placeholder={month === 0 ? 'e.g. 500,000,000' : 'e.g. 40,000,000'} value={value}
          aria-invalid={problem ? true : undefined} onChange={(e) => setValue(e.target.value.replace(/[^\d.,]/g, ''))} />
      </div>
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <div className="goal-edit-actions">
        <button type="submit" className="button" disabled={busy || !value}>{busy ? 'Saving…' : 'Save goal'}</button>
        {goalKobo && <button type="button" className="button second" disabled={busy} onClick={() => void save('')}>Remove</button>}
        {(goalKobo || compact) && <button type="button" className="text-button" onClick={() => { setOpen(false); setValue(forBox(goalKobo)); setProblem(''); }}>Cancel</button>}
      </div>
    </form>
  );
}

export default function GoalsPage() {
  const { company, refresh } = useCompany();
  const visible = useGoalsVisible();
  const [year, setYear] = useState<number | null>(null);
  const { data, error, reload } = useLoad<GoalYear>(`/companies/${company.id}/goals${year ? `?year=${year}` : ''}`, { keep: true });
  const [saving, setSaving] = useState(false);
  // Shown straight away when tapped, before the save comes back.
  const [picked, setPicked] = useState<{ measure?: GoalYear['measure']; forStaff?: boolean }>({});
  if (!visible) return <section className="card narrow"><h1>Goals</h1><p className="muted">Only the owner and managers can see goals.</p></section>;
  if (error && !data) return <p className="alert" role="alert">{error.message}</p>;
  if (!data) return <p className="muted" role="status">Loading…</p>;
  const shown = data.year;
  const settings = async (body: { measure?: GoalYear['measure']; forStaff?: boolean }) => {
    setSaving(true); setPicked(body);
    try { await api(`/companies/${company.id}/goals/settings`, 'PATCH', body); await reload(); await refresh(); } finally { setSaving(false); setPicked({}); }
  };
  const measure = picked.measure ?? data.measure;
  const forStaff = picked.forStaff ?? data.forStaff;
  const { yearly } = data;
  const percent = yearly.goalKobo ? percentOf(yearly.doneKobo, yearly.goalKobo) : 0;
  const biggest = data.months.reduce((m, x) => { const v = BigInt(x.goalKobo ?? '0') > BigInt(x.doneKobo) ? BigInt(x.goalKobo ?? '0') : BigInt(x.doneKobo); return v > m ? v : m; }, 1n);

  return (
    <div className="stack goals-page">
      <div className="page-top">
        <div>
          <h1>Goals</h1>
          <p className="lead">How far {company.name} has come, counted in {measureName(data.measure).toLowerCase()}.</p>
          <HowTo topic="goals" />
        </div>
        <div className="year-switch" role="group" aria-label="Year">
          <button type="button" className="button second" aria-label={`Show ${shown - 1}`} disabled={shown <= 2020} onClick={() => setYear(shown - 1)}>‹</button>
          <b aria-live="polite">{shown}</b>
          <button type="button" className="button second" aria-label={`Show ${shown + 1}`} disabled={shown >= data.today.year + 1} onClick={() => setYear(shown + 1)}>›</button>
        </div>
      </div>

      <section className="card goal-year" aria-label={`${shown} at a glance`}>
        {yearly.goalKobo ? (
          <div className="goal-main">
            <GoalRing percent={percent} size={164} label={`${percent}% of the ${shown} goal`} />
            <div className="goal-text">
              <small>{measureName(data.measure)} in {shown}</small>
              <b className="goal-done">{money(yearly.doneKobo)}</b>
              <span className="muted">of your {money(yearly.goalKobo)} goal</span>
              <GoalLine done={yearly.doneKobo} goal={yearly.goalKobo} />
              <Milestones reached={yearly.milestones} />
              {data.canEdit && <GoalEditor label={`Goal for ${shown}`} year={shown} month={0} goalKobo={yearly.goalKobo} onSaved={reload} compact />}
            </div>
          </div>
        ) : (
          <div className="goal-empty">
            <h2>{data.canEdit ? `What would you like to make in ${shown}?` : `No goal for ${shown} yet`}</h2>
            <p className="lead">{measureName(data.measure)} so far in {shown}: <b>{money(yearly.doneKobo)}</b>.</p>
            {data.canEdit && <GoalEditor label={`Goal for ${shown}`} year={shown} month={0} goalKobo={null} onSaved={reload} />}
          </div>
        )}
        {data.best && <p className="muted">Best month: <b>{MONTHS[data.best.month - 1]}, {money(data.best.doneKobo)}</b></p>}
      </section>

      <section className="card" aria-label="Month by month">
        <h2>Month by month</h2>
        <ol className="goal-months">
          {data.months.map((m) => {
            const pct = m.goalKobo ? percentOf(m.doneKobo, m.goalKobo) : null;
            const now = shown === data.today.year && m.month === data.today.month;
            return (
              <li key={m.month} className={m.future ? 'future' : now ? 'now' : undefined}>
                <div className="goal-month-name"><b>{MONTHS[m.month - 1]}</b>{now && <span className="tag blue">This month</span>}</div>
                <div className="goal-month-bar" aria-hidden="true">
                  <span className="done" style={{ width: `${Number((BigInt(m.doneKobo) * 1000n) / biggest) / 10}%` }} />
                  {m.goalKobo && <span className="target" style={{ left: `${Number((BigInt(m.goalKobo) * 1000n) / biggest) / 10}%` }} />}
                </div>
                <div className="goal-month-numbers">
                  {m.future ? <span className="muted">Not yet</span> : <b>{money(m.doneKobo)}</b>}
                  {m.goalKobo && <small>{m.reached ? '🏆 ' : ''}of {money(m.goalKobo)}{pct !== null && !m.future ? ` · ${pct}%` : ''}</small>}
                </div>
                {data.canEdit && <div className="goal-month-edit"><GoalEditor label={`Goal for ${MONTHS[m.month - 1]} ${shown}`} year={shown} month={m.month} goalKobo={m.goalKobo} onSaved={reload} compact /></div>}
              </li>
            );
          })}
        </ol>
        <p className="hint">The line on a bar marks that month’s goal.</p>
      </section>

      {data.canEdit && (
        <section className="card" aria-label="Goal settings">
          <h2>What counts toward goals</h2>
          <div className="stack" role="radiogroup" aria-label="What counts toward goals">
            {([['RECEIVED', 'Money received', 'Payments that came in, by the day they were paid. The real money in your account.'],
              ['SALES', 'Sales', 'Approved orders, by the day they were taken, paid or not.']] as const).map(([value, title, note]) => (
              <label key={value} className={measure === value ? 'role on' : 'role'}>
                <input type="radio" name="measure" checked={measure === value} disabled={saving} onChange={() => void settings({ measure: value })} />
                <span><b>{title}{value === 'RECEIVED' ? ' (recommended)' : ''}</b><small>{note}</small></span>
              </label>
            ))}
          </div>
          <label className="tick">
            <input type="checkbox" checked={forStaff} disabled={saving} onChange={(e) => void settings({ forStaff: e.target.checked })} />
            <span>Let sales staff see goals too</span>
          </label>
          <p className="hint">Managers can always see goals. Only you can set them.</p>
        </section>
      )}
    </div>
  );
}
