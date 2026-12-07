import 'server-only';

import { queue } from '@gigadrive/sdk';

/**
 * The `orders` push queue from gigadrive.yaml. Checkout sends one message per unpaid order, delayed
 * until its hold ends; /api/queues/orders receives it. Inside a Function, sending authenticates
 * with the Function's own credential, and receiving checks the platform's signature.
 */
export const orderQueue = queue<{ orderId: number }>('orders', {
  validate: (payload) => {
    const orderId = (payload as { orderId?: unknown } | null)?.orderId;
    if (typeof orderId !== 'number' || !Number.isInteger(orderId) || orderId <= 0) {
      throw new Error('The message has no order ID.');
    }
    return { orderId };
  },
});
