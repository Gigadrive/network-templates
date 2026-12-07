import type { Metadata } from 'next';
import Link from 'next/link';

import { config } from '@/lib/config';

import { AdminBar } from '../../admin-bar';
import { adminGate } from '../../gate';
import { ProductForm } from '../product-form';

export const metadata: Metadata = { title: 'New product', robots: { index: false } };

export default async function NewProductPage() {
  const gate = await adminGate();
  if (gate) return gate;
  return (
    <>
      <AdminBar current="products" />
      <Link href="/admin/products" className="back">
        ← All products
      </Link>
      <div className="two-col">
        <section className="card">
          <h1>New product</h1>
          <p className="muted">You can add photos on the next page.</p>
          <ProductForm
            currency={config.currency}
            initial={{ name: '', slug: '', price: '', stock: '1', description: '', visible: true }}
          />
        </section>
      </div>
    </>
  );
}
