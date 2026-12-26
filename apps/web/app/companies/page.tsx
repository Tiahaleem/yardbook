'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Loading, PublicPage } from '@/components/ui';
import { api, asApiError, roleName, type ApiError, type Role } from '@/lib/client';

interface Mine { id: string; name: string; role: Role; practice: boolean }

export default function CompaniesPage() {
  const router = useRouter();
  const [companies, setCompanies] = useState<Mine[]>();
  const [error, setError] = useState<ApiError>();
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let current = true;
    setError(undefined);
    api<{ companies: Mine[] }>('/me').then(({ companies: mine }) => {
      if (!current) return;
      const choosing = window.location.search.includes('choose');
      const real = mine.filter((c) => !c.practice);
      // From the practice company's "Go to my company": straight there when there is only one.
      const only = mine.length === 1 && !choosing ? mine[0] : window.location.search.includes('real') && real.length === 1 ? real[0] : undefined;
      // Someone new (for example, straight back from Google) goes on to set up their company.
      if (mine.length === 0 && !choosing) router.replace('/companies/new?first');
      else if (only) router.replace(`/c/${only.id}`);
      else setCompanies(mine);
    }).catch((e) => {
      if (!current) return;
      const problem = asApiError(e);
      if (problem.status === 401) router.replace('/login');
      else setError(problem);
    });
    return () => { current = false; };
  }, [router, tries]);

  if (!companies) return <PublicPage title="Your companies"><Loading error={error} retry={() => setTries(tries + 1)} /></PublicPage>;
  return (
    <PublicPage title="Your companies" lead={companies.length ? 'Choose the one you want to work in.' : 'You are not in any company yet. Create one, or ask the owner to send you a link.'}>
      {companies.map((c) => (
        <Link key={c.id} className="step" href={`/c/${c.id}`}><span><b>{c.name}</b><small>{c.practice ? 'Practice company · sample data' : roleName[c.role]}</small></span></Link>
      ))}
      <Link className="button second" href="/companies/new">+ Add {companies.length ? 'another' : 'a'} company</Link>
    </PublicPage>
  );
}
