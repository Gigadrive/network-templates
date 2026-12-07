'use server';

import { randomBytes } from 'node:crypto';

import { and, asc, eq, ne } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { db } from '@/db';
import { orderItems, productPhotos, products } from '@/db/schema';
import { slugify } from '@/lib/catalog';
import { config } from '@/lib/config';
import { sniffImage } from '@/lib/image';
import { parsePrice } from '@/lib/money';
import { cancelOrder, markPaid, markShipped } from '@/lib/orders';
import { isSignedIn, signIn, signOut } from '@/lib/session';
import { deletePhoto, putPhoto } from '@/lib/storage';

export type LoginState = { error: string | null };

export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  if (!(await signIn(String(formData.get('password') ?? '')))) {
    return { error: 'That password is not correct.' };
  }
  revalidatePath('/admin', 'layout');
  return { error: null };
}

export async function logout(): Promise<void> {
  await signOut();
  redirect('/admin');
}

/** Every action below starts here: no session, no change. */
async function requireAdmin(): Promise<void> {
  if (!(await isSignedIn())) redirect('/admin');
}

function id(value: FormDataEntryValue | null): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/* Orders */

export async function updateOrderStatus(formData: FormData): Promise<void> {
  await requireAdmin();
  const orderId = id(formData.get('orderId'));
  if (!orderId) return;
  const to = formData.get('to');
  if (to === 'paid') await markPaid(orderId);
  else if (to === 'shipped') await markShipped(orderId);
  else if (to === 'cancelled') await cancelOrder(orderId, 'owner');
  revalidatePath('/', 'layout');
}

/* Products */

export type ProductFormState = {
  error: string | null;
  values: { name: string; slug: string; price: string; stock: string; description: string; visible: boolean };
};

function readProductForm(formData: FormData): ProductFormState['values'] {
  return {
    name: String(formData.get('name') ?? '').trim(),
    slug: String(formData.get('slug') ?? '').trim(),
    price: String(formData.get('price') ?? '').trim(),
    stock: String(formData.get('stock') ?? '').trim(),
    description: String(formData.get('description') ?? '').trim(),
    visible: formData.get('visible') === 'on',
  };
}

type Checked = { name: string; priceCents: number; stock: number; description: string; visible: boolean };

function checkProduct(values: ProductFormState['values']): Checked | string {
  if (!values.name || values.name.length > 120) return 'Give the product a name of up to 120 characters.';
  const priceCents = parsePrice(values.price, config.currency);
  if (priceCents === null || priceCents === 0) return `Enter a price in ${config.currency}, such as 24.50.`;
  const stock = Number(values.stock);
  if (!/^\d+$/.test(values.stock) || stock > 100_000) return 'Stock is a whole number from 0 to 100,000.';
  if (values.description.length > 4000) return 'The description can be at most 4,000 characters.';
  return { name: values.name, priceCents, stock, description: values.description, visible: values.visible };
}

/** The slug from the form, or from the name, with -2, -3 … added until no other product has it. */
async function freeSlug(wanted: string, name: string, exceptId?: number): Promise<string | null> {
  const base = slugify(wanted || name);
  if (!base) return null;
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const taken = await db.query.products.findFirst({
      where: exceptId ? and(eq(products.slug, slug), ne(products.id, exceptId)) : eq(products.slug, slug),
      columns: { id: true },
    });
    if (!taken) return slug;
  }
  return null;
}

export async function createProduct(_previous: ProductFormState, formData: FormData): Promise<ProductFormState> {
  await requireAdmin();
  const values = readProductForm(formData);
  const checked = checkProduct(values);
  if (typeof checked === 'string') return { error: checked, values };
  const slug = await freeSlug(values.slug, checked.name);
  if (!slug) return { error: 'The name needs at least one letter or digit for its web address.', values };

  const [created] = await db
    .insert(products)
    .values({ ...checked, slug })
    .returning({ id: products.id });
  revalidatePath('/', 'layout');
  redirect(`/admin/products/${created!.id}?created=1`);
}

