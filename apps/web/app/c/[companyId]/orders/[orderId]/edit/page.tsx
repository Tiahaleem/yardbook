'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCompany } from '@/components/company-context';
import { OrderForm } from '@/components/order-form';
import { Loading } from '@/components/ui';
import { useLoad } from '@/lib/client';
import { orderNo, type OrderView } from '@/lib/orders';

export default function EditOrderPage() {
  const { company } = useCompany();
  const { orderId } = useParams<{ orderId: string }>();
  const { data, error, reload } = useLoad<OrderView>(`/companies/${company.id}/orders/${orderId}`);
  if (!data) return <Loading error={error} retry={reload} />;
  if (!data.can.edit) {
    return (
      <section className="card narrow">
        <h1>{orderNo(data.order.number)} cannot be changed</h1>
        <p className="muted">{data.order.status === 'CANCELLED' ? 'It was cancelled.' : 'Only the owner, a manager or the person who took it can change it.'}</p>
        <Link className="button second" href={`/c/${company.id}/orders/${orderId}`}>Back to the order</Link>
      </section>
    );
  }
  return <OrderForm key={data.order.revision} editing={data} />;
}
