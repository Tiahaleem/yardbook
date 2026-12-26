import { Body, Controller, Get, Inject, Param, Patch, Put, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Role, type User } from './database.js';
import { id, parse, Problem } from './problem.js';
import { lagosToday, naira, showMoney } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const YEAR_STEPS = [25, 50, 75, 100];

export const thisYearMonth = () => { const d = lagosToday(); return { year: Number(d.slice(0, 4)), month: Number(d.slice(5, 7)) }; };
const pad = (n: number) => String(n).padStart(2, '0');
/** The first and last day of a year (month 0) or a month. */
const range = (year: number, month: number) => month === 0
  ? [`${year}-01-01`, `${year}-12-31`]
  : [`${year}-${pad(month)}-01`, new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)];
const done = async (db: pg.PoolClient, companyId: string, year: number, month: number) =>
  BigInt((await db.query('select app.goal_done($1, $2, $3)::text as k', [companyId, ...range(year, month)])).rows[0].k);
const passed = (doneKobo: bigint, goalKobo: bigint, month: number) =>
  (month === 0 ? YEAR_STEPS : [100]).filter((p) => doneKobo * 100n >= goalKobo * BigInt(p));

function message(year: number, month: number, percent: number, doneKobo: bigint, goalKobo: bigint) {
  if (month !== 0) return `🏆 You reached ${MONTHS[month - 1]}’s goal of ${showMoney(goalKobo)}.`;
  const sofar = `${showMoney(doneKobo)} of your ${showMoney(goalKobo)} goal for ${year}`;
  return percent === 100 ? `🏆 You reached your goal for ${year}: ${showMoney(goalKobo)}!`
    : percent === 75 ? `🔥 75% of the way: ${sofar}.`
    : percent === 50 ? `🎉 Halfway there: ${sofar}.`
    : `🎯 A quarter of the way: ${sofar}.`;
}

/**
 * After a payment or an order: has this year's goal, or a month's goal, just passed a milestone?
 * Each milestone is told once. If one payment passes several, only the highest is told.
 * Never stops the payment or order itself: anything going wrong here is undone on its own.
 */
export async function checkGoals(db: pg.PoolClient, companyId: string) {
  await db.query('savepoint goals');
  try {
    const { year } = thisYearMonth();
    const goals = (await db.query<{ month: number; kobo: string }>(
      'select month, amount_kobo::text as kobo from app.goals_to_check($1, $2::smallint)', [companyId, year])).rows;
    for (const g of goals) {
      const goalKobo = BigInt(g.kobo);
      const doneKobo = await done(db, companyId, year, g.month);
      const fresh: number[] = [];
      for (const percent of passed(doneKobo, goalKobo, g.month)) {
        const added = await db.query(
          `insert into app.goal_milestones (company_id, year, month, percent) values ($1, $2, $3, $4) on conflict do nothing`,
          [companyId, year, g.month, percent]);
        if (added.rowCount) fresh.push(percent);
      }
      if (fresh.length) {
        await db.query('select app.notify_goal($1, $2, $3)', [companyId, message(year, g.month, Math.max(...fresh), doneKobo, goalKobo), `goals?year=${year}`]);
      }
    }
    await db.query('release savepoint goals');
  } catch (error) {
    await db.query('rollback to savepoint goals');
    console.warn('Goal check skipped:', error);
  }
}

/** When a goal or the measure changes: what is already passed is recorded quietly, so nobody gets a stale message. */
async function settle(db: pg.PoolClient, companyId: string, year: number, month: number) {
  await db.query('delete from app.goal_milestones where company_id = $1 and year = $2 and month = $3', [companyId, year, month]);
  const goal = (await db.query<{ kobo: string }>('select amount_kobo::text as kobo from app.goals where company_id = $1 and year = $2 and month = $3',
    [companyId, year, month])).rows[0];
  if (!goal) return;
  for (const percent of passed(await done(db, companyId, year, month), BigInt(goal.kobo), month)) {
    await db.query('insert into app.goal_milestones (company_id, year, month, percent) values ($1, $2, $3, $4)', [companyId, year, month, percent]);
  }
}

const goalBody = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(0).max(12),
  // Empty removes the goal.
  amount: z.union([z.literal(''), naira('Type the goal, such as 500,000,000.')]),
});
const settingsBody = z.object({ measure: z.enum(['RECEIVED', 'SALES']).optional(), forStaff: z.boolean().optional() });
const goalName = (year: number, month: number) => (month === 0 ? `the ${year} goal` : `the ${MONTHS[month - 1]} ${year} goal`);

