import type pg from 'pg';
import { createHash, randomBytes } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, SignedIn } from './auth.js';
import { PLANS, planStatus } from './plans.js';
import { Database, type User } from './database.js';
import { Problem, id, notFound, parse } from './problem.js';

const role = z.enum(['OWNER', 'MANAGER', 'SALES'], 'Choose what they can do.');
const invite = z.object({
  name: z.string().trim().min(1, 'Enter their name.').max(120, 'That name is too long.'),
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a correct email.')),
  role,
});
const secret = z.object({ token: z.string().regex(/^[\w-]{43}$/, 'This link is not complete.') });
const fingerprint = (token: string) => createHash('sha256').update(token).digest();
const roleName = { OWNER: 'Owner', MANAGER: 'Manager', SALES: 'Sales staff' } as const;

@Controller('v1/companies/:companyId')
@UseGuards(SignedIn)
export class StaffController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('staff')
  list(@CurrentUser() user: User, @Param('companyId') companyId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => ({
      staff: (await db.query(
        `select id, display_name as name, email, role, version, last_seen_at as "lastSeen", id = $2 as "isYou"
         from app.memberships where company_id = $1 and active order by created_at, id`, [companyId, me.membershipId])).rows,
      invitations: (await db.query(
        `select id, display_name as name, email, role, expires_at as "expiresAt", expires_at <= now() as expired
         from app.invitations where company_id = $1 and accepted_at is null and revoked_at is null order by created_at`,
        [companyId])).rows,
    }));
  }

  @Post('invitations')
  invite(@CurrentUser() user: User, @Param('companyId') companyId: string, @Body() body: unknown) {
    const input = parse(invite, body);
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const member = await db.query('select 1 from app.memberships where company_id = $1 and email = $2 and active',
        [companyId, input.email]);
      if (member.rowCount) throw new Problem(409, 'ALREADY_MEMBER', 'This person already works here.', { email: 'Already added.' });
      if (input.role !== 'OWNER') await roomForStaff(db, companyId); else await notPractice(db, companyId);
      const token = randomBytes(32).toString('base64url');
      try {
        await db.query(
          `insert into app.invitations (company_id, email, display_name, role, token_hash, expires_at, invited_by)
           values ($1, $2, $3, $4, $5, now() + interval '7 days', $6)`,
          [companyId, input.email, input.name, input.role, fingerprint(token), me.membershipId]);
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw new Problem(409, 'ALREADY_INVITED', 'This person already has a link. Use “New link” in the staff list.',
            { email: 'Already invited.' });
        }
        throw error;
      }
      await this.database.addHistory(db, companyId, me, 'STAFF_INVITED', `${input.name}, ${roleName[input.role]}`);
      return { token };
    });
  }

  @Post('invitations/:invitationId/renew')
  @HttpCode(200)
  renew(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('invitationId') invitationId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      // A link that had run out stops counting towards the plan, so making a new one needs a free place again.
      const old = (await db.query('select role, expires_at <= now() as expired from app.invitations where company_id = $1 and id = $2',
        [companyId, id(invitationId)])).rows[0];
      if (old && old.expired && old.role !== 'OWNER') await roomForStaff(db, companyId); else await notPractice(db, companyId);
      const token = randomBytes(32).toString('base64url');
      const { rows } = await db.query(
        `update app.invitations set token_hash = $3, expires_at = now() + interval '7 days'
         where company_id = $1 and id = $2 and accepted_at is null and revoked_at is null returning display_name as name`,
        [companyId, id(invitationId), fingerprint(token)]);
      if (!rows[0]) throw notFound();
      await this.database.addHistory(db, companyId, me, 'INVITE_RENEWED', rows[0].name);
      return { token };
    });
  }

  @Post('invitations/:invitationId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('invitationId') invitationId: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const { rows } = await db.query(
        `update app.invitations set revoked_at = now()
         where company_id = $1 and id = $2 and accepted_at is null and revoked_at is null returning display_name as name`,
        [companyId, id(invitationId)]);
      if (!rows[0]) throw notFound();
      await this.database.addHistory(db, companyId, me, 'INVITE_CANCELLED', rows[0].name);
      return { done: true };
    });
  }

  @Patch('staff/:memberId')
  changeRole(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('memberId') memberId: string,
    @Body() body: unknown) {
    const input = parse(z.object({ role, version: z.number().int().positive() }), body);
    return this.change(user, companyId, memberId, input.version, 'role = $4', input.role, 'ROLE_CHANGED');
  }

  @Post('staff/:memberId/remove')
  @HttpCode(200)
  remove(@CurrentUser() user: User, @Param('companyId') companyId: string, @Param('memberId') memberId: string,
    @Body() body: unknown) {
    const input = parse(z.object({ version: z.number().int().positive() }), body);
    return this.change(user, companyId, memberId, input.version, 'active = $4', false, 'STAFF_REMOVED');
  }

  private change(user: User, companyId: string, memberId: string, version: number,
    set: 'role = $4' | 'active = $4', value: string | boolean, action: string) {
    return this.database.inCompany(user, id(companyId), ['OWNER'], async (db, me) => {
      const { rows } = await db.query(
        `update app.memberships set ${set}, version = version + 1
         where company_id = $1 and id = $2 and version = $3 and active
         returning display_name as name, role, version`, [companyId, id(memberId), version, value]);
      if (!rows[0]) {
        const still = await db.query('select 1 from app.memberships where company_id = $1 and id = $2 and active',
          [companyId, memberId]);
        if (!still.rowCount) throw notFound();
        throw new Problem(412, 'CHANGED', 'Someone else just changed this person. Look again, then retry.');
      }
      const person = rows[0] as { name: string; role: keyof typeof roleName; version: number };
      await this.database.addHistory(db, companyId, me, action,
        action === 'ROLE_CHANGED' ? `${person.name} is now ${roleName[person.role]}` : person.name);
      return person;
    });
  }
}

