'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { addToCart, type AddState } from '@/app/cart/actions';

export function AddToCart({ productId, max }: { productId: number; max: number }) {
  const [state, action, pending] = useActionState<AddState, FormData>(addToCart, { status: 'idle' });
  return (
    <form action={action}>
      <input type="hidden" name="productId" value={productId} />
      <div className="buy">
        <div>
          <label htmlFor="quantity">Quantity</label>
          <select id="quantity" name="quantity" className="qty" defaultValue="1">
            {Array.from({ length: max }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Adding…' : 'Add to cart'}
        </button>
      </div>
      {state.status === 'added' && (
        <p className="notice ok" role="status" style={{ marginTop: 14 }}>
          Added to your cart. <Link href="/cart">Go to the cart</Link>
        </p>
      )}
      {state.status === 'error' && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