@Controller('v1/companies/:companyId/goals')
@UseGuards(SignedIn)
export class GoalsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** A year at a glance: the yearly goal, each month, and the best month so far. */
  @Get()
  year(@CurrentUser() user: User, @Param('companyId') companyId: string, @Query('year') yearText?: string) {
    const today = thisYearMonth();
    const year = yearText && /^\d{4}$/.test(yearText) ? Number(yearText) : today.year;
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const company = (await db.query<{ measure: 'RECEIVED' | 'SALES'; forStaff: boolean }>(
        'select goal_measure as measure, goal_for_staff as "forStaff" from app.companies where id = $1', [companyId])).rows[0]!;
      if (me.role === 'SALES' && !company.forStaff) throw new Problem(403, 'GOALS_HIDDEN', 'Only the owner and managers can see goals.');
      const goals = new Map((await db.query<{ month: number; kobo: string }>(
        'select month, amount_kobo::text as kobo from app.goals where company_id = $1 and year = $2', [companyId, year])).rows.map((g) => [g.month, g.kobo]));
      const reached = (await db.query<{ month: number; percent: number }>(
        'select month, percent from app.goal_milestones where company_id = $1 and year = $2 order by percent', [companyId, year])).rows;
      const months = [];
      for (let month = 1; month <= 12; month++) {
        const future = year > today.year || (year === today.year && month > today.month);
        months.push({ month, goalKobo: goals.get(month) ?? null, doneKobo: future ? '0' : (await done(db, companyId, year, month)).toString(), future });
      }
      const best = months.filter((m) => m.doneKobo !== '0').sort((a, b) => Number(BigInt(b.doneKobo) - BigInt(a.doneKobo)))[0];
      const years = (await db.query<{ year: number }>(
        `select distinct year from app.goals where company_id = $1 union select $2::smallint order by 1`, [companyId, today.year])).rows.map((r) => r.year);
      return {
        year, today, measure: company.measure, forStaff: company.forStaff, canEdit: me.role === 'OWNER', years,
        yearly: { goalKobo: goals.get(0) ?? null, doneKobo: (await done(db, companyId, year, 0)).toString(),
          milestones: reached.filter((r) => r.month === 0).map((r) => r.percent) },
        months: months.map((m) => ({ ...m, reached: reached.some((r) => r.month === m.month && r.percent === 100) })),
        best: best ? { month: best.month, doneKobo: best.doneKobo } : null,
      };
    });
  }

  /** The owner sets, changes or removes the year's goal or a month's goal. */
  @Put()
  set(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(goalBody, body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const old = (await db.query<{ kobo: string }>('select amount_kobo::text as kobo from app.goals where company_id = $1 and year = $2 and month = $3',
        [companyId, input.year, input.month])).rows[0];
      if (input.amount === '') {
        if (!old) return { ok: true };
        await db.query('delete from app.goals where company_id = $1 and year = $2 and month = $3', [companyId, input.year, input.month]);
        await this.database.addHistory(db, companyId, me, 'GOAL_REMOVED', `Removed ${goalName(input.year, input.month)} (was ${showMoney(old.kobo)})`);
      } else {
        await db.query(
          `insert into app.goals (company_id, year, month, amount_kobo, set_by_name) values ($1, $2, $3, $4, $5)
           on conflict (company_id, year, month) do update set amount_kobo = excluded.amount_kobo, set_by_name = excluded.set_by_name, set_at = now()`,
          [companyId, input.year, input.month, input.amount, me.name]);
        await this.database.addHistory(db, companyId, me, 'GOAL_SET',
          `Set ${goalName(input.year, input.month)} to ${showMoney(input.amount)}${old ? ` (was ${showMoney(old.kobo)})` : ''}`);
      }
      await settle(db, companyId, input.year, input.month);
      return { ok: true };
    });
  }

  /** The owner chooses what counts (money received or sales) and whether sales staff see goals. */
  @Patch('settings')
  settings(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(settingsBody, body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const before = (await db.query<{ measure: string; forStaff: boolean }>(
        'select goal_measure as measure, goal_for_staff as "forStaff" from app.companies where id = $1', [companyId])).rows[0]!;
      await db.query('update app.companies set goal_measure = coalesce($2, goal_measure), goal_for_staff = coalesce($3, goal_for_staff) where id = $1',
        [companyId, input.measure ?? null, input.forStaff ?? null]);
      if (input.measure && input.measure !== before.measure) {
        const { year } = thisYearMonth();
        for (let month = 0; month <= 12; month++) await settle(db, companyId, year, month);
        await this.database.addHistory(db, companyId, me, 'GOAL_SETTINGS', `Goals now count ${input.measure === 'SALES' ? 'sales' : 'money received'}`);
      }
      if (input.forStaff !== undefined && input.forStaff !== before.forStaff) {
        await this.database.addHistory(db, companyId, me, 'GOAL_SETTINGS', input.forStaff ? 'Sales staff can now see goals' : 'Goals hidden from sales staff');
      }
      return { ok: true };
    });
  }
}
