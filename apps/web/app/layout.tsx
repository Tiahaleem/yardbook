import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import { PageChange } from '@/components/page-change';
import { THEME_SCRIPT } from '@/components/theme';
import '@fontsource-variable/inter/index.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Yardbook', template: '%s · Yardbook' },
  description: 'Orders, deliveries and payments for companies that sell building materials.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0E1A4D' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-NG" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body>{children}<Suspense fallback={null}><PageChange /></Suspense></body>
    </html>
  );
}
