// Starts a private PostgreSQL inside this project folder for the demo and tests.
import { existsSync } from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

export async function startLocalDb({ folder, port }) {
  const databaseDir = path.resolve(folder);
  const isNew = !existsSync(path.join(databaseDir, 'PG_VERSION'));
  const db = new EmbeddedPostgres({
    databaseDir, port, user: 'setup', password: 'local-only', persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    createPostgresUser: process.platform === 'linux' && process.getuid?.() === 0,
    onLog: () => {}, onError: () => {},
  });
  if (isNew) await db.initialise();
  await db.start();
  if (isNew) {
    // Like Supabase: the login that owns the tables is not a full superuser.
    const client = new pg.Client(`postgres://setup:local-only@127.0.0.1:${port}/postgres`);
    await client.connect();
    await client.query(`create role project_owner login password 'local-only' createrole bypassrls`);
    await client.query('create database sitebalance owner project_owner');
    await client.end();
  }
  return { url: `postgres://project_owner:local-only@127.0.0.1:${port}/sitebalance`, stop: () => db.stop() };
}
