import type { APIRoute } from 'astro';
import { getEmDashCollection, getSiteSettings } from 'emdash';

import { publicOrigin } from '../lib';

const escapeXml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[char]};`);

export const GET: APIRoute = async ({ url }) => {
  const origin = publicOrigin(url);
  const settings = await getSiteSettings();
  const { entries: posts } = await getEmDashCollection('posts', {
    orderBy: { published_at: 'desc' },
    limit: 30,
  });

  const items = posts
    .filter((post) => post.data.publishedAt)
    .map((post) => {
      const link = new URL(`/posts/${post.data.slug ?? post.id}`, origin).href;
      return [
        '    <item>',
        `      <title>${escapeXml(post.data.title)}</title>`,
        `      <link>${link}</link>`,
        `      <guid isPermaLink="true">${link}</guid>`,
        `      <pubDate>${post.data.publishedAt!.toUTCString()}</pubDate>`,
        post.data.excerpt ? `      <description>${escapeXml(post.data.excerpt)}</description>` : '',
        '    </item>',
      ]
        .filter(Boolean)
        .join('\n');
    });

  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(settings.title ?? 'Blog')}</title>
    <link>${origin}/</link>
    <description>${escapeXml(settings.tagline ?? '')}</description>
    <atom:link href="${origin}/rss.xml" rel="self" type="application/rss+xml" />
${items.join('\n')}
  </channel>
</rss>
`;

  return new Response(feed, {
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
};
