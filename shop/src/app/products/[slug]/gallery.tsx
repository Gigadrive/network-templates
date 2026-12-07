'use client';

import Image from 'next/image';
import { useState } from 'react';

import { ProductPhoto } from '@/components/product-photo';

export function Gallery({ photos, name }: { photos: string[]; name: string }) {
  const [current, setCurrent] = useState(0);
  return (
    <div>
      <ProductPhoto
        url={photos[current]}
        alt={name}
        className="photo-box gallery-main"
        sizes="(max-width: 860px) 100vw, 620px"
        priority
      />
      {photos.length > 1 && (
        <div className="thumbs">
          {photos.map((url, index) => (
            <button
              key={url}
              type="button"
              className="thumb"
              aria-current={index === current}
              aria-label={`Photo ${index + 1} of ${photos.length}`}
              onClick={() => setCurrent(index)}
            >
              <Image src={url} alt="" fill sizes="96px" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
