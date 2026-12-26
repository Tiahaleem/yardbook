import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// A customer's private link: never listed by search engines, and the link is never passed on to other sites.
export const metadata: Metadata = { title: 'Your document', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function DocLayout({ children }: { children: ReactNode }) {
  return children;
}
