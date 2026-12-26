import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';

/** An error with a message that is safe and useful to show to the person. */
export class Problem extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) {
    super(message);
  }
}

// The same answer whether a company does not exist or belongs to someone else.
export const notFound = () => new Problem(404, 'NOT_FOUND', 'We could not find that.');
export const notAllowed = (who = 'the owner') => new Problem(403, 'NOT_ALLOWED', `Only ${who} can do this.`);

const databaseProblems: Record<string, [number, string]> = {
  LAST_OWNER: [409, 'A company needs at least one owner. Make someone else an owner first.'],
  INVITE_NOT_FOUND: [404, 'This link is not valid. Ask the owner for a new one.'],
  INVITE_USED: [409, 'This link has already been used. Try logging in.'],
  INVITE_CANCELLED: [410, 'This link was cancelled. Ask the owner for a new one.'],
  INVITE_EXPIRED: [410, 'This link is too old. Ask the owner for a new one.'],
  INVITE_OTHER_EMAIL: [403, 'This link is for a different email. Log in with the email the owner used.'],
  ALREADY_MEMBER: [409, 'You already work in this company.'],
  NOT_ALLOWED: [403, 'Only the owner or a manager can do this.'],
  PRODUCT_NOT_FOUND: [404, 'We could not find that product.'],
  PRODUCT_ARCHIVED: [409, 'This product is no longer sold. Bring it back first.'],
  NOT_COUNTED: [409, 'Stock is not counted for this product. Turn on “Count this product” first.'],
  BAD_QUANTITY: [422, 'Enter a number above zero.'],
  REASON_NEEDED: [422, 'Choose why the count is different.'],
  STOCK_CHANGED: [409, 'The stock changed while you were counting. Look at the new number and count again.'],
  WHOLE_NUMBERS: [422, 'This product is counted in whole numbers. Remove the part after the dot.'],
  NO_CHANGE: [422, 'That is the same number the app already shows, so nothing needs changing.'],
  TOO_MUCH: [422, 'That number is too big.'],
  BELOW_ZERO: [409, 'Stock cannot go below zero.'],
  OWNER_ONLY_CREDIT: [403, 'Only the owner can change a credit limit.'],
};

export function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
  throw new Problem(422, 'CHECK_FIELDS', 'Please check the highlighted boxes.', fields);
}

const uuid = z.uuid();
export function id(value: string): string {
  if (!uuid.safeParse(value).success) throw notFound();
  return value;
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof Problem) {
      return response.status(error.status).json({ code: error.code, message: error.message, fields: error.fields });
    }
    const e = error as { code?: string; message?: string };
    if (e.code?.startsWith('SB00') && e.message && databaseProblems[e.message]) {
      const [status, message] = databaseProblems[e.message]!;
      return response.status(status).json({ code: e.message, message });
    }
    if (error instanceof HttpException && error.getStatus() < 500) {
      return response.status(error.getStatus()).json({ code: 'BAD_REQUEST', message: 'That request was not understood.' });
    }
    // Log the kind of failure only, never names, phones, tokens or SQL values.
    console.error('Unexpected error', { name: (error as Error)?.name, code: e.code });
    return response.status(500).json({ code: 'UNEXPECTED', message: 'Something went wrong. Please try again.' });
  }
}
databaseProblems.ORDER_CANCELLED = [409, 'This order was cancelled, so it cannot be changed.'];
databaseProblems.OWNER_APPROVES = [403, 'Only the owner can approve orders.'];
databaseProblems.MORE_THAN_OWED = [409, 'That is more than is owed on this order. Look at the new amount owed and try again.'];
databaseProblems.HAS_PAYMENTS = [409, 'This order has payments on it, so it cannot be cancelled. Reverse the payments first.'];
databaseProblems.ALREADY_REVERSED = [409, 'This payment was already reversed.'];
databaseProblems.PARTS_DO_NOT_ADD_UP = [500, 'Something went wrong. Please try again.'];
databaseProblems.HAS_DELIVERIES = [409, 'Goods have already left for this order, so it cannot be cancelled.'];
databaseProblems.NOT_ENOUGH_IN_STORE = [409, 'There is not enough in the store for this. Add the new stock first, or load less.'];
databaseProblems.NOT_APPROVED_YET = [409, 'This order is waiting for the owner’s approval, so it cannot be delivered yet.'];
databaseProblems.PAY_FIRST = [409, 'This customer pays first. Record their payment before the goods leave.'];
databaseProblems.NOT_IN_ORDER = [409, 'That product is not in this order.'];
databaseProblems.MORE_THAN_ORDERED = [409, 'That is more than is left to deliver on this order. Look again and retry.'];
databaseProblems.DELIVERY_CLOSED = [409, 'This delivery was already confirmed or cancelled.'];
databaseProblems.CONFIRM_EVERY_LINE = [422, 'Say what happened to every product on the delivery.'];
