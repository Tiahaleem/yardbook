import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { Database, type Role, type User } from './database.js';
import { id, parse } from './problem.js';

type Kind = 'URGENT' | 'MOVED' | 'APPROVAL' | 'APPROVED' | 'PAYMENT' | 'DELIVERY' | 'LOW_STOCK' | 'GOAL';

/**
 * Sends a bell message. `roles` reaches everyone with that role; `people` reaches those people by id.
 * The person who caused it never gets their own message. `movesOnly` respects each person's switch
 * for "orders reaching my stage".
 */
export async function notify(db: pg.PoolClient, companyId: string, message: {
  kind: Kind; text: string; link: string; roles?: Role[]; people?: string[]; movesOnly?: boolean;
}) {
  await db.query('select app.notify($1, $2::app.staff_role[], $3::uuid[], $4, $5, $6, $7)',
    [companyId, message.roles ?? [], message.people ?? [], message.movesOnly ?? false, message.kind, message.text, message.link]);
}

/** A stage's team, by person, for messages about that stage. */
export async function teamOf(db: pg.PoolClient, companyId: string, stageId: string | null) {
  if (!stageId) return { team: null as string | null, people: [] as string[] };
  const team = (await db.query(
    `select t.id, t.name from app.board_stages s join app.board_teams t on t.company_id = s.company_id and t.id = s.team_id
     where s.company_id = $1 and s.id = $2 and t.active`, [companyId, stageId])).rows[0] as { id: string; name: string } | undefined;
  if (!team) return { team: null, people: [] };
  const people = (await db.query('select membership_id as id from app.board_team_members where company_id = $1 and team_id = $2',
    [companyId, team.id])).rows.map((r) => r.id as string);
  return { team: team.name, people };
}

const EVERYONE: Role[] = ['OWNER', 'MANAGER', 'SALES'];
const readBody = z.object({ ids: z.array(z.number().int().positive()).max(200).optional(), all: z.boolean().optional() });

@Controller('v1/companies/:companyId/notifications')
@UseGuards(SignedIn)
export class NotificationsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  list(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const items = (await db.query(
        `select n.id::text as id, n.kind, n.actor_name as who, n.text, n.link, n.created_at as "when", n.read_at is not null as read
         from app.notifications n where n.company_id = $1 and n.membership_id = $2 order by n.id desc limit 40`,
        [companyId, me.membershipId])).rows;
      const moves = (await db.query('select notify_moves as moves from app.memberships where id = $1', [me.membershipId])).rows[0].moves as boolean;
      return { items, unread: await this.unread(db, companyId, me.membershipId), moves };
    });
  }

  /** Asked every few seconds by every open screen, so it stays tiny. */
  @Get('count')
  count(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      const latest = (await db.query('select coalesce(max(id), 0)::text as id from app.notifications where company_id = $1 and membership_id = $2',
        [companyId, me.membershipId])).rows[0].id as string;
      return { unread: await this.unread(db, companyId, me.membershipId), latest };
    });
  }

  @Post('read')
  @HttpCode(200)
  read(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(readBody, body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db, me) => {
      await db.query(
        `update app.notifications set read_at = now()
         where company_id = $1 and membership_id = $2 and read_at is null and ($3::boolean or id = any($4::bigint[]))`,
        [companyId, me.membershipId, input.all === true, input.ids ?? []]);
      return { unread: await this.unread(db, companyId, me.membershipId) };
    });
  }

  @Patch('settings')
  settings(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(z.object({ moves: z.boolean() }), body);
    return this.database.inCompany(user, id(companyId), EVERYONE, async (db) => {
      await db.query('select app.set_my_notify($1, $2)', [companyId, input.moves]);
      return { moves: input.moves };
    });
  }

  private async unread(db: pg.PoolClient, companyId: string, membershipId: string) {
    return (await db.query('select count(*)::int as n from app.notifications where company_id = $1 and membership_id = $2 and read_at is null',
      [companyId, membershipId])).rows[0].n as number;
  }
}
