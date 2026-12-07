// Generates a map from a seed: an island of meadows, heath, woods and hills in a sea, with one
// start tile per player, spread as far apart as the land allows.

import { centre, colOf, distance, neighbours, rowOf, type Grid } from './hex.js';
import { passable, type TerrainCode } from './rules.js';

/** A small, fast seeded generator (mulberry32), so a seed always gives the same map. */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise: random values on a coarse lattice, blended between lattice points. */
function noise(rand: () => number, scale: number) {
  const size = 64;
  const lattice = Array.from({ length: size * size }, rand);
  const at = (x: number, y: number) => lattice[(((y % size) + size) % size) * size + (((x % size) + size) % size)]!;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (px: number, py: number) => {
    const x = px / scale;
    const y = py / scale;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const sx = smooth(x - x0);
    const sy = smooth(y - y0);
    const top = at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx;
    const bottom = at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx;
    return top * (1 - sy) + bottom * sy;
  };
}

export function mapSize(players: number): Grid {
  const sizes: Record<number, Grid> = {
    2: { width: 18, height: 12 },
    3: { width: 20, height: 13 },
    4: { width: 22, height: 14 },
    5: { width: 24, height: 15 },
    6: { width: 26, height: 16 },
  };
  return sizes[players] ?? sizes[6]!;
}

function quantile(values: number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

export function generateMap(seed: number, players: number): Grid & { terrain: string; starts: number[] } {
  const grid = mapSize(players);
  // A few seeds give land too broken for fair starts; the next seed along is tried instead.
  for (let attempt = 0; attempt < 20; attempt++) {
    const result = tryGenerate(grid, (seed + attempt * 9973) >>> 0, players);
    if (result) return result;
  }
  throw new Error('Could not generate a map.');
}

function tryGenerate(grid: Grid, seed: number, players: number) {
  const rand = random(seed);
  const elevationNoise = [noise(rand, 4.5), noise(rand, 2.2)];
  const moistureNoise = noise(rand, 3.5);
  const count = grid.width * grid.height;
  const far = centre(grid, count - 1);

  const elevation: number[] = [];
  const moisture: number[] = [];
  for (let tile = 0; tile < count; tile++) {
    const { x, y } = centre(grid, tile);
    // Distance from the middle, 0 there and about 1 at the edges, pushes the coast inwards.
    const dx = (x / far.x) * 2 - 1;
    const dy = (y / far.y) * 2 - 1;
    const edge = Math.min(1, Math.sqrt(dx * dx * 0.8 + dy * dy * 0.8));
    const e = elevationNoise[0]!(x, y) * 0.65 + elevationNoise[1]!(x, y) * 0.35;
    elevation.push(e * 0.75 + (1 - edge * edge) * 0.45);
    moisture.push(moistureNoise(x + 100, y + 100));
  }

  const sea = quantile(elevation, 0.34);
  const crags = quantile(elevation, 0.95);
  const hills = quantile(elevation, 0.85);
  const wet = quantile(moisture, 0.66);
  const lush = quantile(moisture, 0.3);

  const codes: TerrainCode[] = elevation.map((e, tile) => {
    const col = colOf(grid, tile);
    const row = rowOf(grid, tile);
    if (col === 0 || row === 0 || col === grid.width - 1 || row === grid.height - 1) return 's';
    if (e < sea) return 's';
    if (e >= crags) return 'c';
    if (e >= hills) return 'l';
    const m = moisture[tile]!;
    if (m >= wet) return 'w';
    if (m >= lush) return 'm';
    return 'h';
  });
  let terrain = codes.join('');

  // Keep the largest connected stretch of land; smaller islands become sea.
  const component = new Int32Array(count).fill(-1);
  const sizes: number[] = [];
  for (let tile = 0; tile < count; tile++) {
    if (component[tile] !== -1 || !passable(terrain, tile)) continue;
    const id = sizes.length;
    let size = 0;
    const stack = [tile];
    component[tile] = id;
    while (stack.length > 0) {
      const t = stack.pop()!;
      size++;
      for (const n of neighbours(grid, t)) {
        if (component[n] === -1 && passable(terrain, n)) {
          component[n] = id;
          stack.push(n);
        }
      }
    }
    sizes.push(size);
  }
  const main = sizes.indexOf(Math.max(...sizes));
  terrain = codes.map((code, tile) => (passable(terrain, tile) && component[tile] !== main ? 's' : code)).join('');

  // A start needs open, workable ground around it.
  const candidates: number[] = [];
  for (let tile = 0; tile < count; tile++) {
    if (component[tile] !== main || (terrain[tile] !== 'm' && terrain[tile] !== 'h')) continue;
    const open = neighbours(grid, tile).filter((n) => passable(terrain, n)).length;
    if (open >= 5) candidates.push(tile);
  }
  if (candidates.length < players * 3) return null;

  // Farthest-point sampling: each start is the candidate farthest from the starts already chosen.
  const starts = [candidates[Math.floor(rand() * candidates.length)]!];
  while (starts.length < players) {
    let bestTile = -1;
    let bestDistance = -1;
    for (const tile of candidates) {
      const d = Math.min(...starts.map((s) => distance(grid, s, tile)));
      if (d > bestDistance) {
        bestDistance = d;
        bestTile = tile;
      }
    }
    starts.push(bestTile);
  }
  // The first pick was random; re-pick it as the farthest from the rest so it is not crowded.
  const rest = starts.slice(1);
  let first = starts[0]!;
  let firstDistance = -1;
  for (const tile of candidates) {
    const d = Math.min(...rest.map((s) => distance(grid, s, tile)));
    if (d > firstDistance) {
      firstDistance = d;
      first = tile;
    }
  }
  starts[0] = first;
  const spacing = Math.min(...starts.flatMap((a, i) => starts.slice(i + 1).map((b) => distance(grid, a, b))));
  if (spacing < 6) return null;

  // Shuffle so seat 0 does not always start in the same corner of the generation order.
  for (let i = starts.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [starts[i], starts[j]] = [starts[j]!, starts[i]!];
  }
  return { ...grid, terrain, starts };
}
