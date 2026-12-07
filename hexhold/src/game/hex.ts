// Hex grid geometry, shared by the server and the browser.
//
// The map is a rectangle of pointy-top hexes in "odd-r" layout: every odd row is shifted half a
// hex to the right. A tile is addressed by its index, row * width + col.

export interface Grid {
  width: number;
  height: number;
}

export const colOf = (grid: Grid, tile: number) => tile % grid.width;
export const rowOf = (grid: Grid, tile: number) => Math.floor(tile / grid.width);

function toCube(grid: Grid, tile: number): [number, number, number] {
  const col = colOf(grid, tile);
  const row = rowOf(grid, tile);
  const x = col - (row - (row & 1)) / 2;
  const z = row;
  return [x, -x - z, z];
}

/** The number of steps between two tiles. */
export function distance(grid: Grid, a: number, b: number): number {
  const [ax, ay, az] = toCube(grid, a);
  const [bx, by, bz] = toCube(grid, b);
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz));
}

const EVEN_ROW: [number, number][] = [
  [1, 0],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];
const ODD_ROW: [number, number][] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 1],
];

/**
 * The tiles around one tile, in a fixed order: east, north-east, north-west, west, south-west,
 * south-east. A direction off the edge of the map gives -1, so callers can match edges by position.
 */
export function neighbourSlots(grid: Grid, tile: number): number[] {
  const col = colOf(grid, tile);
  const row = rowOf(grid, tile);
  return (row & 1 ? ODD_ROW : EVEN_ROW).map(([dc, dr]) => {
    const c = col + dc;
    const r = row + dr;
    return c < 0 || r < 0 || c >= grid.width || r >= grid.height ? -1 : r * grid.width + c;
  });
}

export const neighbours = (grid: Grid, tile: number) => neighbourSlots(grid, tile).filter((n) => n >= 0);

/** Every tile within `radius` steps, the centre included. */
export function within(grid: Grid, tile: number, radius: number): number[] {
  const seen = new Set([tile]);
  let ring = [tile];
  for (let step = 0; step < radius; step++) {
    const next: number[] = [];
    for (const t of ring) {
      for (const n of neighbours(grid, t)) {
        if (!seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
      }
    }
    ring = next;
  }
  return [...seen];
}

/** Where a tile's centre sits, in units of the hex's circumradius. */
export function centre(grid: Grid, tile: number): { x: number; y: number } {
  const col = colOf(grid, tile);
  const row = rowOf(grid, tile);
  return { x: Math.sqrt(3) * (col + 0.5 * (row & 1)), y: 1.5 * row };
}
