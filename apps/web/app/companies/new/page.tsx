'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CompanyForm } from '@/components/company-form';
import { AuthPage } from '@/components/ui';

export default function NewCompanyPage() {
  const [first, setFirst] = useState(false);
  useEffect(() => setFirst(window.location.search.includes('first')), []);
  return first ? (
    <AuthPage side="signup" title="Tell us about your company" lead="Almost done. You will be the owner, and you can add staff after.">
      <CompanyForm />
      <p className="center muted small">Joining a company as staff? Open the link your boss sent you instead.</p>
    </AuthPage>
  ) : (
    <AuthPage side="signup" title="Add another company" lead="It gets its own private records and its own staff.">
      <CompanyForm />
      <p className="center"><Link href="/companies?choose">Back to my companies</Link></p>
    </AuthPage>
  );
}
