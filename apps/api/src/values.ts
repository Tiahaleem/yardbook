import { z } from 'zod';

const NUMBER = /^\d{1,12}(\.\d{1,3})?$/;
const NAIRA = /^\d{1,12}(\.\d{1,2})?$/;

/** A count such as "200" or "2.5". Commas are allowed. Returns the plain text, e.g. "1200.5". */
export const amount = (message: string) => z.string().trim().transform((text, ctx) => {
  const clean = text.replace(/,/g, '');
  if (!NUMBER.test(clean)) {
    ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  }
  return clean;
});

/** The same, but an empty box means "none". */
export const optionalAmount = (message: string) => z.string().trim().transform((text, ctx) => {
  const clean = text.replace(/,/g, '');
  if (clean === '') return null;
  if (!NUMBER.test(clean)) {
    ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  }
  return clean;
});

/** Naira typed as "21000", "21,000" or "₦21,000.50". Returns kobo as text, so nothing is lost. */
export const naira = (message: string, { zeroAllowed = false } = {}) => z.string().trim().transform((text, ctx) => {
  const clean = text.replace(/[₦,\s]/g, '').replace(/^N(?=\d)/i, '');
  if (!NAIRA.test(clean)) {
    ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  }
  const [whole, part = ''] = clean.split('.');
  const kobo = BigInt(whole!) * 100n + BigInt(part.padEnd(2, '0'));
  if (kobo === 0n && !zeroAllowed) {
    ctx.addIssue({ code: 'custom', message: 'Enter an amount above zero.' });
    return z.NEVER;
  }
  return kobo.toString();
});

/** True when "12" or "12.000" is used for a whole-number product, or any amount for a part-amount one. */
export function fits(value: string, decimals: number) {
  return decimals === 3 || !value.includes('.') || /^\d+\.0*$/.test(value);
}

export const isPositive = (value: string) => /[1-9]/.test(value);

export function showMoney(kobo: string | bigint) {
  const k = BigInt(kobo);
  const whole = (k / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `₦${whole}${k % 100n ? `.${(k % 100n).toString().padStart(2, '0')}` : ''}`;
}

export function showQuantity(value: string) {
  const [whole, part = ''] = value.split('.');
  const trimmed = part.replace(/0+$/, '');
  return whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (trimmed ? `.${trimmed}` : '');
}

/** Turns what someone typed into a safe "contains" search. Returns null when there is nothing to search for. */
export function likePattern(query: unknown) {
  const text = typeof query === 'string' ? query.trim().slice(0, 80) : '';
  return text ? `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
}

export const lagosToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());

export const phone = (message = 'Enter a phone number.') => z.string().trim().min(5, message).max(32, 'That number is too long.')
  .regex(/^[0-9+() -]+$/, 'Use numbers only.');
export const optionalText = (max: number) => z.string().trim().max(max, 'That is too long.').default('');

/** Order numbers are shown with the company's letters, like LE-1042. Keep in step with orderNo() in the web app. */
export const orderNo = (prefix: string, n: number) => `${prefix}-${n}`;

/** "2.5" → 2500 thousandths, so money maths stays exact. */
export function thousandths(quantity: string) {
  const [whole, part = ''] = quantity.split('.');
  return BigInt(whole!) * 1000n + BigInt((part + '000').slice(0, 3));
}
/** Quantity × price, rounded to the nearest kobo. */
export const lineTotal = (quantity: string, priceKobo: bigint) => (thousandths(quantity) * priceKobo + 500n) / 1000n;
/** VAT on an amount, rate in hundredths of a percent (750 = 7.5%), rounded to the nearest kobo. */
export const vatOn = (kobo: bigint, rateBp: number) => (kobo * BigInt(rateBp) + 5000n) / 10000n;
/** 750 → "7.5%". */
export const showRate = (bp: number) => `${(bp / 100).toString()}%`;

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Receipt numbers are shown like R-0042. Keep in step with receiptNo() in the web app. */
export const receiptNo = (n: number) => `R-${String(n).padStart(4, '0')}`;

/** Waybill (delivery) numbers are shown like WB-0042. Keep in step with deliveryNo() in the web app and the database. */
export const deliveryNo = (n: number) => `WB-${String(n).padStart(4, '0')}`;
