import * as tus from 'tus-js-client';

export type UploadStage = 'hashing' | 'uploading' | 'confirming';

export interface UploadResult {
  link: string;
  expiresAt: number;
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `The server answered ${response.status}.`);
  return data;
}

/**
 * Sends one file from the browser straight into the bucket:
 * 1. hash it, because an upload session needs the exact size and SHA-256,
 * 2. ask this app's server for an upload URL (it checks the password and the size),
 * 3. send the bytes to that URL in resumable chunks, reporting progress,
 * 4. ask the server to confirm the file landed and to start the link's clock.
 */
export async function uploadFile(
  file: File,
  expiresInSeconds: number,
  callbacks: {
    onStage: (stage: UploadStage) => void;
    onProgress: (sent: number, total: number) => void;
    signal: AbortSignal;
  }
): Promise<UploadResult> {
  callbacks.onStage('hashing');
  // crypto.subtle has no streaming digest, so the whole file is read into memory once.
  // That is fine up to a few hundred megabytes, which is why MAX_UPLOAD_MB defaults to 100.
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  callbacks.signal.throwIfAborted();

  const { id, uploadUrl } = await postJson<{ id: string; uploadUrl: string }>(
    '/api/uploads',
    { name: file.name, size: file.size, sha256, contentType: file.type, expiresInSeconds },
    callbacks.signal
  );

  // Cancelled while the server was opening the session: send nothing.
  callbacks.signal.throwIfAborted();

  callbacks.onStage('uploading');
  await new Promise<void>((resolve, reject) => {
    const upload = new tus.Upload(file, {
      uploadUrl,
      // Every chunk but the last must be at least 5 MiB.
      chunkSize: 8 * 1024 * 1024,
      retryDelays: [0, 1000, 3000, 5000],
      storeFingerprintForResuming: false,
      // tus-js-client sends Tus-Resumable itself; adding it again makes the request fail.
      onProgress: callbacks.onProgress,
      onSuccess: () => resolve(),
      onError: reject,
    });
    callbacks.signal.addEventListener('abort', () => {
      // abort(true) also ends the upload session, so the staged bytes are released.
      void upload.abort(true);
      reject(new DOMException('The upload was cancelled.', 'AbortError'));
    });
    if (callbacks.signal.aborted) return;
    upload.start();
  });

  callbacks.onStage('confirming');
  const { link, expiresAt } = await postJson<{ link: string; expiresAt: number }>(`/api/uploads/${id}/complete`, undefined);
  return { link, expiresAt };
}
