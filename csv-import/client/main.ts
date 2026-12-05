/**
 * The browser half: hashes and uploads a CSV straight to File Storage, then follows running jobs.
 * `pnpm build` bundles it into public/app.js.
 */
import { createSHA256 } from 'hash-wasm';
import * as tus from 'tus-js-client';

const CHUNK = 16 * 1024 * 1024;

const form = document.querySelector<HTMLFormElement>('#upload');
const progress = document.querySelector<HTMLElement>('#upload-progress');
const errorBox = document.querySelector<HTMLElement>('#upload-error');

function show(label: string, fraction: number) {
  if (!progress) return;
  progress.hidden = false;
  progress.querySelector<HTMLElement>('.bar span')!.style.width = `${Math.round(fraction * 100)}%`;
  progress.querySelector<HTMLElement>('[data-upload-label]')!.textContent = label;
}

/**
 * The upload session needs the file's SHA-256 before the first byte is sent. crypto.subtle has no
 * streaming digest, so a file of hundreds of MB is hashed in slices with a WebAssembly SHA-256.
 */
async function sha256(file: File): Promise<string> {
  const hasher = await createSHA256();
  for (let offset = 0; offset < file.size; offset += CHUNK) {
    hasher.update(new Uint8Array(await file.slice(offset, offset + CHUNK).arrayBuffer()));
    show('Checking the file', Math.min(1, (offset + CHUNK) / file.size));
  }
  return hasher.digest('hex');
}

async function post<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string | string[] };
  if (!response.ok) {
    const message = Array.isArray(data.message) ? data.message.join(' ') : data.message;
    throw new Error(message ?? `The server answered ${response.status}.`);
  }
  return data;
}

async function upload(file: File) {
  const maxBytes = Number(form?.dataset.maxBytes);
  if (file.size === 0) throw new Error('The file is empty.');
  if (maxBytes && file.size > maxBytes) throw new Error(`The file is larger than ${Math.round(maxBytes / 1048576)} MB.`);

  const digest = await sha256(file);
  const { id, uploadUrl } = await post<{ id: string; uploadUrl: string }>('/api/jobs', {
    name: file.name,
    size: file.size,
    sha256: digest,
  });

  await new Promise<void>((resolve, reject) => {
    const transfer = new tus.Upload(file, {
      uploadUrl,
      // Every chunk but the last must be at least 5 MiB.
      chunkSize: CHUNK,
      retryDelays: [0, 1000, 3000, 5000],
      onProgress: (sent, total) => show('Uploading', sent / total),
      onSuccess: () => resolve(),
      onError: reject,
    });
    transfer.start();
  });

  show('Queueing the import', 1);
  await post(`/api/jobs/${id}/start`);
  window.location.href = `/jobs/${id}`;
}

form?.addEventListener('submit', (event) => {
  event.preventDefault();
  const file = form.querySelector<HTMLInputElement>('input[type=file]')?.files?.[0];
  if (!file) return;
  const button = form.querySelector('button')!;
  button.disabled = true;
  if (errorBox) errorBox.hidden = true;
  upload(file).catch((error: unknown) => {
    button.disabled = false;
    if (progress) progress.hidden = true;
    if (errorBox) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    }
  });
});

form?.querySelector<HTMLInputElement>('input[type=file]')?.addEventListener('change', (event) => {
  const input = event.currentTarget as HTMLInputElement;
  const label = form.querySelector('.drop span');
  if (label && input.files?.[0]) label.textContent = input.files[0].name;
});

// Follow every job on the page that is still running, and reload once one of them finishes.
interface Summary {
  status: string;
  percent: number;
  bytesRead: number;
  rowsRead: number;
  rowsValid: number;
  rowsInvalid: number;
  rowsDuplicate: number;
}

const ACTIVE = ['uploading', 'queued', 'processing', 'saving'];
const numbers = new Intl.NumberFormat('en-US');
const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

async function poll(element: HTMLElement) {
  const response = await fetch(`/api/jobs/${element.dataset.job}`, { cache: 'no-store' });
  if (response.status === 404) return window.location.reload();
  if (!response.ok) return;
  const job = (await response.json()) as Summary;
  if (job.status !== element.dataset.status) return window.location.reload();

  const set = (field: string, text: string) =>
    element.querySelectorAll<HTMLElement>(`[data-field="${field}"]`).forEach((node) => (node.textContent = text));
  set('percent', `${job.percent}%`);
  set('bytesRead', megabytes(job.bytesRead));
  for (const field of ['rowsRead', 'rowsValid', 'rowsInvalid', 'rowsDuplicate'] as const) {
    set(field, numbers.format(job[field]));
  }
  element.querySelectorAll<HTMLElement>('[data-field="bar"]').forEach((bar) => (bar.style.width = `${job.percent}%`));
}

// A job waiting for its upload is followed too: its upload finishes in another tab, or its upload
// session expires and the job shows as expired. A job that no longer exists reloads the page.
const followed = [...document.querySelectorAll<HTMLElement>('[data-job]')].filter((element) =>
  ACTIVE.includes(element.dataset.status ?? '')
);
if (followed.length > 0) {
  setInterval(() => followed.forEach((element) => void poll(element).catch(() => undefined)), 2000);
}
