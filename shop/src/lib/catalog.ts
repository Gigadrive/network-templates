import 'server-only';

import { and, asc, desc, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { productPhotos, products, type Product, type ProductPhoto } from '@/db/schema';

export type ProductWithPhotos = Product & { photos: ProductPhoto[] };

/** Products in the storefront, newest first, with their photos in order. */
export async function listVisibleProducts(): Promise<ProductWithPhotos[]> {
  return db.query.products.findMany({
    where: eq(products.visible, true),
    orderBy: [desc(products.createdAt), desc(products.id)],
    with: { photos: { orderBy: [asc(productPhotos.position), asc(productPhotos.id)] } },
  });
}

export async function getVisibleProductBySlug(slug: string): Promise<ProductWithPhotos | undefined> {
  return db.query.products.findFirst({
    where: and(eq(products.slug, slug), eq(products.visible, true)),
    with: { photos: { orderBy: [asc(productPhotos.position), asc(productPhotos.id)] } },
  });
}

/** Every product for the admin, hidden ones included. */
export async function listAllProducts(): Promise<ProductWithPhotos[]> {
  return db.query.products.findMany({
    orderBy: [desc(products.createdAt), desc(products.id)],
    with: { photos: { orderBy: [asc(productPhotos.position), asc(productPhotos.id)] } },
  });
}

export async function getProduct(id: number): Promise<ProductWithPhotos | undefined> {
  return db.query.products.findFirst({
    where: eq(products.id, id),
    with: { photos: { orderBy: [asc(productPhotos.position), asc(productPhotos.id)] } },
  });
}

export async function getProductsByIds(ids: number[]): Promise<ProductWithPhotos[]> {
  if (ids.length === 0) return [];
  return db.query.products.findMany({
    where: inArray(products.id, ids),
    with: { photos: { orderBy: [asc(productPhotos.position), asc(productPhotos.id)] } },
  });
}

/** Turns a product name into the last part of its URL: "Speckled Mug" becomes "speckled-mug". */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}
