import type { Metadata } from 'next';
import Link from 'next/link';

import { cartCount, readCart } from '@/lib/cart';
import { config } from '@/lib/config';

import './globals.css';

export const metadata: Metadata = {
  title: { default: config.shopName, template: `%s · ${config.shopName}` },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const count = cartCount(await readCart());
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">
            {config.shopName}
          </Link>
          <nav className="site-nav" aria-label="Shop">
            <Link href="/">Shop</Link>
            <Link href="/cart" className="cart-link">
              Cart
              {count > 0 && (
                <span className="cart-count" aria-label={`${count} ${count === 1 ? 'item' : 'items'}`}>
                  {count}
                </span>
              )}
            </Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <a href="https://gigadrive.de/network/templates/shop">A Gigadrive Network template</a>
        </footer>
      </body>
    </html>
  );
}
