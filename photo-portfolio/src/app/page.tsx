import Image from 'next/image';
import Link from 'next/link';

import { getCover, series } from '@/data/photos';
import { site } from '@/data/site';

export default function HomePage() {
  return (
    <div className="page">
      <section className="intro">
        <h1>{site.tagline}</h1>
      </section>

      {series.length === 0 ? (
        <p className="empty">No series yet. Add one to src/data/photos.ts.</p>
      ) : (
        <ul className="series-grid">
          {series.map((entry, index) => {
            const cover = getCover(entry);
            // The cover fills a 4:5 frame. A wider photo is scaled up until it covers the frame's height,
            // so ask for proportionally wider files or it would look soft.
            const scale = Math.max(1, cover.image.width / cover.image.height / (4 / 5));
            return (
              <li key={entry.slug}>
                <Link href={`/series/${entry.slug}`} className="series-card">
                  <div className="series-cover">
                    <Image
                      src={cover.image}
                      alt={cover.alt}
                      fill
                      sizes={`(max-width: 640px) ${Math.ceil(100 * scale)}vw, (max-width: 1024px) ${Math.ceil(50 * scale)}vw, ${Math.ceil(440 * scale)}px`}
                      quality={70}
                      placeholder="blur"
                      preload={index === 0}
                    />
                  </div>
                  <div className="series-meta">
                    <h2>{entry.title}</h2>
                    <p>
                      {entry.place} · {entry.years} · {entry.photos.length}{' '}
                      {entry.photos.length === 1 ? 'photo' : 'photos'}
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
