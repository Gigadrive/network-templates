import type { ReactNode } from 'react';

type Source = { title: string; url: string };

/** Bold, inline code and [n] citations. Everything else is plain text, so model output never becomes HTML. */
function Inline({ text, sources }: { text: string; sources: Source[] }) {
  const parts: ReactNode[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[(\d+)\]/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const key = `${match.index}`;
    if (match[1] !== undefined) parts.push(<strong key={key}>{match[1]}</strong>);
    else if (match[2] !== undefined) parts.push(<code key={key}>{match[2]}</code>);
    else {
      const n = Number(match[3]);
      parts.push(
        n >= 1 && n <= sources.length ? (
          <a key={key} className="cite" href={`#source-${n}`} title={sources[n - 1]!.title}>
            [{n}]
          </a>
        ) : (
          match[0]
        )
      );
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** Renders the small Markdown subset the report is written in: headings, paragraphs and lists. */
export function Report({ markdown, sources }: { markdown: string; sources: Source[] }) {
  const blocks: ReactNode[] = [];
  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!.trim();
    if (!line) {
      i++;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const text = <Inline text={heading[2]!} sources={sources} />;
      blocks.push(
        heading[1] === '#' ? (
          <h2 key={i} className="report-title">
            {text}
          </h2>
        ) : (
          <h3 key={i}>{text}</h3>
        )
      );
      i++;
      continue;
    }
    const bullet = /^([-*]|\d+\.)\s+/;
    if (bullet.test(line)) {
      const ordered = /^\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && bullet.test(lines[i]!.trim())) items.push(lines[i++]!.trim().replace(bullet, ''));
      const children = items.map((item, n) => (
        <li key={n}>
          <Inline text={item} sources={sources} />
        </li>
      ));
      blocks.push(ordered ? <ol key={i}>{children}</ol> : <ul key={i}>{children}</ul>);
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^#{1,3}\s/.test(lines[i]!.trim()) && !bullet.test(lines[i]!.trim())) {
      paragraph.push(lines[i++]!.trim());
    }
    blocks.push(
      <p key={i}>
        <Inline text={paragraph.join(' ')} sources={sources} />
      </p>
    );
  }

  return (
    <article className="card report">
      {blocks}
      {sources.length > 0 && (
        <section className="sources">
          <strong>Sources</strong>
          <ol>
            {sources.map((source, n) => (
              <li key={source.url} id={`source-${n + 1}`}>
                <a href={source.url} target="_blank" rel="noreferrer noopener">
                  {source.title}
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
