import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { StatusBadge } from '@/components/status-badge';
import { config } from '@/lib/config';
import { formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { getOrderByToken } from '@/lib/orders';

// The URL is the buyer's only key to this page: keep it out of search engines and referrers.
export const metadata: Metadata = { title: 'Your order', robots: { index: false }, referrer: 'no-referrer' };

export default async function OrderPage({ params }: PageProps<'/orders/[token]'>) {
  const { token } = await params;
  if (!/^[\w-]{20,40}$/.test(token)) notFound();
  const order = await getOrderByToken(token);
  if (!order) notFound();

  const money = (cents: number) => formatMoney(cents, order.currency);
  const reference = `Order ${order.id}`;

  return (
    <div className="checkout">
      <section className="stack">
        <div className="order-head">
          <p className="muted small" style={{ marginBottom: 4 }}>
            Order {order.id} · {formatDateTime(order.createdAt)}
          </p>
          <h1>
            {order.status === 'pending' && 'Thank you, your order is in'}
            {order.status === 'paid' && 'Payment received'}
            {order.status === 'shipped' && (order.paymentMethod === 'pickup' ? 'Picked up' : 'On its way')}
            {order.status === 'cancelled' && 'This order was cancelled'}
          </h1>
          <StatusBadge order={order} />
        </div>

        {order.status === 'pending' && order.paymentMethod === 'transfer' && (
          <div className="pay-box">
            <h2>Pay by bank transfer</h2>
            <p className="muted" style={{ margin: 0 }}>
              We ship as soon as the money arrives. Bookmark this page to check on your order.
            </p>
            <dl>
              <dt>Amount</dt>
              <dd>
                <strong>{money(order.totalCents)}</strong>
              </dd>
              <dt>Reference</dt>
              <dd>
                <strong>{reference}</strong>
              </dd>
              <dt>Pay to</dt>
              <dd className="pre-line">{config.bankTransferDetails ?? 'Ask the shop for its bank details.'}</dd>
              {order.holdUntil && (
                <>
                  <dt>Pay by</dt>
                  <dd>{formatDateTime(order.holdUntil)}, or the order is cancelled</dd>
                </>
              )}
            </dl>
          </div>
        )}

        {order.status === 'pending' && order.paymentMethod === 'pickup' && (
          <div className="pay-box">
            <h2>Pay when you pick it up</h2>
            <p className="pre-line" style={{ margin: '8px 0 0' }}>
              {config.pickupDetails ?? 'Ask the shop when to collect it.'}
            </p>
            <dl>
              <dt>Amount</dt>
              <dd>
                <strong>{money(order.totalCents)}</strong>
              </dd>
              <dt>Mention</dt>
              <dd>
                <strong>{reference}</strong>
              </dd>
              {order.holdUntil && (
                <>
                  <dt>Collect by</dt>
                  <dd>{formatDateTime(order.holdUntil)}</dd>
                </>
              )}
            </dl>
          </div>
        )}

        {order.status === 'cancelled' && (
          <p className="notice">
            {order.cancelReason === 'unpaid'
              ? 'The payment did not arrive in time, so the items went back on sale.'
              : 'The shop cancelled this order. Get in touch if you have questions.'}
          </p>
        )}

        <p>
          <Link href="/">Continue shopping</Link>
        </p>
      </section>

      <section className="card">
        <h2>Summary</h2>
        <table className="summary-table">
          <tbody>
            {order.items.map((item) => (
              <tr key={item.id}>
                <td>
                  {item.quantity} × {item.name}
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
        <dl className="detail-list" style={{ marginTop: 20 }}>
          <dt>Name</dt>
          <dd>{order.name}</dd>
          <dt>Email</dt>
          <dd>{order.email}</dd>
          {order.address && (
            <>
              <dt>Ship to</dt>
              <dd className="pre-line">{order.address}</dd>
            </>
          )}
        </dl>
      </section>
    </div>
  );
}
