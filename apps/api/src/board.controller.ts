import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Me, type Role, type User } from './database.js';
import { notify, teamOf } from './notifications.js';
import { Problem, id, notFound, parse } from './problem.js';
import { orderNo } from './values.js';

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const LEADERS: Role[] = ['OWNER', 'MANAGER'];
// Orders stay in the last stage this long, then leave the board. They are still in Orders.
const DONE_DAYS = 7;
export const DEFAULT_STAGES = ['New order', 'Paid', 'In production', 'Ready to load', 'Dispatched'];

const shortName = (what: string) => z.string().trim().min(1, `Give the ${what} a name.`).max(40, 'Use 40 letters or fewer.');
const setup = z.object({
  on: z.boolean(),
  defaultOn: z.boolean(),
  teams: z.array(z.object({
    id: z.uuid().nullable().default(null),
    // A name for this team inside this save, so a new stage can point at a new team.
    key: z.string().min(1).max(60),
    name: shortName('team'),
    memberIds: z.array(z.uuid()).max(200).default([]),
  })).max(20, 'Use 20 teams or fewer.'),
  stages: z.array(z.object({
    id: z.uuid().nullable().default(null),
    name: shortName('stage'),
    teamKey: z.string().min(1).max(60).nullable().default(null),
  })).min(2, 'Keep at least two stages.').max(12, 'Use 12 stages or fewer.'),
});
const move = z.object({
  // Where the person saw the order. If someone moved it meanwhile, we say so instead of guessing.
  from: z.uuid(),
  to: z.uuid('Choose a stage.'),
  reason: z.string().trim().max(200, 'Keep the reason under 200 letters.').default(''),
});
const note = z.object({
  text: z.string().trim().min(1, 'Write the note first.').max(500, 'Keep the note under 500 letters.'),
  urgent: z.boolean().default(false),
});

interface Stage { id: string; name: string; position: number; teamId: string | null }
interface Card { id: string; number: number; status: string; stageId: string | null; createdBy: string; customer: string }

/** Who may move an order out of a stage: the owner, managers, and the stage's team (everyone if it has no team). */
function canWork(me: Me, stage: Stage | undefined, myTeams: Set<string>) {
  if (!stage || me.role !== 'SALES') return true;
  return stage.teamId === null || myTeams.has(stage.teamId);
}

