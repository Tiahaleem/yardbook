'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { OrderForm } from '@/components/order-form';

function NewOrder() {
  const customer = useSearchParams().get('customer');
  return <OrderForm startCustomer={customer && /^[0-9a-f-]{36}$/i.test(customer) ? customer : undefined} />;
}

export default function NewOrderPage() {
  return <Suspense><NewOrder /></Suspense>;
}
