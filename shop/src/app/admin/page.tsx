import type { Metadata } from 'next';
import Link from 'next/link';

import { ORDER_STATUSES, type OrderStatus } from '@/db/schema';
import { StatusBadge } from '@/components/status-badge';
import { formatDate } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { countOrders, listOrders } from '@/lib/orders';

import { AdminBar } from './admin-bar';
import { adminGate } from './gate';

export const metadata: Metadata = { title: 'Orders', robots: { index: false } };

const FILTERS: { status: OrderStatus | undefined; label: string }[] = [
  { status: undefined, label: 'All' },
  { status: 'pending', label: 'Awaiting payment' },
  { status: 'paid', label: 'To ship' },
  { status: 'shipped', label: 'Shipped' },
  { status: 'cancelled', label: 'Cancelled' },
];

export default async function OrdersPage({ searchParams }: PageProps<'/admin'>) {
  const gate = await adminGate();
  if (gate) return gate;

  const raw = (await searchParams).status;
  const status = ORDER_STATUSES.find((s) => s === raw);
  const [orders, counts] = await Promise.all([listOrders(status), countOrders()]);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return (
    <>
      <AdminBar current="orders" />
      <div className="page-head">
        <h1>Orders</h1>
      </div>
      <nav className="filters" aria-label="Filter orders">
        {FILTERS.map((filter) => (
          <Link
            key={filter.label}
            href={filter.status ? `/admin?status=${filter.status}` : '/admin'}
            aria-current={filter.status === status}
          >
            {filter.label}
            <span className="n">{filter.status ? counts[filter.status] : total}</span>
          </Link>
        ))}
      </nav>

      {orders.length === 0 ? (
        <div className="card empty">
          <h2>{total === 0 ? 'No orders yet' : 'Nothing here'}</h2>
          <p className="muted">
            {total === 0
              ? 'Orders show up here as soon as someone checks out.'
              : 'No order is in this state right now.'}
          </p>
        </div>
      ) : (
        <div className="card table-card">
          <table className="data">
            <thead>
              <tr>
                <th>Order</th>
                <th>Placed</th>
                <th>Buyer</th>
                <th>Items</th>
                <th>Payment</th>
                <th>Status</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>
                    <Link href={`/admin/orders/${order.id}`} className="row-link">
                      #{order.id}
                    </Link>
                  </td>
                  <td className="muted">{formatDate(order.createdAt)}</td>
                  <td>{order.name}</td>
                  <td className="muted">
                    {order.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}
                  </td>
                  <td className="muted">{order.paymentMethod === 'pickup' ? 'On pickup' : 'Transfer'}</td>
                  <td>
                    <StatusBadge order={order} />
                  </td>
                  <td className="num">{formatMoney(order.totalCents, order.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
