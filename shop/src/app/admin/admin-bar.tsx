import Link from 'next/link';

import { logout } from './actions';

export function AdminBar({ current }: { current: 'orders' | 'products' }) {
  return (
    <div className="admin-bar">
      <nav className="admin-tabs" aria-label="Admin">
        <Link href="/admin" aria-current={current === 'orders' ? 'page' : undefined}>
          Orders
        </Link>
        <Link href="/admin/products" aria-current={current === 'products' ? 'page' : undefined}>
          Products
        </Link>
      </nav>
      <form action={logout} className="inline-form">
        <button type="submit" className="ghost">
          Sign out
        </button>
      </form>
    </div>
  );
}
