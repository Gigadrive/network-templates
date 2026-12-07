'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { db } from '@/db';
import { products, type PaymentMethod } from '@/db/schema';
import { MAX_QUANTITY, readCart, writeCart } from '@/lib/cart';
import { paymentMethods } from '@/lib/config';
import { OutOfStockError, placeOrder } from '@/lib/orders';

function positiveInt(value: FormDataEntryValue | null): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

export type AddState = { status: 'idle' } | { status: 'added' } | { status: 'error'; error: string };

export async function addToCart(_previous: AddState, formData: FormData): Promise<AddState> {
  const productId = positiveInt(formData.get('productId'));
  const quantity = positiveInt(formData.get('quantity'));
  if (!productId || !quantity) return { status: 'error', error: 'Choose how many you want.' };

  const product = await db.query.products.findFirst({ where: eq(products.id, productId) });
  if (!product || !product.visible) return { status: 'error', error: 'This product is no longer for sale.' };

  const cart = await readCart();
  const inCart = cart.get(productId) ?? 0;
  const limit = Math.min(product.stock, MAX_QUANTITY);
  if (inCart >= limit) {
    return {
      status: 'error',
      error: product.stock === 0 ? 'This just sold out.' : `Your cart already holds the most you can order (${limit}).`,
    };
  }
  cart.set(productId, Math.min(inCart + quantity, limit));
  await writeCart(cart);
  revalidatePath('/', 'layout');
  return { status: 'added' };
}

/** Changes a line's quantity; 0 removes it. */
export async function updateLine(formData: FormData): Promise<void> {
  const productId = positiveInt(formData.get('productId'));
  const quantity = Number(formData.get('quantity'));
  if (!productId || !Number.isInteger(quantity) || quantity < 0) return;
  const cart = await readCart();
  if (quantity === 0) cart.delete(productId);
  else cart.set(productId, Math.min(quantity, MAX_QUANTITY));
  await writeCart(cart);
  revalidatePath('/', 'layout');
}

export type CheckoutState = {
  error: string | null;
  values: { name: string; email: string; paymentMethod: string; address: string; note: string };
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function checkout(_previous: CheckoutState, formData: FormData): Promise<CheckoutState> {
  const values = {
    name: String(formData.get('name') ?? '').trim(),
    email: String(formData.get('email') ?? '').trim(),
    paymentMethod: String(formData.get('paymentMethod') ?? ''),
    address: String(formData.get('address') ?? '').trim(),
    note: String(formData.get('note') ?? '').trim(),
  };
  const fail = (error: string): CheckoutState => ({ error, values });

  const cart = await readCart();
  if (cart.size === 0) return fail('Your cart is empty.');
  if (!values.name || values.name.length > 100) return fail('Enter your name (up to 100 characters).');
  if (!EMAIL.test(values.email) || values.email.length > 254) return fail('Enter an email address we can reach you at.');
  const methods = paymentMethods();
  if (!methods.includes(values.paymentMethod as PaymentMethod)) return fail('Choose how you want to pay.');
  const paymentMethod = values.paymentMethod as PaymentMethod;
  if (paymentMethod === 'transfer' && values.address.length < 10) return fail('Enter the address to ship to.');
  if (values.address.length > 500) return fail('The address can be at most 500 characters.');
  if (values.note.length > 1000) return fail('The note can be at most 1,000 characters.');

  let token: string;
  try {
    const order = await placeOrder(cart, {
      name: values.name,
      email: values.email,
      paymentMethod,
      address: paymentMethod === 'transfer' ? values.address : '',
      note: values.note,
    });
    token = order.token;
  } catch (error) {
    if (!(error instanceof OutOfStockError)) throw error;
    // Nothing was taken. Say which product ran short, and how many are left of it now.
    const product = await db.query.products.findFirst({ where: eq(products.id, error.productId) });
    revalidatePath('/', 'layout');
    if (!product || !product.visible || product.stock === 0) {
      return fail(`${product?.name ?? 'One of the products'} sold out while you were checking out. Remove it to continue.`);
    }
    return fail(`Only ${product.stock} of ${product.name} ${product.stock === 1 ? 'is' : 'are'} left. Lower the quantity to continue.`);
  }

  await writeCart(new Map());
  revalidatePath('/', 'layout');
  redirect(`/orders/${token}`);
}
