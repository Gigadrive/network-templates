import type { Metadata } from 'next';
import Link from 'next/link';

import './globals.css';

export const metadata: Metadata = {
  title: 'Short links',
  description: 'A link shortener with per-day click counts.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/admin" className="brand">
            <span className="logo" aria-hidden="true">
              ↗
            </span>
            Short links
          </Link>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <a href="https://gigadrive.de/network/templates/link-shortener">A Gigadrive Network template</a>
        </footer>
      </body>
    </html>
  );
}
