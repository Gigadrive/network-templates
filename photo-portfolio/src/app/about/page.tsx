import type { Metadata } from 'next';
import Link from 'next/link';

import { series } from '@/data/photos';
import { site } from '@/data/site';

export const metadata: Metadata = { title: 'About', description: site.about[0] };

export default function AboutPage() {
  return (
    <div className="page prose">
      <h1>About</h1>
      {site.about.map((paragraph) => (
        <p key={paragraph}>{paragraph}</p>
      ))}

      <h2>Contact</h2>
      <p>{site.availability}</p>
      <p>
        <a className="button" href={`mailto:${site.email}`}>
          {site.email}
        </a>
      </p>

      <h2>Photo credits</h2>
      <p>Every photograph on this site is free of copyright restrictions. Each links to the page it came from.</p>
      {series.map((entry) => (
        <section key={entry.slug} className="credits">
          <h3>
            <Link href={`/series/${entry.slug}`}>{entry.title}</Link>
          </h3>
          <ul>
            {entry.photos.map((photo) => (
              <li key={photo.slug}>
                <Link href={`/series/${entry.slug}/${photo.slug}`}>{photo.title}</Link>
                <span>
                  {photo.credit.author}, {photo.credit.licence},{' '}
                  <a href={photo.credit.sourceUrl} rel="noreferrer" target="_blank">
                    source
                  </a>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
