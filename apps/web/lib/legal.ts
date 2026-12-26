import { APP_NAME } from '@/lib/brand';

/** Who runs the app, for the Terms and Privacy pages. Change these in one place. */
export const LEGAL = {
  app: APP_NAME,
  operator: 'Spider Tech',
  place: 'Lagos, Nigeria',
  updated: '22 December 2026',
  // Set NEXT_PUBLIC_SUPPORT_EMAIL before going live, so people can reach you about their data.
  email: process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? '',
};
