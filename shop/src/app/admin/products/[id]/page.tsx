import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ProductPhoto } from '@/components/product-photo';
import { getProduct } from '@/lib/catalog';
import { config } from '@/lib/config';
import { centsToInput } from '@/lib/money';

import { deleteProduct, makeCover, removePhoto } from '../../actions';
import { AdminBar } from '../../admin-bar';
import { ConfirmButton, SubmitButton } from '../../confirm-button';
import { adminGate } from '../../gate';
import { ProductForm } from '../product-form';
import { PhotoUploader } from './photo-uploader';

export const metadata: Metadata = { title: 'Edit product', robots: { index: false } };

export default async function EditProductPage({ params, searchParams }: PageProps<'/admin/products/[id]'>) {
  const gate = await adminGate();
  if (gate) return gate;

  const id = Number((await params).id);
  const product = Number.isInteger(id) && id > 0 ? await getProduct(id) : undefined;
  if (!product) notFound();
  const justCreated = (await searchParams).created === '1';

  return (
    <>
      <AdminBar current="products" />
      <Link href="/admin/products" className="back">
        ← All products
      </Link>
      <div className="page-head">
        <h1>{product.name}</h1>
        {product.visible && (
          <Link href={`/products/${product.slug}`} className="button secondary small">
            View in the shop
          </Link>
        )}
      </div>
      {justCreated && (
        <p className="notice ok" style={{ marginBottom: 20 }}>
          Created. Add a photo so it does not show up empty in the shop.
        </p>
      )}

      <div className="two-col">
        <section className="card">
          <ProductForm
            productId={product.id}
            currency={config.currency}
            initial={{
              name: product.name,
              slug: product.slug,
              price: centsToInput(product.priceCents, config.currency),
              stock: String(product.stock),
              description: product.description,
              visible: product.visible,
            }}
          />
        </section>

        <div className="stack">
          <section className="card">
            <h2>Photos</h2>
            <p className="muted small">The first photo is the one the shop shows in the product list.</p>
            <PhotoUploader productId={product.id} />
            {product.photos.length > 0 && (
              <div className="photo-grid">
                {product.photos.map((photo, index) => (
                  <div key={photo.id} className="photo-item">
                    <ProductPhoto url={photo.url} alt="" sizes="160px" />
                    <div className="photo-actions">
                      {index === 0 ? (
                        <span className="cover-label">Cover</span>
                      ) : (
                        <form action={makeCover} className="inline-form">
                          <input type="hidden" name="photoId" value={photo.id} />
                          <SubmitButton className="ghost small">Make cover</SubmitButton>
                        </form>
                      )}
                      <form action={removePhoto} className="inline-form">
                        <input type="hidden" name="photoId" value={photo.id} />
                        <ConfirmButton className="ghost small danger-text" question="Delete this photo?">
                          Delete
                        </ConfirmButton>
                      </form>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <h2>Delete product</h2>
            <p className="muted small">
              It leaves the shop and its photos are deleted. Orders that contain it keep its name and price.
            </p>
            <form action={deleteProduct}>
              <input type="hidden" name="productId" value={product.id} />
              <ConfirmButton className="secondary danger-text" question={`Delete ${product.name} and its photos?`}>
                Delete product
              </ConfirmButton>
            </form>
          </section>
        </div>
      </div>
    </>
  );
}