@Controller('v1/invitations')
export class InvitationsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  // No login needed: whoever holds the secret link can see what it is for.
  @Post('preview')
  @HttpCode(200)
  preview(@Body() body: unknown) {
    const { token } = parse(secret, body);
    const nobody = { id: '00000000-0000-0000-0000-000000000000', email: '' };
    return this.database.asUser(nobody, null, async (db) => {
      const { rows } = await db.query(
        `select company_name as "companyName", display_name as name, role, email, state from app.preview_invitation($1)`,
        [fingerprint(token)]);
      if (!rows[0]) throw new Problem(404, 'INVITE_NOT_FOUND', 'This link is not valid. Ask the owner for a new one.');
      return rows[0];
    });
  }

  @Post('accept')
  @HttpCode(200)
  @UseGuards(SignedIn)
  accept(@CurrentUser() user: User, @Body() body: unknown) {
    const { token } = parse(secret, body);
    return this.database.asUser(user, null, async (db) => {
      const { rows } = await db.query('select app.accept_invitation($1, $2) as id', [fingerprint(token), user.email]);
      return { companyId: rows[0].id as string };
    });
  }
}

const practiceNoStaff = () => new Problem(409, 'PRACTICE', 'A practice company is just for you, so it cannot have staff. Add staff in your real company.');
async function notPractice(db: pg.PoolClient, companyId: string) {
  if ((await db.query('select practice from app.companies where id = $1', [companyId])).rows[0]?.practice) throw practiceNoStaff();
}

/** Refuses a new staff link when the plan has ended or is full, or the company is only for practice. */
async function roomForStaff(db: pg.PoolClient, companyId: string) {
  const plan = await planStatus(db, companyId);
  if (plan.practice) throw practiceNoStaff();
  if (!plan.canWork) throw new Problem(402, 'PLAN_ENDED', 'Your plan has ended. Renew it in Settings, under Plan and billing, to add staff.');
  if (plan.staffLimit !== null && plan.staffUsed >= plan.staffLimit) {
    const name = plan.status === 'TRIAL' ? 'The free trial' : `Your ${PLANS[plan.plan!].name} plan`;
    throw new Problem(409, 'STAFF_LIMIT', `${name} allows ${plan.staffLimit} staff, and you have ${plan.staffUsed} (counting links not used yet). Move to a bigger plan in Settings, under Plan and billing.`);
  }
}