export async function updateProduct(_previous: ProductFormState, formData: FormData): Promise<ProductFormState> {
  await requireAdmin();
  const productId = id(formData.get('productId'));
  const values = readProductForm(formData);
  if (!productId) return { error: 'This product no longer exists.', values };
  const checked = checkProduct(values);
  if (typeof checked === 'string') return { error: checked, values };
  const slug = await freeSlug(values.slug, checked.name, productId);
  if (!slug) return { error: 'The web address needs at least one letter or digit.', values };

  const updated = await db
    .update(products)
    .set({ ...checked, slug, updatedAt: new Date() })
    .where(eq(products.id, productId))
    .returning({ id: products.id });
  if (updated.length === 0) return { error: 'This product no longer exists.', values };
  revalidatePath('/', 'layout');
  return { error: null, values: { ...values, slug } };
}

/** Deletes a product and its photos. Orders that contain it keep their lines. */
export async function deleteProduct(formData: FormData): Promise<void> {
  await requireAdmin();
  const productId = id(formData.get('productId'));
  if (!productId) return;
  const photos = await db.select().from(productPhotos).where(eq(productPhotos.productId, productId));
  for (const photo of photos) await deletePhoto(photo);
  // Past orders keep the name and price they copied at checkout.
  await db.batch([
    db.update(orderItems).set({ productId: null }).where(eq(orderItems.productId, productId)),
    db.delete(productPhotos).where(eq(productPhotos.productId, productId)),
    db.delete(products).where(eq(products.id, productId)),
  ]);
  revalidatePath('/', 'layout');
  redirect('/admin/products');
}

/* Photos */

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_PHOTOS = 12;

export type UploadResult = { ok: true } | { ok: false; error: string };

/** Stores one photo in the `photos` bucket and adds it after the product's other photos. */
export async function uploadPhoto(formData: FormData): Promise<UploadResult> {
  if (!(await isSignedIn())) return { ok: false, error: 'Your session has ended. Reload the page and sign in.' };
  const productId = id(formData.get('productId'));
  const file = formData.get('photo');
  if (!productId || !(file instanceof File)) return { ok: false, error: 'Choose a photo to upload.' };
  if (file.size === 0) return { ok: false, error: 'That file is empty.' };
  if (file.size > MAX_PHOTO_BYTES) return { ok: false, error: 'A photo can be at most 5 MB.' };

  const product = await db.query.products.findFirst({ where: eq(products.id, productId), columns: { id: true } });
  if (!product) return { ok: false, error: 'This product no longer exists.' };
  const existing = await db
    .select({ position: productPhotos.position })
    .from(productPhotos)
    .where(eq(productPhotos.productId, productId));
  if (existing.length >= MAX_PHOTOS) return { ok: false, error: `A product can have up to ${MAX_PHOTOS} photos.` };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) return { ok: false, error: 'Upload a JPEG, PNG or WebP image.' };

  // A random name per upload: a replaced photo gets a new URL, so no cache ever shows the old one.
  const key = `products/${productId}/${randomBytes(9).toString('base64url')}.${type.extension}`;
  try {
    const stored = await putPhoto(key, bytes, type.contentType);
    await db.insert(productPhotos).values({ productId, ...stored, position: Math.max(-1, ...existing.map((p) => p.position)) + 1 });
  } catch (error) {
    console.error('Could not store a photo', error);
    return { ok: false, error: 'The photo could not be stored. Try again.' };
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function makeCover(formData: FormData): Promise<void> {
  await requireAdmin();
  const photoId = id(formData.get('photoId'));
  if (!photoId) return;
  const photo = await db.query.productPhotos.findFirst({ where: eq(productPhotos.id, photoId) });
  if (!photo) return;
  const siblings = await db
    .select({ id: productPhotos.id })
    .from(productPhotos)
    .where(eq(productPhotos.productId, photo.productId))
    .orderBy(asc(productPhotos.position), asc(productPhotos.id));
  const order = [photo.id, ...siblings.map((s) => s.id).filter((s) => s !== photo.id)];
  await db.transaction(async (tx) => {
    for (const [position, photoId] of order.entries()) {
      await tx.update(productPhotos).set({ position }).where(eq(productPhotos.id, photoId));
    }
  });
  revalidatePath('/', 'layout');
}

export async function removePhoto(formData: FormData): Promise<void> {
  await requireAdmin();
  const photoId = id(formData.get('photoId'));
  if (!photoId) return;
  const photo = await db.query.productPhotos.findFirst({ where: eq(productPhotos.id, photoId) });
  if (!photo) return;
  await db.delete(productPhotos).where(eq(productPhotos.id, photoId));
  await deletePhoto(photo);
  revalidatePath('/', 'layout');
}
