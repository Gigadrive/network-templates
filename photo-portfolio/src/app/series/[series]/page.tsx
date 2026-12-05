import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { CSSProperties } from 'react';

import { getSeries, series } from '@/data/photos';

type Params = { series: string };

// Every series is known at build time, so each page is prerendered and an unknown slug is a 404.
export const dynamicParams = false;

export function generateStaticParams(): Params[] {
  return series.map((entry) => ({ series: entry.slug }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const entry = getSeries((await params).series);
  return entry ? { title: entry.title, description: entry.description } : {};
}

export default async function SeriesPage({ params }: { params: Promise<Params> }) {
  const entry = getSeries((await params).series);
  if (!entry) notFound();

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/">Work</Link>
        <span aria-hidden="true">/</span>
        <span>{entry.title}</span>
      </nav>
      <header className="series-header">
        <h1>{entry.title}</h1>
        <p className="series-sub">
          {entry.place} · {entry.years}
        </p>
        <p className="series-description">{entry.description}</p>
      </header>

      {entry.photos.length === 0 ? (
        <p className="empty">This series has no photos yet.</p>
      ) : (
        // A justified grid: every tile keeps its photo's aspect ratio, and each row grows to fill the width.
        <ul className="justified">
          {entry.photos.map((photo, index) => (
            <li
              key={photo.slug}
              className="tile"
              style={{ '--ratio': photo.image.width / photo.image.height } as CSSProperties}
            >
              <Link href={`/series/${entry.slug}/${photo.slug}`} aria-label={photo.title}>
                <Image
                  src={photo.image}
                  alt={photo.alt}
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 60vw, 640px"
                  quality={70}
                  placeholder="blur"
                  preload={index < 2}
                />
                <span className="tile-title">{photo.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
