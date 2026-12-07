import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { MAX_QUANTITY } from '@/lib/cart';
import { getVisibleProductBySlug } from '@/lib/catalog';
import { config } from '@/lib/config';
import { formatMoney } from '@/lib/money';

import { AddToCart } from './add-to-cart';
import { Gallery } from './gallery';

export async function generateMetadata({ params }: PageProps<'/products/[slug]'>): Promise<Metadata> {
  const product = await getVisibleProductBySlug((await params).slug);
  return { title: product?.name ?? 'Not found' };
}

export default async function ProductPage({ params }: PageProps<'/products/[slug]'>) {
  const product = await getVisibleProductBySlug((await params).slug);
  if (!product) notFound();

  return (
    <div className="product">
      <Gallery photos={product.photos.map((photo) => photo.url)} name={product.name} />
      <div className="product-info">
        <Link href="/" className="back">
          ← All products
        </Link>
        <h1>{product.name}</h1>
        <p className="product-price price">{formatMoney(product.priceCents, config.currency)}</p>
        {product.stock > 0 ? (
          <AddToCart productId={product.id} max={Math.min(product.stock, MAX_QUANTITY)} />
        ) : (
          <p className="notice">Sold out for now.</p>
        )}
        {product.stock > 0 && product.stock <= 5 && <p className="stock-note">Only {product.stock} left.</p>}
        {product.description && <div className="description pre-line">{product.description}</div>}
      </div>
    </div>
  );
}
