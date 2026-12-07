import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { StatusBadge } from '@/components/status-badge';
import { formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { getOrder } from '@/lib/orders';

import { updateOrderStatus } from '../../actions';
import { AdminBar } from '../../admin-bar';
import { ConfirmButton, SubmitButton } from '../../confirm-button';
import { adminGate } from '../../gate';

export const metadata: Metadata = { title: 'Order', robots: { index: false } };

export default async function AdminOrderPage({ params }: PageProps<'/admin/orders/[id]'>) {
  const gate = await adminGate();
  if (gate) return gate;

  const id = Number((await params).id);
  const order = Number.isInteger(id) && id > 0 ? await getOrder(id) : undefined;
  if (!order) notFound();
  const money = (cents: number) => formatMoney(cents, order.currency);
  const pickup = order.paymentMethod === 'pickup';

  return (
    <>
      <AdminBar current="orders" />
      <Link href="/admin" className="back">
        ← All orders
      </Link>
      <div className="page-head">
        <div>
          <h1>Order {order.id}</h1>
          <StatusBadge order={order} />
        </div>
      </div>

      <div className="two-col">
        <section className="card">
          <table className="summary-table">
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.quantity} × {item.productId ? <Link href={`/admin/products/${item.productId}`}>{item.name}</Link> : item.name}
                    <div className="muted small">{money(item.unitPriceCents)} each</div>
                  </td>
                  <td className="num">{money(item.unitPriceCents * item.quantity)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{money(order.totalCents)}</td>
              </tr>
            </tfoot>
          </table>

          {(order.status === 'pending' || order.status === 'paid') && (
            <div className="actions-row">
              <form action={updateOrderStatus} className="inline-form">
                <input type="hidden" name="orderId" value={order.id} />
                <input type="hidden" name="to" value={order.status === 'pending' ? 'paid' : 'shipped'} />
                <SubmitButton className="primary">
                  {order.status === 'pending'
                    ? pickup
                      ? 'Mark as paid'
                      : 'Payment received'
                    : pickup
                      ? 'Mark as picked up'
                      : 'Mark as shipped'}
                </SubmitButton>
              </form>
              <form action={updateOrderStatus} className="inline-form">
                <input type="hidden" name="orderId" value={order.id} />
                <input type="hidden" name="to" value="cancelled" />
                <ConfirmButton
                  className="ghost danger-text"
                  question={`Cancel order ${order.id}? Its items go back into stock.${order.status === 'paid' ? ' Refund the buyer yourself.' : ''}`}
                >
                  Cancel order
                </ConfirmButton>
              </form>
            </div>
          )}
        </section>

        <section className="card stack">
          <dl className="detail-list">
            <dt>Buyer</dt>
            <dd>{order.name}</dd>
            <dt>Email</dt>
            <dd>
              <a href={`mailto:${order.email}?subject=${encodeURIComponent(`Order ${order.id}`)}`}>{order.email}</a>
            </dd>
            <dt>Payment</dt>
            <dd>{pickup ? 'On pickup' : 'Bank transfer'}</dd>
            {order.address && (
              <>
                <dt>Ship to</dt>
                <dd className="pre-line">{order.address}</dd>
              </>
            )}
            {order.note && (
              <>
                <dt>Note</dt>
                <dd className="pre-line">{order.note}</dd>
              </>
            )}
          </dl>
          <ul className="timeline muted">
            <li>Placed {formatDateTime(order.createdAt)}</li>
            {order.status === 'pending' && order.holdUntil && (
              <li>
                {pickup ? 'Held until' : 'Payment due by'} {formatDateTime(order.holdUntil)}, then cancelled
              </li>
            )}
            {order.paidAt && <li>Paid {formatDateTime(order.paidAt)}</li>}
            {order.shippedAt && (
              <li>
                {pickup ? 'Picked up' : 'Shipped'} {formatDateTime(order.shippedAt)}
              </li>
            )}
            {order.cancelledAt && (
              <li>
                Cancelled {formatDateTime(order.cancelledAt)}
                {order.cancelReason === 'unpaid' ? ', unpaid after the hold' : ''}
              </li>
            )}
          </ul>
        </section>
      </div>
    </>
  );
}
