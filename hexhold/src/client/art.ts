// The drawings: terrain motifs, unit glyphs and holds, all plain SVG drawn for Hexhold.
// Sizes are in map units, where a hex has a circumradius of 30.

export const R = 30;

/** Fills and motifs per terrain code; '?' is land nobody has looked at. */
export const TERRAIN_FILL: Record<string, string> = {
  s: '#bcd6e8',
  m: '#d8e8b4',
  h: '#ebe2bd',
  w: '#bcd49f',
  l: '#e0cfa6',
  c: '#c9c2b8',
  '?': '#e4e2dc',
};

export const defs = `
<symbol id="m-s" viewBox="-15 -15 30 30" overflow="visible">
  <path d="M-13 -2q3.2-3.4 6.4 0t6.4 0t6.4 0M-7 6q3.2-3.4 6.4 0t6.4 0" fill="none" stroke="#86b0cf" stroke-width="1.6" stroke-linecap="round"/>
</symbol>
<symbol id="m-m" viewBox="-15 -15 30 30" overflow="visible">
  <path d="M-10 6l1.6-5 1.6 5M-8.4 6l-2.6-3M4 0l1.6-5 1.6 5M5.6 0l2.6-3M-2 12l1.4-4 1.4 4" fill="none" stroke="#85a95c" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="m-h" viewBox="-15 -15 30 30" overflow="visible">
  <g fill="#c3ae6d"><circle cx="-8" cy="3" r="2.4"/><circle cx="-5" cy="1.5" r="2"/><circle cx="6" cy="-4" r="2.3"/><circle cx="8.6" cy="-2.6" r="1.8"/><circle cx="2" cy="9" r="2"/></g>
</symbol>
<symbol id="m-w" viewBox="-15 -15 30 30" overflow="visible">
  <g stroke="#6b5233" stroke-width="1.4"><path d="M-7 8v4M6 6v4M0 -2v4"/></g>
  <g fill="#4f7d43"><path d="M-12 9l5-12 5 12z"/><path d="M1 7l5-12 5 12z"/><path d="M-5 -1l5-12 5 12z" fill="#5d8d4e"/></g>
</symbol>
<symbol id="m-l" viewBox="-15 -15 30 30" overflow="visible">
  <path d="M-15 8q7.5-15 15 0z" fill="#cdb684"/><path d="M-2 9q7-12 14 0z" fill="#c4aa73"/>
  <path d="M-15 8q7.5-15 15 0M-2 9q7-12 14 0" fill="none" stroke="#9b7f4c" stroke-width="1.3"/>
</symbol>
<symbol id="m-c" viewBox="-15 -15 30 30" overflow="visible">
  <path d="M-14 10l9-19 9 19z" fill="#8c847b"/><path d="M-1 10l7.5-15 7.5 15z" fill="#a19990"/>
  <path d="M-8.4 -1.6l3.4-7.4 3.4 7.4-1.8-1.2-1.6 1.6-1.6-1.6z" fill="#fff"/>
</symbol>
<symbol id="g-founder" viewBox="-10 -10 20 20" overflow="visible">
  <path d="M-7 5.5L0-6l7 11.5z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M0 5.5V0" stroke="#fff" stroke-width="2"/>
</symbol>
<symbol id="g-pathfinder" viewBox="-10 -10 20 20" overflow="visible">
  <path d="M0-7.5L3 0 0 7.5-3 0z" fill="#fff"/><circle r="1.4" fill="currentColor"/>
</symbol>
<symbol id="g-spearband" viewBox="-10 -10 20 20" overflow="visible">
  <path d="M0 7.5V-3" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M-3.4-2.6L0-8.4l3.4 5.8z" fill="#fff"/><path d="M-4 3h8" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>
</symbol>
<symbol id="g-outrider" viewBox="-10 -10 20 20" overflow="visible">
  <path d="M-5.2-6v4.4a5.2 5.2 0 0 0 10.4 0V-6" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M-7 -6h3.6M3.4 -6H7" stroke="#fff" stroke-width="2" stroke-linecap="round"/>
</symbol>
`;

/** The six corners of a hex around its centre, starting at the upper right, clockwise. */
export function corners(cx: number, cy: number, radius = R): [number, number][] {
  return Array.from({ length: 6 }, (_, i) => {
    const angle = ((60 * i - 30) * Math.PI) / 180;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  });
}

/** Which two corners bound the edge towards each neighbour slot (east, north-east, north-west, west, south-west, south-east). */
export const EDGE_CORNERS: [number, number][] = [
  [0, 1],
  [5, 0],
  [4, 5],
  [3, 4],
  [2, 3],
  [1, 2],
];

export function holdShape(colour: string, capital: boolean) {
  const flag = capital
    ? `<path d="M0 -13V-25" stroke="#2b2b2b" stroke-width="1.4"/><path d="M0 -25l9 3.2-9 3.2z" fill="${colour}" stroke="#2b2b2b" stroke-width="1"/>`
    : '';
  return `${flag}<path d="M-12 9V-6h4v-5h4.5v5h7v-5H8v5h4V9z" fill="${colour}" stroke="#2b2b2b" stroke-width="1.4" stroke-linejoin="round"/>
<path d="M-3.4 9V3.2a3.4 3.4 0 0 1 6.8 0V9z" fill="#fff" opacity=".9"/>`;
}
