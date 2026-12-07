import type { PortableTextBlock } from 'emdash';

/** Minutes to read a Portable Text body at 220 words a minute, at least 1. */
export function readingMinutes(blocks: PortableTextBlock[] | undefined): number {
  const text = (blocks ?? [])
    .flatMap((block) => {
      const children = (block as { children?: { text?: unknown }[] }).children;
      return Array.isArray(children) ? children.map((child) => (typeof child.text === 'string' ? child.text : '')) : [];
    })
    .join(' ');
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 220));
}

const dateFormat = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const formatDate = (date: Date) => dateFormat.format(date);

export const TEMPLATE_URL = 'https://gigadrive.de/network/templates/emdash-blog';

/**
 * The address readers use. A Function sees its own request as
 * http://localhost:8080, so absolute links (feed, canonical and social image
 * URLs) come from EMDASH_SITE_URL (see src/platform/site-url.ts).
 */
export function publicOrigin(url: URL): string {
  const configured = process.env.EMDASH_SITE_URL;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to the request's own origin.
    }
  }
  return url.origin;
}
