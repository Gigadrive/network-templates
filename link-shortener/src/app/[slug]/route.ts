import { after } from 'next/server';

import { findLinkBySlug, recordClick } from '@/lib/links';

type Context = { params: Promise<{ slug: string }> };

const notFound = (slug: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
      `<title>Link not found</title>` +
      `<body style="font:16px system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1.5rem;color:#1c1d1f">` +
      `<h1 style="font-size:1.4rem;font-weight:600">Link not found</h1>` +
      `<p style="color:#5d6068">There is no short link at /${escapeHtml(slug)}. It may have been deleted.</p></body>`,
    { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function redirectTo(url: string): Response {
  // 302 rather than 301: browsers cache a 301 and would skip this route, and the click count, next time.
  return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'private, no-store' } });
}

export async function GET(_request: Request, { params }: Context) {
  const { slug } = await params;
  const link = await findLinkBySlug(slug);
  if (!link) return notFound(slug);

  // Send the redirect first and write the click after the response has gone out.
  after(() =>
    recordClick(link.id).catch((error: unknown) => console.error(`Could not record a click for /${link.slug}`, error)),
  );
  return redirectTo(link.url);
}

// Link previews and uptime checks often send HEAD. Answer them without counting a click.
export async function HEAD(_request: Request, { params }: Context) {
  const { slug } = await params;
  const link = await findLinkBySlug(slug);
  return link ? redirectTo(link.url) : new Response(null, { status: 404 });
}
