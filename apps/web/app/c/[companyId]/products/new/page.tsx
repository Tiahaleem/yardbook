'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useCompany } from '@/components/company-context';
import { ProductForm } from '@/components/product-form';
import { newRequestId } from '@/lib/catalogue';
import { HowTo } from '@/components/help';

export default function NewProductPage() {
  const { company, me, refresh } = useCompany();
  const router = useRouter();
  const [requestId, setRequestId] = useState(newRequestId);
  const [saved, setSaved] = useState('');
  const base = `/c/${company.id}/products`;

  if (me.role === 'SALES') return <p className="note">Only a manager or the owner can add products.</p>;

  return (
    <div className="stack narrow">
      <Link href={base}>← Back to products</Link>
      <h1>New product</h1>
          <HowTo topic="add-product" />
      <div role="status">{saved && <p className="good">Saved {saved}. Add the next one.</p>}</div>
      <ProductForm key={requestId} path={`/companies/${company.id}/products`} requestId={requestId} onSaved={({ id, again, name }) => {
        void refresh();
        if (again) {
          setSaved(name);
          setRequestId(newRequestId());
          window.scrollTo(0, 0);
        } else {
          router.push(`${base}/${id}`);
        }
      }} />
    </div>
  );
}
