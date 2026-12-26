import { Injectable, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { config } from './config.js';
import { connectionOptions } from './db-connect.js';
import { notAllowed, notFound } from './problem.js';

export type Role = 'OWNER' | 'MANAGER' | 'SALES';
export interface User { id: string; email: string }
/** The signed-in person in one company. `prefix` is the company's letters for order numbers, like LE. */
export interface Me { membershipId: string; name: string; role: Role; prefix: string }

@Injectable()
export class Database implements OnModuleDestroy {
  private readonly pool = new pg.Pool({ ...connectionOptions(config.DATABASE_URL, config.DATABASE_CA), max: 10 });

  onModuleDestroy() { return this.pool.end(); }

  /** Runs work as the limited database role, for one signed-in person. All of it saves, or none of it does. */
  async asUser<T>(user: User, companyId: string | null, work: (db: pg.PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await db.query('begin');
      await db.query('set local role sitebalance_app');
      await db.query(`select set_config('app.user_id', $1, true), set_config('app.company_id', $2, true)`,
        [user.id, companyId ?? '']);
      const result = await work(db);
      await db.query('commit');
      return result;
    } catch (error) {
      // If even the rollback fails, throw the connection away instead of reusing it.
      await db.query('rollback').catch((e: Error) => { broken = e; });
      throw error;
    } finally {
      db.release(broken);
    }
  }

  /**
   * Runs work with no signed-in person, for messages from Paystack. The limited role still applies,
   * so this can only call the few database functions made for it.
   */
  async asSystem<T>(work: (db: pg.PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await db.query('begin');
      await db.query('set local role sitebalance_app');
      const result = await work(db);
      await db.query('commit');
      return result;
    } catch (error) {
      await db.query('rollback').catch((e: Error) => { broken = e; });
      throw error;
    } finally {
      db.release(broken);
    }
  }

  /** The same, but first checks that the person works in this company right now, in an allowed role. */
  inCompany<T>(user: User, companyId: string, allowed: Role[], work: (db: pg.PoolClient, me: Me) => Promise<T>): Promise<T> {
    return this.asUser(user, companyId, async (db) => {
      const { rows } = await db.query<Me>(
        `select m.id as "membershipId", m.display_name as name, m.role, c.order_prefix as prefix
         from app.memberships m join app.companies c on c.id = m.company_id
         where m.company_id = $1 and m.user_id = $2 and m.active and c.removed_at is null`, [companyId, user.id]);
      const me = rows[0];
      if (!me) throw notFound();
      if (!allowed.includes(me.role)) {
        throw notAllowed(allowed.includes('MANAGER') ? 'the owner or a manager' : 'the owner');
      }
      return work(db, me);
    });
  }

  async addHistory(db: pg.PoolClient, companyId: string, me: Me, action: string, details: string) {
    await db.query(
      'insert into app.history (company_id, actor_id, actor_name, action, details) values ($1, $2, $3, $4, $5)',
      [companyId, me.membershipId, me.name, action, details]);
  }
}
