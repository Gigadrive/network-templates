import Link from 'next/link';

import { ProductPhoto } from '@/components/product-photo';
import { listVisibleProducts } from '@/lib/catalog';
import { config } from '@/lib/config';
import { formatMoney } from '@/lib/money';

export default async function HomePage() {
  const products = await listVisibleProducts();

  if (products.length === 0) {
    return (
      <div className="card empty">
        <h1>Nothing for sale yet</h1>
        <p className="muted">
          Products appear here once they are added in the <Link href="/admin/products">admin area</Link>.
        </p>
      </div>
    );
  }

  return (
    <>
      <h1 className="sr-only">{config.shopName}</h1>
      <div className="grid">
        {products.map((product, index) => (
          <Link key={product.id} href={`/products/${product.slug}`} className="tile">
            <ProductPhoto
              url={product.photos[0]?.url}
              alt={product.name}
              sizes="(max-width: 860px) 50vw, 300px"
              priority={index < 4}
            />
            <div className="tile-body">
              <span className="tile-name">{product.name}</span>
              {product.stock > 0 ? (
                <span className="price">{formatMoney(product.priceCents, config.currency)}</span>
              ) : (
                <span className="sold-out">Sold out</span>
              )}
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
