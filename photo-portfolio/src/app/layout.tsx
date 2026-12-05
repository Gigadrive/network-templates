import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { site } from '@/data/site';

import './globals.css';

export const metadata: Metadata = {
  title: { default: site.name, template: `%s · ${site.name}` },
  description: site.description,
};

export const viewport: Viewport = {
  themeColor: '#f6f5f2',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="site-name">
            {site.name}
          </Link>
          <nav aria-label="Main">
            <Link href="/">Work</Link>
            <Link href="/about">About</Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <a href="https://gigadrive.de/network/templates/photo-portfolio">A Gigadrive Network template</a>
        </footer>
      </body>
    </html>
  );
}
