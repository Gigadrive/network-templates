import type { Metadata } from 'next';
import Link from 'next/link';

import { ProductPhoto } from '@/components/product-photo';
import { listAllProducts } from '@/lib/catalog';
import { config } from '@/lib/config';
import { formatMoney } from '@/lib/money';

import { AdminBar } from '../admin-bar';
import { adminGate } from '../gate';

export const metadata: Metadata = { title: 'Products', robots: { index: false } };

export default async function AdminProductsPage() {
  const gate = await adminGate();
  if (gate) return gate;
  const products = await listAllProducts();

  return (
    <>
      <AdminBar current="products" />
      <div className="page-head">
        <h1>Products</h1>
        <Link href="/admin/products/new" className="button primary">
          New product
        </Link>
      </div>
      {products.length === 0 ? (
        <div className="card empty">
          <h2>No products yet</h2>
          <p className="muted">Add your first product, then give it a photo or two. It shows up in the shop right away.</p>
        </div>
      ) : (
        <div className="card table-card">
          <table className="data">
            <thead>
              <tr>
                <th>Product</th>
                <th className="num">Price</th>
                <th className="num">In stock</th>
                <th>In the shop</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td>
                    <div className="product-cell">
                      <ProductPhoto url={product.photos[0]?.url} alt="" sizes="96px" className="mini-photo" />
                      <Link href={`/admin/products/${product.id}`} className="row-link">
                        {product.name}
                      </Link>
                    </div>
                  </td>
                  <td className="num">{formatMoney(product.priceCents, config.currency)}</td>
                  <td className="num">{product.stock === 0 ? <span className="badge pending">Sold out</span> : product.stock}</td>
                  <td className="muted">{product.visible ? 'Shown' : 'Hidden'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
