import { z } from 'zod';

try { process.loadEnvFile('../../.env'); } catch { /* the host may set the values itself */ }

const parsed = z.object({
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  WEB_ORIGIN: z.url(),
  DATABASE_URL: z.string().min(1),
  // Supabase's certificate, so the database connection is checked as well as encrypted. Optional locally.
  DATABASE_CA: z.string().includes('BEGIN CERTIFICATE').optional(),
  AUTH_ISSUER: z.url(),
  AUTH_AUDIENCE: z.string().min(1).default('authenticated'),
  // Requests a minute from one address before we ask them to wait.
  REQUESTS_PER_MINUTE: z.coerce.number().int().min(10).default(300),
  // Paystack, for companies paying for their plan. Leave the key out and online payment is switched off.
  PAYSTACK_SECRET_KEY: z.string().regex(/^sk_(test|live)_\w+$/, 'must start with sk_test_ or sk_live_').optional(),
  // The webhook signing secret (starts with whsec_), for the newer "Paystack-Signature" header. Optional.
  PAYSTACK_WEBHOOK_SECRET: z.string().regex(/^whsec_\w+$/).optional(),
  PAYSTACK_BASE_URL: z.url().default('https://api.paystack.co'),
}).safeParse(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''))); // empty means not set

if (!parsed.success) {
  // Names only. Never print the values, because they can hold passwords.
  console.error('Missing or wrong settings:', parsed.error.issues.map((i) => i.path.join('.')).join(', '));
  process.exit(1);
}

export const config = parsed.data;

// On the live server, the database connection must be checked, not just hoped for.
if (process.env.NODE_ENV === 'production' && !config.DATABASE_CA && !/@(localhost|127\.0\.0\.1)[:/]/.test(config.DATABASE_URL)) {
  console.error('Missing setting: DATABASE_CA (Supabase\'s certificate). See docs/GOING-LIVE.md, step 2.');
  process.exit(1);
}
