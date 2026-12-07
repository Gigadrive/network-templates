import { eq } from 'drizzle-orm';

import { RetryLaterError } from '@gigadrive/sdk';

import { db } from '@/db';
import { orders } from '@/db/schema';
import { cancelOrder } from '@/lib/orders';
import { orderQueue } from '@/lib/queue';

/**
 * The push consumer of the `orders` queue. The platform posts each message here, signed, when the
 * order's hold ends. The handler answers 401 to anything without a valid signature.
 */
export const POST = orderQueue.handler(async ({ orderId }) => {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  // Paid, shipped, cancelled or deleted: nothing to release. Returning acknowledges the message.
  if (!order || order.status !== 'pending' || !order.holdUntil) return;
  const wait = order.holdUntil.getTime() - Date.now();
  if (wait > 1000) throw new RetryLaterError(Math.ceil(wait / 1000));
  const released = await cancelOrder(orderId, 'unpaid');
  if (released) console.info(`Released order ${orderId}: unpaid after its hold.`);
});
