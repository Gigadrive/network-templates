import { relations, sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' });

/** Something the shop sells. Prices are whole minor units (cents) of the shop's CURRENCY. */
export const products = sqliteTable(
  'products',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    priceCents: integer('price_cents').notNull(),
    stock: integer('stock').notNull().default(0),
    /** Hidden products stay in the admin and in old orders, but not in the storefront. */
    visible: integer('visible', { mode: 'boolean' }).notNull().default(true),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [check('products_stock_not_negative', sql`${table.stock} >= 0`)],
);

/** A photo of a product. The one with the lowest position is the cover. */
export const productPhotos = sqliteTable(
  'product_photos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** The object's key in the `photos` bucket, or in .local-photos/ in development. */
    key: text('key').notNull(),
    /** Where the browser loads it from: the bucket's CDN URL, or /local-photos/<key>. */
    url: text('url').notNull(),
    /** The File Storage object ID, used to delete it. Empty in development. */
    objectId: text('object_id'),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('product_photos_product_idx').on(table.productId, table.position)],
);

export const ORDER_STATUSES = ['pending', 'paid', 'shipped', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_METHODS = ['transfer', 'pickup'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const orders = sqliteTable(
  'orders',
  {
    /** Also the order number the buyer sees. */
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** The secret in the buyer's order page URL, /orders/<token>. */
    token: text('token').notNull().unique(),
    status: text('status', { enum: ORDER_STATUSES }).notNull().default('pending'),
    paymentMethod: text('payment_method', { enum: PAYMENT_METHODS }).notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    /** The postal address for a shipped order. Empty for pickup. */
    address: text('address').notNull().default(''),
    note: text('note').notNull().default(''),
    totalCents: integer('total_cents').notNull(),
    /** The currency the order was placed in, so changing CURRENCY later does not relabel it. */
    currency: text('currency').notNull(),
    /** When an unpaid order gives its items back. Null when HOLD_HOURS is 0. */
    holdUntil: timestamp('hold_until'),
    createdAt: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    paidAt: timestamp('paid_at'),
    shippedAt: timestamp('shipped_at'),
    cancelledAt: timestamp('cancelled_at'),
    /** Why it was cancelled: by the owner, or released because it stayed unpaid. */
    cancelReason: text('cancel_reason'),
  },
  (table) => [index('orders_status_idx').on(table.status, table.createdAt)],
);

/** One line of an order, with the name and price copied at checkout. */
export const orderItems = sqliteTable(
  'order_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** Null once the product is deleted; the copied name and price stay. */
    productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (table) => [index('order_items_order_idx').on(table.orderId)],
);

export type Product = typeof products.$inferSelect;
export type ProductPhoto = typeof productPhotos.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;

export const productsRelations = relations(products, ({ many }) => ({ photos: many(productPhotos) }));
export const productPhotosRelations = relations(productPhotos, ({ one }) => ({
  product: one(products, { fields: [productPhotos.productId], references: [products.id] }),
}));
export const ordersRelations = relations(orders, ({ many }) => ({ items: many(orderItems) }));
export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
}));
