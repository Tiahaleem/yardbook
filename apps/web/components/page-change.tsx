'use client';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Mark } from '@/components/ui';

/**
 * When someone opens another page and it takes more than a quarter second to appear,
 * the logo fades in at the centre, then fades out as the new page arrives.
 * Fast page changes show nothing, so staff are never slowed down.
 */
export function PageChange() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const [phase, setPhase] = useState<'off' | 'on' | 'leaving'>('off');
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const where = useRef(path + '?' + query);

  // The new page has arrived: fade the logo out.
  useEffect(() => {
    where.current = path + '?' + query;
    clearTimeout(wait.current);
    setPhase((p) => (p === 'on' ? 'leaving' : 'off'));
  }, [path, query]);

  useEffect(() => {
    if (phase !== 'leaving') return;
    const t = setTimeout(() => setPhase('off'), 200);
    return () => clearTimeout(t);
  }, [phase]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Listening early (capture), because the app's links cancel the browser's own page load to switch pages faster.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname + '?' + url.searchParams.toString() === where.current) return; // same page, or a #jump
      clearTimeout(wait.current);
      wait.current = setTimeout(() => setPhase('on'), 250);
    };
    document.addEventListener('click', onClick, true);
    return () => { document.removeEventListener('click', onClick, true); clearTimeout(wait.current); };
  }, []);

  if (phase === 'off') return null;
  return (
    <div className={phase === 'on' ? 'page-change' : 'page-change leaving'} role="status">
      <span className="logo-pulse"><Mark size={84} /></span>
      <span className="page-change-name">Yard<span className="brand-book">book</span></span>
      <span className="visually-hidden">Opening the page…</span>
    </div>
  );
}
