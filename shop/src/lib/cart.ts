import 'server-only';

import { cookies } from 'next/headers';

import { cookieSettings } from './origin';

/** Product ID to quantity. */
export type Cart = Map<number, number>;

export const MAX_LINES = 30;
export const MAX_QUANTITY = 20;
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** The cart lives in a cookie as `<product id>:<quantity>` pairs, so it needs no table or account. */
export async function readCart(): Promise<Cart> {
  const { name } = await cookieSettings('shop_cart');
  const raw = (await cookies()).get(name)?.value ?? '';
  const cart: Cart = new Map();
  for (const pair of raw.split(',')) {
    const [id, quantity] = pair.split(':').map(Number);
    if (Number.isInteger(id) && id! > 0 && Number.isInteger(quantity) && quantity! > 0) {
      cart.set(id!, Math.min(quantity!, MAX_QUANTITY));
    }
    if (cart.size >= MAX_LINES) break;
  }
  return cart;
}

export async function writeCart(cart: Cart): Promise<void> {
  const { name, options } = await cookieSettings('shop_cart');
  const value = [...cart]
    .filter(([, quantity]) => quantity > 0)
    .slice(0, MAX_LINES)
    .map(([id, quantity]) => `${id}:${Math.min(quantity, MAX_QUANTITY)}`)
    .join(',');
  (await cookies()).set(name, value, { ...options, maxAge: value ? MAX_AGE_SECONDS : 0 });
}

export function cartCount(cart: Cart): number {
  let count = 0;
  for (const quantity of cart.values()) count += quantity;
  return count;
}
