import 'server-only';

import { randomBytes } from 'node:crypto';

import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { orderItems, orders, products, type Order, type OrderItem, type OrderStatus, type PaymentMethod } from '@/db/schema';

import type { Cart } from './cart';
import { config } from './config';
import { orderQueue } from './queue';

export type OrderWithItems = Order & { items: OrderItem[] };

export type CheckoutInput = {
  name: string;
  email: string;
  paymentMethod: PaymentMethod;
  address: string;
  note: string;
};

/** Thrown inside the checkout transaction when a product has fewer left than the cart holds. */
export class OutOfStockError extends Error {
  constructor(readonly productId: number) {
    super(`Product ${productId} does not have enough stock.`);
  }
}

/**
 * Takes the stock and records the order in one transaction. Each line takes its items with
 * `UPDATE ... SET stock = stock - n WHERE stock >= n`, which the database runs one writer at a
 * time: when two buyers want the last item, one update matches and the other matches no row,
 * and that buyer's whole order is rolled back.
 */
export async function placeOrder(cart: Cart, input: CheckoutInput): Promise<Order> {
  const now = new Date();
  const holdUntil = config.holdHours > 0 ? new Date(now.getTime() + config.holdHours * 3_600_000) : null;

  const order = await db.transaction(
    async (tx) => {
      const lines: { productId: number; name: string; unitPriceCents: number; quantity: number }[] = [];
      for (const [productId, quantity] of cart) {
        const [taken] = await tx
          .update(products)
          .set({ stock: sql`${products.stock} - ${quantity}`, updatedAt: now })
          .where(and(eq(products.id, productId), eq(products.visible, true), gte(products.stock, quantity)))
          .returning({ name: products.name, priceCents: products.priceCents });
        if (!taken) throw new OutOfStockError(productId);
        lines.push({ productId, name: taken.name, unitPriceCents: taken.priceCents, quantity });
      }

      const [created] = await tx
        .insert(orders)
        .values({
          token: randomBytes(18).toString('base64url'),
          paymentMethod: input.paymentMethod,
          name: input.name,
          email: input.email,
          address: input.address,
          note: input.note,
          totalCents: lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0),
          currency: config.currency,
          holdUntil,
          createdAt: now,
        })
        .returning();
      await tx.insert(orderItems).values(lines.map((line) => ({ ...line, orderId: created!.id })));
      return created!;
    },
    { behavior: 'immediate' },
  );

  if (holdUntil) await scheduleRelease(order.id, holdUntil);
  return order;
}

/** Asks the queue to deliver a message for this order when its hold ends. */
async function scheduleRelease(orderId: number, at: Date): Promise<void> {
  // Only a deployed Function sends. The queue delivers to the deployment, whose database is not the
  // one on your machine, so a message from local development would release the wrong order.
  if (!process.env.GIGADRIVE_DEPLOYMENT_ID) {
    console.info(`Order ${orderId} is not released automatically outside a deployment.`);
    return;
  }
  try {
    // The key makes a retried send a no-op instead of a second message.
    await orderQueue.send({ orderId }, { at, deduplicationKey: `release-order-${orderId}` });
  } catch (error) {
    // The order is already placed. It then stays reserved until the owner cancels it.
    console.error(`Could not schedule the release of order ${orderId}`, error);
  }
}

/** Moves an order on, but only from the states listed: two clicks cannot move it twice. */
async function transition(id: number, from: OrderStatus[], set: Partial<Order>): Promise<boolean> {
  const updated = await db
    .update(orders)
    .set(set)
    .where(and(eq(orders.id, id), inArray(orders.status, from)))
    .returning({ id: orders.id });
  return updated.length > 0;
}

export const markPaid = (id: number) => transition(id, ['pending'], { status: 'paid', paidAt: new Date() });
export const markShipped = (id: number) => transition(id, ['paid'], { status: 'shipped', shippedAt: new Date() });

/** Cancels an order that has not shipped and puts its items back into stock, in one transaction. */
export async function cancelOrder(id: number, reason: 'owner' | 'unpaid'): Promise<boolean> {
  return db.transaction(
    async (tx) => {
      const from: OrderStatus[] = reason === 'unpaid' ? ['pending'] : ['pending', 'paid'];
      const [cancelled] = await tx
        .update(orders)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason })
        .where(and(eq(orders.id, id), inArray(orders.status, from)))
        .returning({ id: orders.id });
      if (!cancelled) return false;
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, id));
      for (const item of items) {
        if (item.productId === null) continue; // The product was deleted since.
        await tx
          .update(products)
          .set({ stock: sql`${products.stock} + ${item.quantity}` })
          .where(eq(products.id, item.productId));
      }
      return true;
    },
    { behavior: 'immediate' },
  );
}

export async function getOrderByToken(token: string): Promise<OrderWithItems | undefined> {
  return db.query.orders.findFirst({ where: eq(orders.token, token), with: { items: true } });
}

export async function getOrder(id: number): Promise<OrderWithItems | undefined> {
  return db.query.orders.findFirst({ where: eq(orders.id, id), with: { items: true } });
}

export async function listOrders(status?: OrderStatus): Promise<OrderWithItems[]> {
  return db.query.orders.findMany({
    where: status ? eq(orders.status, status) : undefined,
    orderBy: [desc(orders.createdAt), desc(orders.id)],
    with: { items: true },
    limit: 200,
  });
}

/** How many orders are in each state, for the admin's tabs. */
export async function countOrders(): Promise<Record<OrderStatus, number>> {
  const rows = await db
    .select({ status: orders.status, count: sql<number>`count(*)` })
    .from(orders)
    .groupBy(orders.status);
  const counts: Record<OrderStatus, number> = { pending: 0, paid: 0, shipped: 0, cancelled: 0 };
  for (const row of rows) counts[row.status] = Number(row.count);
  return counts;
}