@Controller('v1/companies/:companyId/board')
@UseGuards(SignedIn)
export class BoardController {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** The whole board: stages in order, with the orders in each. */
  @Get()
  board(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const settings = await this.settings(db, companyId);
      const stages = await this.stages(db, companyId);
      const teams = await this.teams(db, companyId);
      const myTeams = new Set(teams.filter((t) => t.members.some((m) => m.id === me.membershipId)).map((t) => t.id));
      const last = stages[stages.length - 1]?.id ?? null;
      const cards = (await db.query(
        `select o.id, o.number, o.board_stage_id as "stageId", c.name as customer, o.total_kobo::text as "totalKobo",
           (o.total_kobo - o.paid_kobo)::text as "owedKobo", o.board_since as since, o.board_urgent as urgent,
           o.board_moved_by_name as "movedBy", o.created_by_name as "takenBy",
           (select l.name || case when l.spec <> '' then ', ' || l.spec else '' end from app.order_lines l
              where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision order by l.position limit 1) as "firstItem",
           (select l.quantity::text from app.order_lines l
              where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision order by l.position limit 1) as "firstQuantity",
           (select l.unit from app.order_lines l
              where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision order by l.position limit 1) as "firstUnit",
           (select count(*) from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision)::int as items,
           (select count(*) from app.order_notes n where n.company_id = o.company_id and n.order_id = o.id)::int as notes,
           (select json_build_object('text', n.text, 'by', n.author_name) from app.order_notes n
              where n.company_id = o.company_id and n.order_id = o.id and n.urgent order by n.id desc limit 1) as "urgentNote"
         from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         where o.company_id = $1 and o.board_stage_id is not null and o.status = 'CONFIRMED'
           and not (o.board_stage_id = $2 and o.board_since < now() - make_interval(days => $3))
         order by o.board_urgent desc, o.board_since`, [companyId, last, DONE_DAYS])).rows;
      const waiting = (await db.query(
        `select count(*)::int as n from app.orders where company_id = $1 and board_stage_id is not null and status = 'NEEDS_APPROVAL'`,
        [companyId])).rows[0].n as number;
      return {
        on: settings.on, defaultOn: settings.defaultOn, version: await this.version(db, companyId), waitingApproval: waiting,
        canSetUp: LEADERS.includes(me.role), doneDays: DONE_DAYS,
        stages: stages.map((s) => ({ ...s, team: teams.find((t) => t.id === s.teamId)?.name ?? null,
          mine: s.teamId !== null && myTeams.has(s.teamId), canMove: canWork(me, s, myTeams),
          cards: cards.filter((c) => c.stageId === s.id) })),
        teams: teams.map((t) => ({ id: t.id, name: t.name })),
      };
    });
  }

  /** A tiny answer that screens ask for every few seconds: the board only reloads when this number changes. */
  @Get('version')
  async boardVersion(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => ({ version: await this.version(db, companyId) }));
  }

  /** One order on the board: what was ordered, notes and the story of its moves. */
  @Get('orders/:orderId')
  card(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const order = (await db.query(
        `select o.id, o.number, o.status, o.revision, o.board_stage_id as "stageId", o.board_since as since, o.board_urgent as urgent,
           c.name as customer, o.total_kobo::text as "totalKobo", o.paid_kobo::text as "paidKobo", o.transport_kobo::text as "transportKobo",
           (o.created_by = $3) as mine
         from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
         where o.company_id = $1 and o.id = $2`, [companyId, id(orderId), me.membershipId])).rows[0];
      if (!order) throw notFound();
      const lines = (await db.query(
        `select name, spec, unit, quantity::text, total_kobo::text as "totalKobo" from app.order_lines
         where company_id = $1 and order_id = $2 and revision = $3 order by position`, [companyId, orderId, order.revision])).rows;
      const notes = (await db.query(
        `select n.id, n.author_name as who, n.text, n.urgent, n.created_at as "when"
         from app.order_notes n
         where n.company_id = $1 and n.order_id = $2 order by n.id`, [companyId, orderId])).rows;
      const story = (await db.query(
        `select id, actor_name as who, action, details, created_at as "when" from app.order_events
         where company_id = $1 and order_id = $2 and action in ('CREATED', 'EDITED', 'APPROVED', 'MOVED', 'BOARD_ON', 'BOARD_OFF', 'URGENT', 'NOT_URGENT')
         order by id desc limit 50`, [companyId, orderId])).rows;
      const stages = await this.stages(db, companyId);
      const teams = await this.teams(db, companyId);
      const myTeams = new Set(teams.filter((t) => t.members.some((m) => m.id === me.membershipId)).map((t) => t.id));
      const here = stages.find((s) => s.id === order.stageId);
      const open = order.status !== 'CANCELLED';
      return {
        order: { ...order, stage: here?.name ?? null, team: teams.find((t) => t.id === here?.teamId)?.name ?? null },
        lines, notes, story,
        stages: stages.map((s) => ({ id: s.id, name: s.name })),
        can: {
          move: open && order.status === 'CONFIRMED' && !!here && canWork(me, here, myTeams),
          edit: open && (me.role !== 'SALES' || order.mine),
          place: open && !order.stageId && stages.length > 0,
          remove: open && !!order.stageId,
          note: open,
        },
      };
    });
  }

  @Post('orders/:orderId/move')
  @HttpCode(200)
  move(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string, @Body() body: unknown) {
    const input = parse(move, body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const order = await this.lock(db, companyId, orderId);
      if (order.status !== 'CONFIRMED') throw new Problem(409, 'NOT_READY', 'This order is waiting for the owner’s approval, so it cannot move yet.');
      const stages = await this.stages(db, companyId);
      const from = stages.find((s) => s.id === order.stageId);
      const to = stages.find((s) => s.id === input.to);
      if (!from) throw new Problem(409, 'NOT_ON_BOARD', 'This order is not on the board any more.');
      if (!to) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', { to: 'That stage was removed. Choose another.' });
      if (order.stageId !== input.from) {
        throw new Problem(409, 'MOVED_ALREADY', `Someone already moved ${orderNo(me.prefix, order.number)} to ${from.name}. Look again, then move it if you still need to.`);
      }
      if (to.id === from.id) throw new Problem(422, 'NO_CHANGE', `${orderNo(me.prefix, order.number)} is already in ${to.name}.`);
      const myTeams = await this.myTeams(db, companyId, me);
      if (!canWork(me, from, myTeams)) {
        throw new Problem(403, 'NOT_YOUR_STAGE', `${from.name} is handled by another team, so only they, the owner or a manager can move this order.`);
      }
      const back = to.position < from.position;
      if (back && !input.reason) {
        throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', { reason: 'Say why it is going back, so the team knows.' });
      }
      await db.query(
        `update app.orders set board_stage_id = $3, board_since = now(), board_moved_by_name = $4 where company_id = $1 and id = $2`,
        [companyId, orderId, to.id, me.name]);
      const words = back ? `back to ${to.name}: ${input.reason}` : `to ${to.name}${input.reason ? `: ${input.reason}` : ''}`;
      await this.event(db, companyId, orderId, me, 'MOVED', words);
      await this.tellStage(db, companyId, me, order, to, back ? input.reason : '');
      return { stage: to.name };
    });
  }

  /** Put an order on the board (first stage) or take it off. */
  @Post('orders/:orderId/place')
  @HttpCode(200)
  place(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string, @Body() body: unknown) {
    const input = parse(z.object({ on: z.boolean() }), body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const order = await this.lock(db, companyId, orderId);
      if (input.on) {
        if (order.stageId) return { done: true };
        const first = (await this.stages(db, companyId))[0];
        if (!first) throw new Problem(409, 'NO_STAGES', 'The board has no stages yet. The owner or a manager can set them up in Settings.');
        await db.query(`update app.orders set board_stage_id = $3, board_since = now(), board_moved_by_name = $4 where company_id = $1 and id = $2`,
          [companyId, orderId, first.id, me.name]);
        await this.event(db, companyId, orderId, me, 'BOARD_ON', `in ${first.name}`);
        if (order.status === 'CONFIRMED') await this.tellStage(db, companyId, me, order, first, '');
      } else {
        if (!order.stageId) return { done: true };
        await db.query(`update app.orders set board_stage_id = null, board_since = null, board_urgent = false where company_id = $1 and id = $2`,
          [companyId, orderId]);
        await this.event(db, companyId, orderId, me, 'BOARD_OFF', '');
      }
      return { done: true };
    });
  }

  @Post('orders/:orderId/notes')
  addNote(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string, @Body() body: unknown) {
    const input = parse(note, body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const order = await this.lock(db, companyId, orderId);
      await db.query(`insert into app.order_notes (company_id, order_id, author_id, author_name, text, urgent) values ($1, $2, $3, $4, $5, $6)`,
        [companyId, orderId, me.membershipId, me.name, input.text, input.urgent]);
      if (input.urgent && !order.urgent) {
        await db.query('update app.orders set board_urgent = true where company_id = $1 and id = $2', [companyId, orderId]);
        await this.event(db, companyId, orderId, me, 'URGENT', '');
      }
      if (input.urgent) {
        // The team handling the order's stage and the owner; everyone when the stage has no team.
        const { team, people } = await teamOf(db, companyId, order.stageId);
        await notify(db, companyId, { kind: 'URGENT', link: order.stageId ? `board?order=${orderId}` : `orders/${orderId}`,
          roles: team ? ['OWNER'] : EVERYONE, people,
          text: `${orderNo(me.prefix, order.number)} for ${order.customer}: ${input.text}` });
      }
      return { done: true };
    });
  }

  /** "Not urgent any more": anyone can clear it once it is handled. */
  @Post('orders/:orderId/calm')
  @HttpCode(200)
  calm(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('orderId') orderId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const order = await this.lock(db, companyId, orderId);
      if (!order.urgent) return { done: true };
      await db.query('update app.orders set board_urgent = false where company_id = $1 and id = $2', [companyId, orderId]);
      await this.event(db, companyId, orderId, me, 'NOT_URGENT', '');
      return { done: true };
    });
  }

  /** Board settings, teams and stages, for the owner and managers. */
  @Get('setup')
  getSetup(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), LEADERS, async (db) => {
      const settings = await this.settings(db, companyId);
      const stages = await this.stages(db, companyId);
      const counts = (await db.query(
        `select board_stage_id as id, count(*)::int as n from app.orders
         where company_id = $1 and board_stage_id is not null and status <> 'CANCELLED' group by board_stage_id`, [companyId])).rows;
      const teams = await this.teams(db, companyId);
      const staff = (await db.query('select id, name from app.staff_names($1)', [companyId])).rows;
      return {
        ...settings, staff, firstTime: stages.length === 0,
        teams: teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.members.map((m) => m.id) })),
        stages: stages.length ? stages.map((s) => ({ id: s.id, name: s.name, teamId: s.teamId,
          orders: counts.find((c) => c.id === s.id)?.n ?? 0 })) : DEFAULT_STAGES.map((name) => ({ id: null, name, teamId: null, orders: 0 })),
      };
    });
  }

  @Put('setup')
  saveSetup(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(setup, body);
    return this.database.inCompany(user, id(companyId), LEADERS, async (db, me) => {
      const fields: Record<string, string> = {};
      const same = (list: { name: string }[], prefix: string, what: string) => list.forEach((x, i) => {
        if (list.findIndex((y) => y.name.toLowerCase() === x.name.toLowerCase()) !== i) fields[`${prefix}.${i}.name`] = `Two ${what} have this name.`;
      });
      same(input.teams, 'teams', 'teams');
      same(input.stages, 'stages', 'stages');
      const keys = new Map(input.teams.map((t) => [t.key, t]));
      input.stages.forEach((s, i) => { if (s.teamKey && !keys.has(s.teamKey)) fields[`stages.${i}.teamKey`] = 'Choose a team from the list.'; });
      if (Object.keys(fields).length) throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', fields);

      // Lock the company's board so two people saving at once take turns.
      await db.query('select id from app.board_stages where company_id = $1 for update', [companyId]);
      const oldStages = await this.stages(db, companyId);
      const oldTeams = await this.teams(db, companyId);
      const staff = new Set((await db.query('select id from app.staff_names($1)', [companyId])).rows.map((r) => r.id as string));
      for (const t of input.teams) for (const m of t.memberIds) if (!staff.has(m)) throw new Problem(409, 'STAFF_CHANGED', 'Someone in a team has left the company. Look again, then save.');
      for (const x of [...input.stages, ...input.teams]) {
        if (x.id && !oldStages.some((s) => s.id === x.id) && !oldTeams.some((t) => t.id === x.id)) {
          throw new Problem(409, 'BOARD_CHANGED', 'Someone else just changed the board. Look again, then save.');
        }
      }

      // Stages being removed must be empty first, so no order disappears from the board by surprise.
      const keptStages = new Set(input.stages.map((s) => s.id).filter(Boolean));
      for (const s of oldStages.filter((x) => !keptStages.has(x.id))) {
        const n = (await db.query(`select count(*)::int as n from app.orders where company_id = $1 and board_stage_id = $2 and status <> 'CANCELLED'`,
          [companyId, s.id])).rows[0].n as number;
        if (n) throw new Problem(409, 'STAGE_NOT_EMPTY', `${s.name} still has ${n} order${n === 1 ? '' : 's'} in it. Move ${n === 1 ? 'it' : 'them'} to another stage first.`);
      }

      // Teams: rename, add, remove (stages that used a removed team go to everyone).
      const teamIds = new Map<string, string>();
      const keptTeams = new Set(input.teams.map((t) => t.id).filter(Boolean));
      for (const t of oldTeams.filter((x) => !keptTeams.has(x.id))) {
        await db.query('update app.board_stages set team_id = null where company_id = $1 and team_id = $2', [companyId, t.id]);
        await db.query('delete from app.board_team_members where company_id = $1 and team_id = $2', [companyId, t.id]);
        await db.query('update app.board_teams set active = false where company_id = $1 and id = $2', [companyId, t.id]);
      }
      // Free every kept name first, so two teams can swap names in one save.
      for (const t of input.teams.filter((x) => x.id)) {
        await db.query(`update app.board_teams set name = $3 where company_id = $1 and id = $2`, [companyId, t.id, `~${t.id}`]);
      }
      for (const [i, t] of input.teams.entries()) {
        let teamId = t.id;
        if (teamId) {
          await db.query('update app.board_teams set name = $3, position = $4 where company_id = $1 and id = $2', [companyId, teamId, t.name, i + 1]);
        } else {
          teamId = (await db.query('insert into app.board_teams (company_id, name, position) values ($1, $2, $3) returning id',
            [companyId, t.name, i + 1])).rows[0].id as string;
        }
        teamIds.set(t.key, teamId);
        await db.query('delete from app.board_team_members where company_id = $1 and team_id = $2 and not (membership_id = any($3::uuid[]))',
          [companyId, teamId, t.memberIds]);
        await db.query(`insert into app.board_team_members (company_id, team_id, membership_id) select $1, $2, m from unnest($3::uuid[]) m
           on conflict do nothing`, [companyId, teamId, [...new Set(t.memberIds)]]);
      }

      // Stages: same idea.
      for (const s of oldStages.filter((x) => !keptStages.has(x.id))) {
        await db.query('update app.board_stages set active = false where company_id = $1 and id = $2', [companyId, s.id]);
      }
      for (const s of input.stages.filter((x) => x.id)) {
        await db.query('update app.board_stages set name = $3 where company_id = $1 and id = $2', [companyId, s.id, `~${s.id}`]);
      }
      for (const [i, s] of input.stages.entries()) {
        const teamId = s.teamKey ? teamIds.get(s.teamKey)! : null;
        if (s.id) {
          await db.query('update app.board_stages set name = $3, position = $4, team_id = $5 where company_id = $1 and id = $2',
            [companyId, s.id, s.name, i + 1, teamId]);
        } else {
          await db.query('insert into app.board_stages (company_id, name, position, team_id) values ($1, $2, $3, $4)',
            [companyId, s.name, i + 1, teamId]);
        }
      }

      const before = await this.settings(db, companyId);
      await db.query('select app.set_board($1, $2, $3)', [companyId, input.on, input.defaultOn]);
      const changes = [
        before.on !== input.on ? (input.on ? 'order board turned on' : 'order board turned off') : '',
        `stages: ${input.stages.map((s) => s.name).join(', ')}`,
        input.teams.length ? `teams: ${input.teams.map((t) => t.name).join(', ')}` : '',
      ].filter(Boolean);
      await this.database.addHistory(db, companyId, me, 'BOARD_SET_UP', changes.join('; '));
      return { done: true };
    });
  }

  // ---------------------------------------------------------------------------------

  private async settings(db: pg.PoolClient, companyId: string) {
    return (await db.query('select board_on as on, board_default as "defaultOn" from app.companies where id = $1', [companyId])).rows[0] as
      { on: boolean; defaultOn: boolean };
  }

  private async version(db: pg.PoolClient, companyId: string) {
    return String((await db.query('select app.board_version($1) as v', [companyId])).rows[0].v);
  }

  private async stages(db: pg.PoolClient, companyId: string) {
    return (await db.query<Stage>(
      `select id, name, position, team_id as "teamId" from app.board_stages where company_id = $1 and active order by position`,
      [companyId])).rows;
  }

  private async teams(db: pg.PoolClient, companyId: string) {
    const teams = (await db.query<{ id: string; name: string }>(
      'select id, name from app.board_teams where company_id = $1 and active order by position', [companyId])).rows;
    const names = new Map((await db.query('select id, name from app.staff_names($1)', [companyId])).rows.map((r) => [r.id as string, r.name as string]));
    const members = (await db.query<{ teamId: string; id: string }>(
      'select team_id as "teamId", membership_id as id from app.board_team_members where company_id = $1', [companyId])).rows;
    return teams.map((t) => ({ ...t, members: members.filter((m) => m.teamId === t.id && names.has(m.id))
      .map((m) => ({ id: m.id, name: names.get(m.id)! })) }));
  }

  private async myTeams(db: pg.PoolClient, companyId: string, me: Me) {
    return new Set((await db.query('select team_id as id from app.board_team_members where company_id = $1 and membership_id = $2',
      [companyId, me.membershipId])).rows.map((r) => r.id as string));
  }

  /** Tells the team that handles a stage that an order has reached it (going back too, with the reason). */
  private async tellStage(db: pg.PoolClient, companyId: string, me: Me, order: Card, stage: Stage, reason: string) {
    const { team, people } = await teamOf(db, companyId, stage.id);
    if (!team) return;
    await notify(db, companyId, { kind: 'MOVED', people, movesOnly: true, link: `board?order=${order.id}`,
      text: `${orderNo(me.prefix, order.number)} for ${order.customer} has ${reason ? 'come back to' : 'reached'} ${stage.name} (${team}).${reason ? ` Why: ${reason}` : ''}` });
  }

  private async lock(db: pg.PoolClient, companyId: string, orderId: string) {
    const order = (await db.query<Card & { urgent: boolean }>(
      `select o.id, o.number, o.status, o.board_stage_id as "stageId", o.created_by as "createdBy", o.board_urgent as urgent, c.name as customer
       from app.orders o join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
       where o.company_id = $1 and o.id = $2 for update of o`, [companyId, id(orderId)])).rows[0];
    if (!order) throw notFound();
    if (order.status === 'CANCELLED') throw new Problem(409, 'ORDER_CANCELLED', 'This order was cancelled, so it cannot be changed.');
    return order;
  }

  private async event(db: pg.PoolClient, companyId: string, orderId: string, me: Me, action: string, details: string) {
    await db.query('insert into app.order_events (company_id, order_id, actor_id, actor_name, action, details) values ($1, $2, $3, $4, $5, $6)',
      [companyId, orderId, me.membershipId, me.name, action, details]);
  }
}
