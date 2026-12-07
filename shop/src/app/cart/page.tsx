import type { Metadata } from 'next';
import Link from 'next/link';

import { ProductPhoto } from '@/components/product-photo';
import { MAX_QUANTITY, readCart } from '@/lib/cart';
import { getProductsByIds } from '@/lib/catalog';
import { config, paymentMethods } from '@/lib/config';
import { formatMoney } from '@/lib/money';

import { updateLine } from './actions';
import { CheckoutForm } from './checkout-form';

export const metadata: Metadata = { title: 'Cart' };

export default async function CartPage() {
  const cart = await readCart();
  const products = await getProductsByIds([...cart.keys()]);
  const lines = products
    .filter((product) => product.visible)
    .map((product) => ({ product, quantity: cart.get(product.id)! }));
  const total = lines.reduce((sum, { product, quantity }) => sum + product.priceCents * quantity, 0);

  if (lines.length === 0) {
    return (
      <div className="card empty">
        <h1>Your cart is empty</h1>
        <p className="muted">
          <Link href="/">Browse the shop</Link> and add something you like.
        </p>
      </div>
    );
  }

  const methods = paymentMethods();
  const shortages = lines.filter(({ product, quantity }) => quantity > product.stock);

  return (
    <div className="checkout">
      <section>
        <h1>Your cart</h1>
        <ul className="lines">
          {lines.map(({ product, quantity }) => (
            <li key={product.id} className="line">
              <ProductPhoto url={product.photos[0]?.url} alt="" sizes="96px" />
              <div>
                <Link href={`/products/${product.slug}`} className="line-name">
                  {product.name}
                </Link>
                <div className="muted small">{formatMoney(product.priceCents, config.currency)} each</div>
                {quantity > product.stock && (
                  <div className="error small">
                    {product.stock === 0 ? 'Sold out.' : `Only ${product.stock} left.`}
                  </div>
                )}
                <div className="line-controls">
                  <form action={updateLine} className="inline-form">
                    <input type="hidden" name="productId" value={product.id} />
                    <label htmlFor={`qty-${product.id}`} className="sr-only">
                      Quantity of {product.name}
                    </label>
                    <select id={`qty-${product.id}`} name="quantity" defaultValue={quantity}>
                      {Array.from({ length: Math.max(quantity, Math.min(product.stock, MAX_QUANTITY)) }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          {i + 1}
                        </option>
                      ))}
                    </select>{' '}
                    <button type="submit" className="secondary small">
                      Update
                    </button>
                  </form>
                  <form action={updateLine} className="inline-form">
                    <input type="hidden" name="productId" value={product.id} />
                    <input type="hidden" name="quantity" value="0" />
                    <button type="submit" className="ghost small">
                      Remove
                    </button>
                  </form>
                </div>
              </div>
              <div className="price">{formatMoney(product.priceCents * quantity, config.currency)}</div>
            </li>
          ))}
        </ul>
        <div className="totals">
          <span>Total</span>
          <span className="price">{formatMoney(total, config.currency)}</span>
        </div>
      </section>

      <section className="card">
        <h2>Checkout</h2>
        {methods.length === 0 ? (
          <p className="notice">
            This shop is not taking orders yet. The owner has to set <code>BANK_TRANSFER_DETAILS</code> or{' '}
            <code>PICKUP_DETAILS</code> first.
          </p>
        ) : (
          <>
            {shortages.length > 0 && (
              <p className="notice" style={{ marginBottom: 16 }}>
                Some of your cart is no longer available. Adjust the products marked on the left to continue.
              </p>
            )}
            <CheckoutForm methods={methods} holdHours={config.holdHours} pickupDetails={config.pickupDetails} />
          </>
        )}
      </section>
    </div>
  );
}
