import type { Order } from '@/db/schema';

export function statusLabel(order: Pick<Order, 'status' | 'paymentMethod' | 'cancelReason'>): string {
  switch (order.status) {
    case 'pending':
      return order.paymentMethod === 'pickup' ? 'Awaiting pickup' : 'Awaiting payment';
    case 'paid':
      return order.paymentMethod === 'pickup' ? 'Paid' : 'Paid, to ship';
    case 'shipped':
      return order.paymentMethod === 'pickup' ? 'Picked up' : 'Shipped';
    case 'cancelled':
      return order.cancelReason === 'unpaid' ? 'Cancelled, unpaid' : 'Cancelled';
  }
}

/** Colour only for the states that need the owner's attention: waiting for money, and ready to ship. */
export function StatusBadge({ order }: { order: Pick<Order, 'status' | 'paymentMethod' | 'cancelReason'> }) {
  return <span className={`badge ${order.status}`}>{statusLabel(order)}</span>;
}
