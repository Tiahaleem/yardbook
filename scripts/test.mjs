// Starts a throwaway database, login and backend, runs the tests, then cleans up.
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDemoAuth } from './demo-auth.mjs';
import { startLocalDb } from './local-db.mjs';
import { migrate } from './migrate.mjs';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (args, options = {}) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit', ...options });
const finished = (child) => new Promise((resolve) => child.once('exit', (code) => resolve(code ?? 1)));

if (await finished(run(['node_modules/typescript/bin/tsc', '-p', 'apps/api/tsconfig.json'])) !== 0) process.exit(1);

const folder = mkdtempSync(path.join(tmpdir(), 'sitebalance-test-'));
chmodSync(folder, 0o755);
let db, auth, api;
let code = 1;
try {
  db = await startLocalDb({ folder: path.join(folder, 'db'), port: 55433 });
  await migrate(db.url, () => {});
  await migrate(db.url, () => {}); // Running it twice must change nothing.
  // Like the live setup: the backend logs in as its own limited user, which can only switch to sitebalance_app.
  const apiPassword = randomBytes(18).toString('hex');
  const admin = new pg.Client({ connectionString: db.url });
  await admin.connect();
  await admin.query(`create role sitebalance_api login noinherit password '${apiPassword}'; grant sitebalance_app to sitebalance_api;`);
  await admin.end();
  const apiUrl = new URL(db.url);
  apiUrl.username = 'sitebalance_api';
  apiUrl.password = apiPassword;
  auth = await startDemoAuth({ port: 54331 });
  const env = { ...process.env, REQUESTS_PER_MINUTE: '5000', PORT: '4010', WEB_ORIGIN: 'http://localhost:3010', DATABASE_URL: apiUrl.href,
    AUTH_ISSUER: auth.issuer, AUTH_AUDIENCE: 'authenticated',
    // Practice Paystack, inside the practice login server.
    PAYSTACK_BASE_URL: `${auth.url}/paystack`, PAYSTACK_SECRET_KEY: 'sk_test_demo', PAYSTACK_WEBHOOK_SECRET: 'whsec_testsecret' };
  api = run(['dist/main.js'], { cwd: path.join(root, 'apps/api'), env, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 100; i++) {
    if (await fetch('http://127.0.0.1:4010/health').then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const all = ['tests/accounts.test.mjs', 'tests/catalogue.test.mjs', 'tests/orders.test.mjs', 'tests/payments.test.mjs', 'tests/deliveries.test.mjs', 'tests/reports.test.mjs', 'tests/billing.test.mjs', 'tests/board.test.mjs', 'tests/notifications.test.mjs', 'tests/prefix.test.mjs', 'tests/search.test.mjs', 'tests/share.test.mjs', 'tests/lowstock.test.mjs', 'tests/welcome.test.mjs', 'tests/goals.test.mjs', 'tests/reminders.test.mjs', 'tests/documents.test.mjs'];
  // "npm test -- board" runs only the tests whose file name has "board" in it.
  const only = process.argv.slice(2);
  const files = only.length ? all.filter((f) => only.some((o) => f.includes(o))) : all;
  code = await finished(run(['--test', '--test-reporter=spec', ...files], {
    env: { ...process.env, TEST_API: 'http://127.0.0.1:4010', TEST_AUTH: auth.url, TEST_ISSUER: auth.issuer, TEST_DB: db.url },
  }));
} finally {
  if (api && api.exitCode === null) { api.kill(); await finished(api); }
  await auth?.close();
  await db?.stop();
  rmSync(folder, { recursive: true, force: true });
}
process.exitCode = code;
