import { GigadriveClient, type StorageObject } from '@gigadrive/sdk';
import { EmDashStorageError } from 'emdash';
import { LocalStorage } from 'emdash/storage/local';

/**
 * Where EmDash keeps uploaded media.
 *
 * On Gigadrive Network that is the private `media` bucket. A deployed Function
 * reaches its own buckets with the credential the platform gives it, so the
 * adapter needs no key. Readers get images through EmDash's media route
 * (/_emdash/api/media/file/...), which streams them from the bucket.
 *
 * Without the bucket's variable (a local run) files go to `data/uploads`.
 */
export function createStorage() {
  if (!process.env.GIGADRIVE_STORAGE_MEDIA_SLUG) {
    return new LocalStorage({ directory: './data/uploads', baseUrl: '/_emdash/api/media/file' });
  }
  return new BucketStorage('media');
}

const MEDIA_ROUTE = '/_emdash/api/media/file';

type ByteRange = { offset: number; length?: number } | { suffix: number };

class BucketStorage {
  private readonly client = new GigadriveClient();
  // EmDash never writes a new file under an existing key, so a key's object
  // stays the same until it is deleted. Remembering it saves a listing per read.
  private readonly objects = new Map<string, StorageObject>();

  constructor(private readonly bucket: string) {}

  private async find(key: string): Promise<StorageObject | null> {
    const cached = this.objects.get(key);
    if (cached) return cached;
    const object = await this.client.storage.objects.getByKey(this.bucket, key);
    if (object) {
      if (this.objects.size > 2000) this.objects.clear();
      this.objects.set(key, object);
    }
    return object;
  }

  async upload(options: { key: string; body: Uint8Array | ReadableStream<Uint8Array>; contentType: string }) {
    const data =
      options.body instanceof ReadableStream ? new Uint8Array(await new Response(options.body).arrayBuffer()) : options.body;
    try {
      const { object } = await this.client.storage.upload({
        bucket: this.bucket,
        key: options.key,
        data,
        contentType: options.contentType,
        waitForCompletion: true,
      });
      if (object) this.objects.set(options.key, object);
    } catch (error) {
      throw new EmDashStorageError(`Failed to upload file: ${options.key}`, 'UPLOAD_FAILED', error);
    }
    return { key: options.key, url: this.getPublicUrl(options.key), size: data.byteLength };
  }

  async download(key: string, options: { range?: ByteRange } = {}) {
    const object = await this.find(key);
    if (!object) throw new EmDashStorageError(`File not found: ${key}`, 'NOT_FOUND');

    const access = await this.client.storage.objects.getAccessUrl(this.bucket, object.id, { expiresInSeconds: 300 });
    const headers = new Headers();
    if (options.range) headers.set('Range', rangeHeader(options.range));
    const response = await fetch(access.url, { headers });
    if (response.status === 404) {
      this.objects.delete(key);
      throw new EmDashStorageError(`File not found: ${key}`, 'NOT_FOUND');
    }
    if (!response.ok || !response.body) {
      throw new EmDashStorageError(`Failed to download file: ${key} (${response.status})`, 'DOWNLOAD_FAILED');
    }

    const served = response.status === 206 ? parseContentRange(response.headers.get('Content-Range')) : undefined;
    return {
      body: response.body,
      contentType: object.contentType ?? response.headers.get('Content-Type') ?? 'application/octet-stream',
      size: object.contentLength,
      lastModified: new Date(object.uploadedAt),
      ...(served ? { range: served } : {}),
    };
  }

  async delete(key: string) {
    const object = await this.find(key);
    this.objects.delete(key);
    if (object) await this.client.storage.objects.delete(this.bucket, object.id);
  }

  async exists(key: string) {
    return (await this.find(key)) !== null;
  }

  async list(options: { prefix?: string; limit?: number; cursor?: string } = {}) {
    const page = await this.client.storage.objects.list(this.bucket, {
      prefix: options.prefix,
      limit: options.limit,
      cursor: options.cursor,
      delimiter: '',
    });
    return {
      files: page.items.map((object) => ({
        key: object.key,
        size: object.contentLength,
        lastModified: new Date(object.uploadedAt),
      })),
      nextCursor: page.nextCursor,
    };
  }

  // The admin falls back to uploading through the site when the adapter has no
  // signed upload URLs, so the bytes reach the bucket through upload() above.
  async getSignedUploadUrl(): Promise<never> {
    throw new EmDashStorageError('Signed uploads are not used with this bucket', 'NOT_SUPPORTED');
  }

  getPublicUrl(key: string) {
    return `${MEDIA_ROUTE}/${key}`;
  }
}

function rangeHeader(range: ByteRange) {
  if ('suffix' in range) return `bytes=-${range.suffix}`;
  return `bytes=${range.offset}-${range.length === undefined ? '' : range.offset + range.length - 1}`;
}

function parseContentRange(header: string | null) {
  const match = header ? /^bytes (\d+)-(\d+)\/\d+$/.exec(header) : null;
  if (!match) return undefined;
  const offset = Number(match[1]);
  return { offset, length: Number(match[2]) - offset + 1 };
}
