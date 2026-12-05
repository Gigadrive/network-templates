import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="page prose">
      <h1>Nothing here</h1>
      <p>This page or photo does not exist. It may have been moved to another series or removed.</p>
      <p>
        <Link className="button" href="/">
          See all work
        </Link>
      </p>
    </div>
  );
}
