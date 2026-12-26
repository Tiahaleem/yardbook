import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { Problem } from './problem.js';

/** Talks to Paystack from the backend only, so the secret key never reaches a browser. */
async function paystack<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!config.PAYSTACK_SECRET_KEY) throw new Problem(503, 'PAYMENTS_OFF', 'Online payment is not switched on yet. Please try again later.');
  let response: Response;
  try {
    response = await fetch(`${config.PAYSTACK_BASE_URL}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${config.PAYSTACK_SECRET_KEY}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Problem(502, 'PAYSTACK_DOWN', 'We could not reach Paystack. Check your internet and try again in a minute.');
  }
  const body = await response.json().catch(() => null) as { status?: boolean; message?: string; data?: T } | null;
  if (!response.ok || !body?.status || !body.data) {
    if (response.status === 404) throw new Problem(404, 'NOT_FOUND', 'Paystack does not know this payment.');
    throw new Problem(502, 'PAYSTACK_DOWN', 'Paystack could not take this payment right now. Please try again in a minute.');
  }
  return body.data;
}

export const paystackOn = () => Boolean(config.PAYSTACK_SECRET_KEY);

export function startPayment(input: { email: string; amountKobo: bigint; reference: string; callbackUrl: string; metadata: object }) {
  return paystack<{ authorization_url: string; reference: string }>('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({ email: input.email, amount: Number(input.amountKobo), currency: 'NGN', reference: input.reference,
      callback_url: input.callbackUrl, metadata: input.metadata }),
  });
}

/** True when the backend uses Paystack's live key, so payments are real money. */
export const liveKey = () => config.PAYSTACK_SECRET_KEY?.startsWith('sk_live_') ?? false;

export function checkPayment(reference: string) {
  return paystack<{ status: string; reference: string; amount: number; currency: string; channel: string | null; paid_at: string | null }>(
    `/transaction/verify/${encodeURIComponent(reference)}`);
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Checks a webhook really came from Paystack. Newer webhooks carry "Paystack-Signature: t=…,v1=…"
 * signed with the webhook secret; older ones carry "x-paystack-signature" signed with the secret key.
 */
export function fromPaystack(raw: Buffer, headers: Record<string, string | string[] | undefined>) {
  const modern = String(headers['paystack-signature'] ?? '');
  if (modern && config.PAYSTACK_WEBHOOK_SECRET) {
    const parts = modern.split(',').map((p) => p.trim());
    const t = parts.find((p) => p.startsWith('t='))?.slice(2) ?? '';
    const fresh = /^\d+$/.test(t) && Math.abs(Date.now() / 1000 - Number(t)) <= 300;
    const expected = createHmac('sha512', config.PAYSTACK_WEBHOOK_SECRET).update(`${t}.`).update(raw).digest('hex');
    const signatures = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3).split(':').pop() ?? '');
    if (fresh && signatures.some((s) => same(s, expected))) return true;
  }
  const legacy = String(headers['x-paystack-signature'] ?? '');
  if (legacy && config.PAYSTACK_SECRET_KEY) {
    return same(legacy, createHmac('sha512', config.PAYSTACK_SECRET_KEY).update(raw).digest('hex'));
  }
  return false;
}
