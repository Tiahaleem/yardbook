'use client';
// Goals: how far the company has come this year (and this month), in money received or sales.
import Link from 'next/link';
import { useCompany } from '@/components/company-context';
import { money } from '@/lib/catalogue';
import { useLoad } from '@/lib/client';

export interface GoalYear {
  year: number; today: { year: number; month: number }; measure: 'RECEIVED' | 'SALES'; forStaff: boolean; canEdit: boolean; years: number[];
  yearly: { goalKobo: string | null; doneKobo: string; milestones: number[] };
  months: { month: number; goalKobo: string | null; doneKobo: string; future: boolean; reached: boolean }[];
  best: { month: number; doneKobo: string } | null;
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const measureName = (m: GoalYear['measure']) => (m === 'SALES' ? 'Sales' : 'Money received');

/** Whole per cent, never more than shown honestly: 41.6% shows as 41%. Above 100% shows the real number. */
export const percentOf = (done: string, goal: string) => Number((BigInt(done) * 100n) / BigInt(goal));
const left = (done: string, goal: string) => (BigInt(goal) - BigInt(done)).toString();

/** Who sees goals: the owner and managers, and sales staff when the owner allows it. */
export function useGoalsVisible() {
  const { me, company } = useCompany();
  return me.role !== 'SALES' || company.goalForStaff;
}

export function GoalRing({ percent, size = 132, label }: { percent: number; size?: number; label?: string }) {
  const r = 52, c = 2 * Math.PI * r, shown = Math.min(percent, 100);
  return (
    <div className={percent >= 100 ? 'goal-ring done' : 'goal-ring'} style={{ width: size, height: size }} role="img" aria-label={label ?? `${percent}% of the goal`}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r={r} className="track" />
        <circle cx="60" cy="60" r={r} className="fill" strokeDasharray={`${(shown / 100) * c} ${c}`} transform="rotate(-90 60 60)" />
      </svg>
      <span aria-hidden="true"><b>{percent}%</b><small>{percent >= 100 ? 'reached' : 'so far'}</small></span>
    </div>
  );
}

export function Milestones({ reached }: { reached: number[] }) {
  return (
    <ol className="milestones" aria-label="Milestones">
      {[25, 50, 75, 100].map((p) => <li key={p} className={reached.includes(p) ? 'on' : undefined}>{reached.includes(p) ? '✓ ' : ''}{p}%</li>)}
    </ol>
  );
}

/** One line for how a goal stands: what is left, or how far past it. */
export function GoalLine({ done, goal }: { done: string; goal: string }) {
  const rest = BigInt(left(done, goal));
  return rest > 0n ? <span>{money(rest.toString())} to go</span> : <span className="goal-over">🏆 Goal reached{rest < 0n ? `, ${money((-rest).toString())} over` : ''}</span>;
}

/** On the dashboard, for those who see goals. */
export function GoalCard() {
  return useGoalsVisible() ? <GoalCardInside /> : null;
}

function GoalCardInside() {
  const { company, me } = useCompany();
  const { data } = useLoad<GoalYear>(`/companies/${company.id}/goals`);
  if (!data) return null;
  const base = `/c/${company.id}`;
  const { yearly, today } = data;
  const thisMonth = data.months[today.month - 1]!;
  if (!yearly.goalKobo) {
    if (me.role !== 'OWNER') return null;
    return (
      <section className="card goal-card empty" aria-label="Goal for the year">
        <div><h2>🎯 Set a goal for {data.year}</h2><p className="lead">Pick a number for the year, like ₦500,000,000, and watch how far you go. You can add a goal for each month too.</p></div>
        <Link className="button second" href={`${base}/goals`}>Set a goal</Link>
      </section>
    );
  }
  const percent = percentOf(yearly.doneKobo, yearly.goalKobo);
  return (
    <section className="card goal-card" aria-label="Goal for the year">
      <div className="page-top" style={{ alignItems: 'baseline' }}>
        <h2>{data.year} goal</h2>
        <Link href={`${base}/goals`}>See every month</Link>
      </div>
      <div className="goal-main">
        <GoalRing percent={percent} label={`${percent}% of the ${data.year} goal`} />
        <div className="goal-text">
          <small>{measureName(data.measure)} so far</small>
          <b className="goal-done">{money(yearly.doneKobo)}</b>
          <span className="muted">of your {money(yearly.goalKobo)} goal</span>
          <GoalLine done={yearly.doneKobo} goal={yearly.goalKobo} />
          <Milestones reached={yearly.milestones} />
        </div>
      </div>
      <div className="goal-foot">
        {thisMonth.goalKobo ? (
          <div className="goal-month">
            <span><b>{MONTHS[today.month - 1]}:</b> {money(thisMonth.doneKobo)} of {money(thisMonth.goalKobo)}</span>
            <span className="goal-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, percentOf(thisMonth.doneKobo, thisMonth.goalKobo))}%` }} /></span>
            <small>{thisMonth.reached ? '🏆 Month’s goal reached' : `${percentOf(thisMonth.doneKobo, thisMonth.goalKobo)}% of this month’s goal`}</small>
          </div>
        ) : (
          <span className="muted">{MONTHS[today.month - 1]} so far: <b>{money(thisMonth.doneKobo)}</b></span>
        )}
        {data.best && <span className="muted">Best month: <b>{MONTHS[data.best.month - 1]}, {money(data.best.doneKobo)}</b></span>}
      </div>
    </section>
  );
}
