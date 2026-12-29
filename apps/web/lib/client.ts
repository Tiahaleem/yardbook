'use client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';

let client: SupabaseClient | undefined;
/** Login only. All company records go through our own backend, never straight to Supabase. */
export const login = () => (client ??= createClient(
  // In the demo the address is only a path, so it works on any computer the demo runs on.
  new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!, window.location.origin).href, process.env.NEXT_PUBLIC_SUPABASE_KEY!,
  // PKCE: Google sends back a one-time code, never the login itself, in the web address.
  { auth: { flowType: 'pkce' } })).auth;

/** Opens Google's sign-in. Google sends the person back to /auth/done, which finishes the job. */
export async function withGoogle() {
  const { error } = await login().signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/auth/done`, queryParams: { prompt: 'select_account' } },
  });
  if (error) throw new ApiError(0, 'GOOGLE', 'We could not open Google. Check your internet and try again.');
}

/** The person's name as Google gave it, if they used Google. */
/** True in the practice demo, where emails go to a practice mailbox instead of being sent. */
export const isDemo = process.env.NEXT_PUBLIC_SUPABASE_URL === '/demo-login';

/** Sends a "reset your password" email. Supabase only sends it if the account exists, and says the same either way. */
export async function sendReset(email: string) {
  return login().resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/reset` });
}

export async function googleName() {
  const meta = (await login().getSession()).data.session?.user.user_metadata ?? {};
  return String(meta.full_name ?? meta.name ?? '').trim();
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields: Record<string, string> = {}) {
    super(message);
  }
}

export async function api<T>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' = 'GET', body?: unknown): Promise<T> {
  const token = (await login().getSession()).data.session?.access_token;
  let response: Response;
  try {
    response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/v1${path}`, {
      method,
      cache: 'no-store',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'We could not connect. Check your internet and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(response.status, data.code ?? 'UNEXPECTED', data.message ?? 'Something went wrong. Please try again.', data.fields);
  }
  return data as T;
}

export const asApiError = (e: unknown) =>
  e instanceof ApiError ? e : new ApiError(0, 'UNEXPECTED', 'Something went wrong. Please try again.');

/** Loads one page of data and ignores answers that arrive too late. `keep` leaves old results showing while a search updates. */
export function useLoad<T>(path: string, { keep = false } = {}) {
  const [state, setState] = useState<{ data?: T; error?: ApiError }>({});
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return; // nothing to load yet
    const mine = ++latest.current;
    try {
      const data = await api<T>(path);
      if (mine === latest.current) setState({ data });
    } catch (e) {
      const error = asApiError(e);
      // Keep what is on screen if only the internet dropped. Clear it if access was removed.
      if (mine === latest.current) setState((old) => (error.code === 'OFFLINE' ? { ...old, error } : { error }));
    }
  }, [path]);
  useEffect(() => {
    if (!keep) setState({});
    void reload();
    return () => { latest.current++; };
  }, [reload]);
  return { ...state, reload };
}

// Remembers an unfinished step while the person confirms their email.
const keys = { company: 'sitebalance.pendingCompany', invite: 'sitebalance.invite' } as const;
export function remember(key: keyof typeof keys, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(keys[key]);
    else localStorage.setItem(keys[key], value);
  } catch { /* private browsing can refuse storage */ }
}
export function recall(key: keyof typeof keys) {
  try { return localStorage.getItem(keys[key]); } catch { return null; }
}

/** After any login: finish an invite or a new company if one was started. Returns the page to open. */
export async function nextPage(): Promise<string> {
  if (recall('invite')) return '/invite';
  const pending = recall('company');
  if (pending) {
    const { id } = await api<{ id: string }>('/companies', 'POST', JSON.parse(pending));
    remember('company', null);
    return `/c/${id}`;
  }
  return '/companies';
}

const loginMessages: Record<string, string> = {
  invalid_credentials: 'The email or password is not correct.',
  user_already_exists: 'This email already has an account. Log in instead.',
  email_exists: 'This email already has an account. Log in instead.',
  email_not_confirmed: 'Open the email we sent you and confirm your address first.',
  weak_password: 'Choose a longer password that is harder to guess.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes and try again.',
  over_email_send_rate_limit: 'Too many emails were sent. Wait a few minutes and try again.',
  same_password: 'That is your old password. Choose a new one.',
  session_not_found: 'That link has expired. Ask for a new one.',
};
export const loginError = (e: { code?: string }) =>
  loginMessages[e.code ?? ''] ?? 'We could not connect. Check your internet and try again.';

export type Role = 'OWNER' | 'MANAGER' | 'SALES';
export const roleName: Record<Role, string> = { OWNER: 'Owner', MANAGER: 'Manager', SALES: 'Sales staff' };
export const roleHelp: Record<Role, string> = {
  SALES: 'Takes orders, records payments and loads deliveries. Sees every order, but can only change their own.',
  MANAGER: 'Everything sales staff do, plus products, stock, changing any order, reversing payments and all history.',
  OWNER: 'Everything, plus approving orders, staff, credit limits and company settings.',
};
export const when = (iso: string, time = true) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric',
  ...(time ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}) }).format(new Date(iso));
