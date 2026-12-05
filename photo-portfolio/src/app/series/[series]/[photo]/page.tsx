import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PhotoKeys } from '@/components/photo-keys';
import { getPhoto, series } from '@/data/photos';
import { formatAperture, formatExposure, formatFocalLength, formatTakenAt, mapUrl } from '@/lib/format';

type Params = { series: string; photo: string };

export const dynamicParams = false;

export function generateStaticParams(): Params[] {
  return series.flatMap((entry) => entry.photos.map((photo) => ({ series: entry.slug, photo: photo.slug })));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { series: seriesSlug, photo: photoSlug } = await params;
  const found = getPhoto(seriesSlug, photoSlug);
  return found ? { title: `${found.photo.title} · ${found.series.title}`, description: found.photo.caption } : {};
}

export default async function PhotoPage({ params }: { params: Promise<Params> }) {
  const { series: seriesSlug, photo: photoSlug } = await params;
  const found = getPhoto(seriesSlug, photoSlug);
  if (!found) notFound();

  const { series: entry, photo, position, previous, next } = found;
  const seriesHref = `/series/${entry.slug}`;
  const previousHref = `${seriesHref}/${previous.slug}`;
  const nextHref = `${seriesHref}/${next.slug}`;
  const { exif, location, credit, image } = photo;
  const ratio = (image.width / image.height).toFixed(3);

  return (
    <div className="photo-view">
      <PhotoKeys previous={previousHref} next={nextHref} back={seriesHref} />

      <figure className="photo-stage">
        <Image
          src={image}
          alt={photo.alt}
          // The photo is as wide as its column or as wide as the screen height allows, whichever is less.
          // On wide screens the column is the 1440 px page minus 2 × 48 px gutters, the 340 px sidebar
          // and the 40 px gap; see .photo-view in globals.css.
          sizes={`(max-width: 1024px) min(100vw, calc(100vh * ${ratio})), min(calc(min(100vw, 1440px) - 476px), calc((100vh - 140px) * ${ratio}))`}
          quality={85}
          placeholder="blur"
          preload
        />
      </figure>

      <aside className="photo-info">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link href="/">Work</Link>
          <span aria-hidden="true">/</span>
          <Link href={seriesHref}>{entry.title}</Link>
        </nav>

        <h1>{photo.title}</h1>
        <p className="caption">{photo.caption}</p>

        <dl className="details">
          <dt>Location</dt>
          <dd>
            <a href={mapUrl(location.latitude, location.longitude)} rel="noreferrer" target="_blank">
              {location.name}
            </a>
          </dd>
          <dt>Taken</dt>
          <dd>{formatTakenAt(exif.takenAt)}</dd>
          <dt>Camera</dt>
          <dd>{exif.camera}</dd>
          <dt>Settings</dt>
          <dd>
            {formatFocalLength(exif.focalLength)} · {formatAperture(exif.aperture)} · {formatExposure(exif.exposureTime)} · ISO{' '}
            {exif.iso}
          </dd>
          <dt>Full size</dt>
          <dd>
            <a href={image.src} target="_blank">
              {image.width} × {image.height} px
            </a>
          </dd>
        </dl>

        <p className="credit">
          Photo by {credit.author}, {credit.licence}.{' '}
          <a href={credit.sourceUrl} rel="noreferrer" target="_blank">
            Source
          </a>
        </p>

        <div className="pager">
          <Link href={previousHref} scroll={false} aria-label={`Previous: ${previous.title}`}>
            ← Previous
          </Link>
          <span>
            {position} / {entry.photos.length}
          </span>
          <Link href={nextHref} scroll={false} aria-label={`Next: ${next.title}`}>
            Next →
          </Link>
        </div>
        <p className="hint">Use the arrow keys to move through the series, and Esc to go back to it.</p>
      </aside>
    </div>
  );
}
