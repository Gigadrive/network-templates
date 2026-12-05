import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { connection } from 'next/server';

import { CHART_DAYS, listLinksWithStats, type LinkWithStats } from '@/lib/links';
import { isAdminConfigured, isSignedIn } from '@/lib/session';

import { logout } from './actions';
import { CopyButton } from './copy-button';
import { CreateForm } from './create-form';
import { DeleteButton } from './delete-button';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Admin · Short links', robots: { index: false } };

async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export default async function AdminPage() {
  // Render on every request. Without this, a build without ADMIN_PASSWORD would prerender
  // the "set a password" notice as a static page.
  await connection();

  if (!isAdminConfigured()) {
    return (
      <div className="card narrow">
        <h1>Set an admin password</h1>
        <p className="muted">
          The admin page is locked until the <code>ADMIN_PASSWORD</code> environment variable is set. Set it, then
          deploy again (or restart <code>pnpm dev</code>).
        </p>
      </div>
    );
  }
  if (!(await isSignedIn())) return <LoginForm />;

  const [items, origin] = await Promise.all([listLinksWithStats(), requestOrigin()]);
  const today = items.reduce((sum, link) => sum + (link.days.at(-1)?.count ?? 0), 0);
  const recent = items.reduce((sum, link) => sum + link.days.reduce((s, d) => s + d.count, 0), 0);
  const allTime = items.reduce((sum, link) => sum + link.total, 0);

  return (
    <>
      <div className="page-head">
        <h1>Your links</h1>
        <form action={logout}>
          <button type="submit" className="ghost">
            Sign out
          </button>
        </form>
      </div>

      <dl className="stats">
        <Stat label="Links" value={items.length} />
        <Stat label="Clicks today (UTC)" value={today} />
        <Stat label={`Clicks, last ${CHART_DAYS} days`} value={recent} />
        <Stat label="Clicks, all time" value={allTime} />
      </dl>

      <CreateForm origin={origin} />

      {items.length === 0 ? (
        <div className="card empty">
          <h2>No links yet</h2>
          <p className="muted">Create your first short link above. Its clicks will show up here, counted per day.</p>
        </div>
      ) : (
        <div className="card table-card">
          <table>
            <thead>
              <tr>
                <th>Short link</th>
                <th>Destination</th>
                <th className="num">Clicks</th>
                <th>Last {CHART_DAYS} days</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((link) => (
                <Row key={link.id} link={link} origin={origin} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value.toLocaleString('en-US')}</dd>
    </div>
  );
}

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function Row({ link, origin }: { link: LinkWithStats; origin: string }) {
  const shortUrl = `${origin}/${link.slug}`;
  return (
    <tr>
      <td>
        <div className="short">
          <a href={`/${link.slug}`} target="_blank" rel="noreferrer">
            /{link.slug}
          </a>
          <CopyButton text={shortUrl} />
        </div>
        <div className="muted small">Created {dateFormat.format(link.createdAt)}</div>
      </td>
      <td className="destination">
        <a href={link.url} target="_blank" rel="noreferrer" title={link.url}>
          {link.url.replace(/^https?:\/\//, '')}
        </a>
      </td>
      <td className="num total">{link.total.toLocaleString('en-US')}</td>
      <td>
        <Bars days={link.days} />
      </td>
      <td className="actions">
        <DeleteButton id={link.id} slug={link.slug} />
      </td>
    </tr>
  );
}

/** A small bar chart of clicks per day, drawn as SVG on the server. */
function Bars({ days }: { days: { day: string; count: number }[] }) {
  const width = 168;
  const height = 36;
  const gap = 2;
  const barWidth = (width - gap * (days.length - 1)) / days.length;
  const max = Math.max(1, ...days.map((d) => d.count));
  const sum = days.reduce((s, d) => s + d.count, 0);

  return (
    <svg
      className="bars"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${sum} clicks in the last ${days.length} days`}
    >
      {days.map((d, i) => {
        const h = d.count === 0 ? 2 : Math.max(3, (d.count / max) * height);
        return (
          <rect
            key={d.day}
            x={i * (barWidth + gap)}
            y={height - h}
            width={barWidth}
            height={h}
            rx={1.5}
            className={d.count === 0 ? 'bar-empty' : i === days.length - 1 ? 'bar-today' : 'bar'}
          >
            <title>{`${d.day}: ${d.count} ${d.count === 1 ? 'click' : 'clicks'}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}
