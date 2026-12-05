import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { CSSProperties } from 'react';

import { getSeries, series } from '@/data/photos';

type Params = { series: string };

// The row height on wider screens (--row-height in globals.css) and how much a row may stretch.
const ROW_HEIGHT = 300;
const MAX_ROW_GROWTH = 1.65;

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

      {/* A justified grid: every tile keeps its photo's aspect ratio, and each row grows to fill the width. */}
      <ul className="justified">
        {entry.photos.map((photo, index) => {
          const ratio = photo.image.width / photo.image.height;
          // A tile starts at the row height times its ratio and grows until its row is full, but never
          // past the page width. 1.65 covers the sample photos at every screen width; raise it if
          // your rows stretch further (a wide panorama next to a portrait can).
          const widest = Math.ceil(ratio * ROW_HEIGHT * MAX_ROW_GROWTH);
          return (
            <li key={photo.slug} className="tile" style={{ '--ratio': ratio } as CSSProperties}>
              <Link href={`/series/${entry.slug}/${photo.slug}`} aria-label={photo.title}>
                <Image
                  src={photo.image}
                  alt={photo.alt}
                  fill
                  // No bare "NNvw" term here: when Next.js sees one, it leaves the widths below
                  // NN% of 640 px out of the srcset, and narrow portrait tiles would load 640 px files.
                  sizes={`(max-width: 640px) calc(100vw - 32px), min(${widest}px, calc(min(100vw, 1440px) - 32px))`}
                  quality={70}
                  placeholder="blur"
                  preload={index < 2}
                />
                <span className="tile-title">{photo.title}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
