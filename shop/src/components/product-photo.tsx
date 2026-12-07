import Image from 'next/image';

/**
 * A product photo filling a 4:5 box. On Gigadrive Network the image comes from the bucket and is
 * resized at the edge to the width the browser needs.
 */
export function ProductPhoto({
  url,
  alt,
  sizes,
  className = 'photo-box',
  priority = false,
}: {
  url: string | undefined;
  alt: string;
  sizes: string;
  className?: string;
  priority?: boolean;
}) {
  return (
    <div className={className}>
      {url ? (
        <Image src={url} alt={alt} fill sizes={sizes} priority={priority} />
      ) : (
        <span className="no-photo">No photo yet</span>
      )}
    </div>
  );
}
