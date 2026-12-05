import Link from 'next/link';

export default function Home() {
  return (
    <div className="card narrow">
      <h1>Short links</h1>
      <p className="muted">
        This server turns short paths such as <code>/docs</code> into redirects and counts every click, per day.
      </p>
      <p>
        <Link href="/admin" className="button primary">
          Open the admin page
        </Link>
      </p>
    </div>
  );
}
