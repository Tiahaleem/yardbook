'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Loading, PublicPage } from '@/components/ui';
import { lastCompany } from '@/lib/app-install';

/** Where each app shortcut leads, inside the company used last. */
const places: Record<string, (base: string) => string> = {
  home: (base) => base,
  'new-order': (base) => `${base}/orders/new`,
  payment: (base) => `${base}/payments/new`,
  owing: (base) => `${base}/orders?show=unpaid`,
};

/** The app icon and its shortcuts open here, then go straight on to the right page. */
export default function Go() {
  const { where } = useParams<{ where: string }>();
  const router = useRouter();
  useEffect(() => {
    const id = lastCompany();
    const place = places[where];
    // Nobody has opened a company on this phone yet: the company list sends them on (or to log in).
    router.replace(id && place ? place(`/c/${id}`) : '/companies');
  }, [where, router]);
  return <PublicPage title="Opening Yardbook"><Loading /></PublicPage>;
}
