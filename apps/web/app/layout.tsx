import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import { PageChange } from '@/components/page-change';
import { THEME_SCRIPT } from '@/lib/theme-script';
import { AppStatus } from '@/components/app-install';
import { INSTALL_SCRIPT } from '@/lib/app-install';
import '@fontsource-variable/inter/index.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Yardbook', template: '%s · Yardbook' },
  description: 'Orders, deliveries and payments for companies that sell building materials.',
  applicationName: 'Yardbook',
  // On iPhone, "Add to Home Screen" opens Yardbook full screen with this name under the icon.
  appleWebApp: { capable: true, title: 'Yardbook', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0E1A4D' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-NG" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INSTALL_SCRIPT }} />
      </head>
      <body>{children}<AppStatus /><Suspense fallback={null}><PageChange /></Suspense></body>
    </html>
  );
}
