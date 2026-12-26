// Runs the whole app on this computer. No online accounts needed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDemoAuth } from './demo-auth.mjs';
import { startLocalDb } from './local-db.mjs';
import { migrate } from './migrate.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tool = (name) => [path.join(root, 'node_modules', name), path.join(root, 'apps/web/node_modules', name)].find(existsSync);
const node = (args, options) => spawn(process.execPath, args, { stdio: 'inherit', ...options });
const running = [];
let db, auth, stopping = false;

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of running) child.kill();
  await auth?.close();
  await db?.stop().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

try {
  console.log('1 of 3  Starting the database (the first time takes a little longer)…');
  db = await startLocalDb({ folder: path.join(root, '.demo/db'), port: 55432 });
  await migrate(db.url);
  auth = await startDemoAuth({ port: 54321, file: path.join(root, '.demo/login.json'), confirmEmail: process.env.DEMO_CONFIRM_EMAIL === '1' });

  console.log('2 of 3  Preparing the backend…');
  const built = await new Promise((resolve) => node([tool('typescript/bin/tsc'), '-p', 'apps/api/tsconfig.json'], { cwd: root }).once('exit', resolve));
  if (built !== 0) throw new Error('The backend did not compile.');
  running.push(node(['dist/main.js'], { cwd: path.join(root, 'apps/api'), env: { ...process.env, PORT: '4000', HOST: '127.0.0.1',
    WEB_ORIGIN: 'http://localhost:3000', DATABASE_URL: db.url, AUTH_ISSUER: auth.issuer, AUTH_AUDIENCE: 'authenticated',
    // Practice Paystack: no money moves.
    PAYSTACK_BASE_URL: `${auth.url}/paystack`, PAYSTACK_SECRET_KEY: 'sk_test_demo' } }));

  console.log('3 of 3  Starting the website…');
  running.push(node([tool('next/dist/bin/next'), 'dev', '-p', '3000', '-H', 'localhost'], { cwd: path.join(root, 'apps/web'), env: { ...process.env,
    NEXT_TELEMETRY_DISABLED: '1', SITEBALANCE_DEMO: '1', NEXT_PUBLIC_API_URL: '', NEXT_PUBLIC_SUPABASE_URL: '/demo-login', NEXT_PUBLIC_SUPABASE_KEY: 'demo' } }));
  for (const child of running) child.once('exit', (code) => void stop(code ?? 1));
  const { CODESPACE_NAME: space, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: domain } = process.env;
  const address = space ? `https://${space}-3000.${domain ?? 'app.github.dev'}` : 'http://localhost:3000';
  console.log(`\nWait for "Ready", then open ${address}/signup\nPress Ctrl+C here to stop.\n`);
} catch (error) {
  console.error('\nThe demo could not start:', error?.message ?? error);
  console.error('If it says a port is in use, close the other copy of the demo and try again.');
  await stop(1);
}
