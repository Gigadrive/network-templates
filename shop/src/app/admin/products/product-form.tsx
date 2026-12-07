'use client';

import { useActionState } from 'react';

import { createProduct, updateProduct, type ProductFormState } from '../actions';

export function ProductForm({
  productId,
  initial,
  currency,
}: {
  productId?: number;
  initial: ProductFormState['values'];
  currency: string;
}) {
  const [state, action, pending] = useActionState(productId ? updateProduct : createProduct, {
    error: null,
    values: initial,
  });
  const saved = productId !== undefined && !pending && state.error === null && state.values !== initial;
  const v = state.values;

  return (
    // The key resets the fields to what the server saved, such as a slug it had to change.
    <form action={action} key={JSON.stringify(v)}>
      {productId && <input type="hidden" name="productId" value={productId} />}
      <div className="field">
        <label htmlFor="name">Name</label>
        <input id="name" name="name" type="text" required maxLength={120} defaultValue={v.name} />
      </div>
      <div className="field-row">
        <div>
          <label htmlFor="price">Price ({currency})</label>
          <input id="price" name="price" type="text" inputMode="decimal" required placeholder="24.50" defaultValue={v.price} />
        </div>
        <div>
          <label htmlFor="stock">In stock</label>
          <input id="stock" name="stock" type="number" min={0} max={100000} step={1} required defaultValue={v.stock} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="description">Description</label>
        <textarea id="description" name="description" rows={6} maxLength={4000} defaultValue={v.description} />
      </div>
      {productId && (
        <div className="field">
          <label htmlFor="slug">Web address</label>
          <input id="slug" name="slug" type="text" maxLength={60} defaultValue={v.slug} />
          <p className="hint">The end of the product's link, /products/{v.slug || '…'}. Changing it breaks links shared before.</p>
        </div>
      )}
      <div className="field">
        <label className="checkbox">
          <input type="checkbox" name="visible" defaultChecked={v.visible} />
          Show in the shop
        </label>
      </div>
      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {saved && (
        <p className="notice ok" role="status" style={{ marginTop: 14 }}>
          Saved.
        </p>
      )}
      <div className="actions-row">
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Saving…' : productId ? 'Save changes' : 'Create product'}
        </button>
      </div>
    </form>
  );
}
