'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { GuideSteps } from '@/components/help';
import { guidesFor, POPULAR, type Guide } from '@/lib/help';

// Set these when the app goes live, so people can reach a real person. Empty means the box is hidden.
const SUPPORT_WHATSAPP = process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? '';
const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? '';

const plain = (g: Guide) => [g.title, g.sub, g.intro ?? '', g.tip ?? '', ...g.steps].join(' ').replace(/\*\*/g, '').toLowerCase();

function Help() {
  const { company, me } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const mine = useMemo(() => guidesFor(me.role), [me.role]);
  const asked = params.get('topic');
  const [search, setSearch] = useState('');
  const chosen = mine.find((g) => g.id === asked);
  const base = `/c/${company.id}`;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? mine.filter((g) => words.every((w) => plain(g).includes(w))) : [];
  const popular = POPULAR.map((id) => mine.find((g) => g.id === id)).filter((g): g is Guide => !!g);
  const sections = [...new Set(mine.map((g) => g.section))];
  const pick = (id: string) => router.push(`${base}/help?topic=${id}`, { scroll: false });

  const row = (g: Guide, n?: number) => (
    <li key={g.id}>
      <button type="button" aria-current={chosen?.id === g.id ? 'true' : undefined} onClick={() => pick(g.id)}>
        {n !== undefined && <span className="n" aria-hidden="true">{n}</span>}
        <span><b>{g.title}</b><small>{g.sub}</small></span>
      </button>
    </li>
  );

  return (
    <>
      <div className="page-top">
        <div>
          <h1>How can we help, {me.name.split(' ')[0]}?</h1>
          <p className="lead">Short steps for everything in the app. Every screen also has a small “How do I…?” link with the steps for that screen.</p>
        </div>
      </div>
      <input className="search" type="search" aria-label="Search help" placeholder="Search, for example: part payment, broken, VAT"
        value={search} onChange={(e) => setSearch(e.target.value)} />

      <div className={chosen ? 'help-grid has-topic' : 'help-grid'}>
        <nav className="card help-list" aria-label="Help topics">
          {words.length ? (
            found.length ? <ul>{found.map((g) => row(g))}</ul> : <p className="muted">Nothing matches “{search.trim()}”. Try another word.</p>
          ) : (
            <>
              <h2>Popular</h2>
              <ul>{popular.map((g, i) => row(g, i + 1))}</ul>
              {sections.map((s) => (
                <div key={s}>
                  <h2>{s}</h2>
                  <ul>{mine.filter((g) => g.section === s && !POPULAR.includes(g.id)).map((g) => row(g))}</ul>
                </div>
              ))}
            </>
          )}
        </nav>

        <div className="stack">
          {chosen ? (
            <section className="card" aria-live="polite">
              <button type="button" className="text-button left phone-only" onClick={() => router.push(`${base}/help`, { scroll: false })}>← All topics</button>
              <h2 className="guide-title">{chosen.title}</h2>
              <GuideSteps g={chosen} base={base} />
            </section>
          ) : (
            <section className="card wide-only-block">
              <h2>Choose a topic</h2>
              <p className="muted">Pick something from the list, or search for what you want to do.</p>
            </section>
          )}
          {(SUPPORT_WHATSAPP || SUPPORT_EMAIL) && (
            <section className="card">
              <h2>Still stuck?</h2>
              <p className="muted">Message us and a real person will reply.</p>
              <div className="quick">
                {SUPPORT_WHATSAPP && <a className="button" target="_blank" rel="noreferrer" href={`https://wa.me/${SUPPORT_WHATSAPP.replace(/\D/g, '')}`}>Chat on WhatsApp</a>}
                {SUPPORT_EMAIL && <a className="button second" href={`mailto:${SUPPORT_EMAIL}`}>Send an email</a>}
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

export default function HelpPage() {
  return <Suspense><Help /></Suspense>;
}
