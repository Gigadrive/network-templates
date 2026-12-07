import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { LOCAL_PHOTO_DIR } from '@/lib/storage';

const TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

/**
 * Development only: serves photos kept in .local-photos/ when no Gigadrive credential is set. A
 * deployed shop links straight to the bucket, and this answers 404 there.
 */
export async function GET(_request: Request, { params }: RouteContext<'/local-photos/[...key]'>) {
  if (process.env.GIGADRIVE_CLIENT_ID) return new Response('Not found', { status: 404 });
  const { key } = await params;
  const file = path.resolve(LOCAL_PHOTO_DIR, ...key);
  const type = TYPES[path.extname(file)];
  if (!type || !file.startsWith(LOCAL_PHOTO_DIR + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const body = await readFile(file);
    return new Response(body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
