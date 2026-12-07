'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { uploadPhoto } from '../../actions';

const LONG_EDGE = 2000;

/**
 * Scales a photo down to at most 2000 pixels on its longer side and re-encodes it as JPEG, in the
 * browser. A phone photo of 8 MB becomes a few hundred kilobytes before it is sent.
 */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ffffff'; // A transparent PNG gets a white background, not black.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the photo.'))), 'image/jpeg', 0.86),
  );
}

export function PhotoUploader({ productId }: { productId: number }) {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(files: File[]) {
    setError(null);
    for (const [index, file] of files.entries()) {
      setStatus(files.length > 1 ? `Uploading ${index + 1} of ${files.length}…` : 'Uploading…');
      let blob: Blob;
      try {
        blob = await shrink(file);
      } catch {
        setError(`${file.name} is not an image this browser can read.`);
        continue;
      }
      const form = new FormData();
      form.set('productId', String(productId));
      form.set('photo', new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
      const result = await uploadPhoto(form).catch(() => ({ ok: false as const, error: 'The upload failed. Try again.' }));
      if (!result.ok) setError(result.error);
      router.refresh();
    }
    setStatus(null);
  }

  return (
    <div style={{ marginTop: 14 }}>
      <label className="upload-zone">
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          disabled={status !== null}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (files.length) void upload(files);
          }}
        />
        {status ?? 'Choose photos to upload'}
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
