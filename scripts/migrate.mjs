// Applies each file in db/migrations once, in order.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { connectionOptions } from './db-connect.mjs';

const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

export async function migrate(connectionString, log = console.log) {
  const client = new pg.Client(connectionOptions(connectionString));
  await client.connect();
  try {
    await client.query('select pg_advisory_lock(727001)');
    await client.query(`create table if not exists public.sitebalance_migrations
      (name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
    await client.query('alter table public.sitebalance_migrations enable row level security');
    const done = new Map((await client.query('select name, checksum from public.sitebalance_migrations')).rows
      .map((r) => [r.name, r.checksum]));
    for (const name of (await readdir(folder)).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = (await readFile(path.join(folder, name), 'utf8')).replace(/\r\n/g, '\n');
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`${name} was changed after it was applied. Add a new file instead.`);
        continue;
      }
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into public.sitebalance_migrations (name, checksum) values ($1, $2)', [name, checksum]);
        await client.query('commit');
        log(`Applied ${name}`);
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { process.loadEnvFile('.env'); } catch { /* the values may already be set */ }
  // Updating tables needs the project's main login. The backend itself uses a limited one (DATABASE_URL).
  const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error('Set MIGRATION_DATABASE_URL (or DATABASE_URL) in .env first.');
    process.exit(1);
  }
  // Supabase refuses connections without encryption. Say so plainly, instead of the database's own error.
  if (/supabase\.(com|co)[:/]/.test(url) && !process.env.DATABASE_CA) {
    console.error('DATABASE_CA is empty in .env. Paste Supabase\'s certificate there first (docs/GOING-LIVE.md, step 2a and 2c).');
    process.exit(1);
  }
  await migrate(url);
  console.log('Database is up to date.');
}
