import type { Metadata } from 'next';
import Link from 'next/link';

import { isSignedIn } from '@/lib/session';

import { signOut } from './actions';
import './globals.css';

export const metadata: Metadata = {
  title: 'Research agent',
  description: 'An agent that researches a question with tools in microVMs and writes a cited report.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const signedIn = await isSignedIn();
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">
            <span className="logo" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="m20 20-4.8-4.8" />
              </svg>
            </span>
            Research agent
          </Link>
          {signedIn && (
            <form action={signOut}>
              <button type="submit" className="link-button">
                Sign out
              </button>
            </form>
          )}
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <a href="https://gigadrive.de/network/templates/research-agent">A Gigadrive Network template</a>
        </footer>
      </body>
    </html>
  );
}
