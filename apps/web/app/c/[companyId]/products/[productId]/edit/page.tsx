'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCompany } from '@/components/company-context';
import { ProductForm } from '@/components/product-form';
import { Loading } from '@/components/ui';
import { productName, type Product } from '@/lib/catalogue';
import { useLoad } from '@/lib/client';

export default function EditProductPage() {
  const { company, me } = useCompany();
  const { productId } = useParams<{ productId: string }>();
  const router = useRouter();
  const { data, error, reload } = useLoad<{ product: Product }>(`/companies/${company.id}/products/${productId}`);
  const back = `/c/${company.id}/products/${productId}`;

  if (me.role === 'SALES') return <p className="note">Only a manager or the owner can change products.</p>;
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <div className="stack narrow">
      <Link href={back}>← Back</Link>
      <h1>Change {productName(data.product)}</h1>
      <ProductForm path={`/companies/${company.id}/products`} product={data.product} onSaved={() => router.push(back)} />
    </div>
  );
}
