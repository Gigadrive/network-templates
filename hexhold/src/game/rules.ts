// The rules of Hexhold: terrain, units, holds, movement, combat, turns and victory.
//
// This file is shared. The server runs every action through `applyAction` against the full game
// state; the browser imports the same tables and `reachable` to highlight moves before it asks.

import { distance, neighbours, within, type Grid } from './hex.js';

// ---------------------------------------------------------------------------------------------
// Tables

export type TerrainCode = 's' | 'm' | 'h' | 'w' | 'l' | 'c';

export interface TerrainInfo {
  name: string;
  grain: number;
  timber: number;
  /** Move points it costs to enter; null when units cannot enter at all. */
  cost: number | null;
  /** Added to a defender standing here. */
  defence: number;
}

export const TERRAIN: Record<TerrainCode, TerrainInfo> = {
  s: { name: 'Sea', grain: 1, timber: 0, cost: null, defence: 0 },
  m: { name: 'Meadow', grain: 2, timber: 0, cost: 1, defence: 0 },
  h: { name: 'Heath', grain: 1, timber: 1, cost: 1, defence: 0 },
  w: { name: 'Woods', grain: 1, timber: 2, cost: 2, defence: 1 },
  l: { name: 'Hills', grain: 0, timber: 2, cost: 2, defence: 2 },
  c: { name: 'Crags', grain: 0, timber: 1, cost: null, defence: 0 },
};

export type UnitKind = 'founder' | 'pathfinder' | 'spearband' | 'outrider';

export interface UnitInfo {
  name: string;
  strength: number;
  /** Extra strength when this unit is the one attacked. */
  guard: number;
  moves: number;
  sight: number;
  cost: number;
  /** Soldiers fight and capture holds. Founders and pathfinders cannot. */
  soldier: boolean;
  blurb: string;
}

export const UNITS: Record<UnitKind, UnitInfo> = {
  founder: {
    name: 'Founder',
    strength: 0,
    guard: 0,
    moves: 2,
    sight: 2,
    cost: 20,
    soldier: false,
    blurb: 'Founds a new hold. Training one costs the hold one size.',
  },
  pathfinder: { name: 'Pathfinder', strength: 1, guard: 0, moves: 3, sight: 3, cost: 8, soldier: false, blurb: 'Fast and far-sighted. Cannot attack.' },
  spearband: { name: 'Spearband', strength: 2, guard: 1, moves: 2, sight: 2, cost: 12, soldier: true, blurb: 'Steady defenders: one extra strength when attacked.' },
  outrider: { name: 'Outrider', strength: 3, guard: 0, moves: 3, sight: 2, cost: 18, soldier: true, blurb: 'Quick, hard-hitting raiders.' },
};

export type BuildingKind = 'sawmill' | 'palisade';

export const BUILDINGS: Record<BuildingKind, { name: string; cost: number; blurb: string }> = {
  sawmill: { name: 'Sawmill', cost: 20, blurb: '+2 timber every turn.' },
  palisade: { name: 'Palisade', cost: 15, blurb: '+2 strength for a unit defending the hold.' },
};

export type BuildKind = UnitKind | BuildingKind;

export const isUnitKind = (value: unknown): value is UnitKind => typeof value === 'string' && value in UNITS;
export const isBuildKind = (value: unknown): value is BuildKind => isUnitKind(value) || (typeof value === 'string' && value in BUILDINGS);
export const buildCost = (kind: BuildKind) => (isUnitKind(kind) ? UNITS[kind].cost : BUILDINGS[kind].cost);
export const buildName = (kind: BuildKind) => (isUnitKind(kind) ? UNITS[kind].name : BUILDINGS[kind].name);

/** A hold defends itself with this much on top of the unit inside. */
export const HOLD_DEFENCE = 1;
export const PALISADE_DEFENCE = 2;
export const MAX_HEALTH = 3;
/** Grain each point of size eats every turn. */
export const GRAIN_PER_SIZE = 1;
/** Timber that waits in a hold with nothing to build is capped here. */
export const MAX_STORED_TIMBER = 30;
/** Holds must be at least this many steps apart. */
export const MIN_HOLD_SPACING = 3;
/** A game ends when nobody has played for this many rounds. */
export const IDLE_ROUNDS = 3;

export const growthCost = (size: number) => 6 + 4 * size;
export const claimRadius = (size: number) => (size >= 3 ? 2 : 1);
export const holdSight = (size: number) => (size >= 3 ? 3 : 2);

/** Banner colours a player can pick, each with the name of its clan. */
export const BANNERS = {
  ember: { name: 'Ember', colour: '#c4532f' },
  tide: { name: 'Tide', colour: '#2d6cb0' },
  moss: { name: 'Moss', colour: '#3f8a3a' },
  ochre: { name: 'Ochre', colour: '#b8860b' },
  dusk: { name: 'Dusk', colour: '#7a4aa6' },
  frost: { name: 'Frost', colour: '#1f8f94' },
} as const;
export type Banner = keyof typeof BANNERS;
export const isBanner = (value: unknown): value is Banner => typeof value === 'string' && value in BANNERS;

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

// ---------------------------------------------------------------------------------------------
// State

export interface Unit {
  id: number;
  owner: number;
  kind: UnitKind;
  at: number;
  /** Move points left this turn. */
  moves: number;
  health: number;
}

export interface Hold {
  id: number;
  name: string;
  owner: number;
  at: number;
  size: number;
  /** Grain saved towards the next size. */
  grain: number;
  /** Timber put into the current build, or saved for the next one. */
  timber: number;
  build: BuildKind | null;
  buildings: BuildingKind[];
  /** The seat whose capital this is, or null for any other hold. */
  capitalOf: number | null;
}

export interface Player {
  seat: number;
  name: string;
  banner: Banner;
  eliminated: boolean;
  /** Whether this player has founded a capital, even if they lost it since. */
  founded: boolean;
  /** One character per tile, '1' once the player has seen it. */
  explored: string;
  /** The last round in which this player did anything themselves. */
  lastActive: number;
}

export interface LogEntry {
  round: number;
  text: string;
  /** Seats that may read the entry; absent means everyone. */
  seats?: number[];
}

export interface GameState extends Grid {
  terrain: string;
  seed: number;
  round: number;
  roundLimit: number;
  /** The seat whose turn it is. */
  turn: number;
  /** Counts every turn change; a deadline only ends the turn it was set for. */
  seq: number;
  turnSeconds: number;
  /** When the current turn ends on its own, as an ISO timestamp. */
  deadline: string | null;
  players: Player[];
  units: Unit[];
  holds: Hold[];
  nextId: number;
  log: LogEntry[];
  status: 'active' | 'finished';
  winner: number | null;
  outcome: string | null;
}

export type Action =
  | { type: 'move'; unit: number; to: number }
  | { type: 'attack'; unit: number; target: number }
  | { type: 'found'; unit: number }
  | { type: 'build'; hold: number; item: BuildKind }
  | { type: 'end' };

export class RuleError extends Error {}

// ---------------------------------------------------------------------------------------------
// Board queries

export const terrainAt = (terrain: string, tile: number) => TERRAIN[(terrain[tile] ?? 's') as TerrainCode] ?? TERRAIN.s;
export const passable = (terrain: string, tile: number) => terrainAt(terrain, tile).cost !== null;

/** What the browser and the server both know about a board, enough to plan a move. */
export interface Board extends Grid {
  terrain: string;
  units: Pick<Unit, 'id' | 'owner' | 'kind' | 'at'>[];
  holds: Pick<Hold, 'owner' | 'at'>[];
}

/**
 * Every tile the unit can end its move on, with the move points it would have left.
 *
 * Entering a tile is allowed whenever the unit has any move points left, and costs the tile's
 * cost, never going below zero. Units pass through friendly units but cannot stop on them, never
 * enter a tile with an enemy unit (that is an attack), and only soldiers may enter an enemy hold,
 * which captures it and ends their move.
 */
export function reachable(board: Board, unit: Pick<Unit, 'id' | 'owner' | 'kind' | 'at' | 'moves'>): Map<number, number> {
  const unitAt = new Map(board.units.map((u) => [u.at, u]));
  const holdAt = new Map(board.holds.map((h) => [h.at, h]));
  const best = new Map<number, number>([[unit.at, unit.moves]]);
  const queue: number[] = [unit.at];
  while (queue.length > 0) {
    // Few tiles are ever in reach, so picking the best remaining by scan is fast enough.
    let pick = 0;
    for (let i = 1; i < queue.length; i++) if ((best.get(queue[i]!) ?? 0) > (best.get(queue[pick]!) ?? 0)) pick = i;
    const tile = queue.splice(pick, 1)[0]!;
    const left = best.get(tile) ?? 0;
    if (left <= 0) continue;
    // An enemy hold ends the move of the soldier that takes it.
    const hold = holdAt.get(tile);
    if (tile !== unit.at && hold && hold.owner !== unit.owner) continue;
    for (const next of neighbours(board, tile)) {
      const cost = terrainAt(board.terrain, next).cost;
      if (cost === null) continue;
      const occupant = unitAt.get(next);
      if (occupant && occupant.owner !== unit.owner) continue;
      const nextHold = holdAt.get(next);
      if (nextHold && nextHold.owner !== unit.owner && !UNITS[unit.kind].soldier) continue;
      const remaining = nextHold && nextHold.owner !== unit.owner ? 0 : Math.max(0, left - cost);
      if ((best.get(next) ?? -1) >= remaining) continue;
      best.set(next, remaining);
      queue.push(next);
    }
  }
  best.delete(unit.at);
  for (const u of board.units) if (u.owner === unit.owner) best.delete(u.at);
  return best;
}

/** The strength a unit defends with on its tile. */
export function defenceOf(kind: UnitKind, terrain: string, tile: number, hold: { buildings: readonly string[] } | null): number {
  let value = UNITS[kind].strength + UNITS[kind].guard + terrainAt(terrain, tile).defence;
  if (hold) value += HOLD_DEFENCE + (hold.buildings.includes('palisade') ? PALISADE_DEFENCE : 0);
  return value;
}

/**
 * The fight rule. The side with the lower number loses health equal to the difference, at least 1;
 * a draw costs both sides 1. Founders and pathfinders cannot hold ground: a soldier that attacks
 * one removes it outright.
 */
export function fightOutcome(attack: number, defence: number, defenderIsSoldier: boolean) {
  if (!defenderIsSoldier) return { attackerLoses: 0, defenderLoses: MAX_HEALTH };
  if (attack === defence) return { attackerLoses: 1, defenderLoses: 1 };
  const gap = Math.abs(attack - defence);
  return attack > defence ? { attackerLoses: 0, defenderLoses: gap } : { attackerLoses: gap, defenderLoses: 0 };
}

/** For each tile, the id of the hold that claims it, or -1. The closest hold wins; ties go to the older hold. */
export function claims(state: Pick<GameState, 'width' | 'height' | 'holds'>): Int32Array {
  const owner = new Int32Array(state.width * state.height).fill(-1);
  const dist = new Int32Array(state.width * state.height).fill(1 << 20);
  for (const hold of [...state.holds].sort((a, b) => a.id - b.id)) {
    for (const tile of within(state, hold.at, claimRadius(hold.size))) {
      const d = distance(state, hold.at, tile);
      if (d < dist[tile]!) {
        dist[tile] = d;
        owner[tile] = hold.id;
      }
    }
  }
  return owner;
}

/**
 * What a hold yields each turn: its own tile, plus one claimed tile per point of size. It works
 * the land to feed itself first (two grain spare after upkeep), then for timber.
 */
export function holdYield(state: GameState, hold: Hold, claimMap: Int32Array) {
  const home = terrainAt(state.terrain, hold.at);
  let grain = Math.max(2, home.grain + 1);
  let timber = home.timber + 1;
  const upkeep = hold.size * GRAIN_PER_SIZE;
  const open = [...claimMap.keys()].filter((tile) => claimMap[tile] === hold.id && tile !== hold.at).map((tile) => terrainAt(state.terrain, tile));
  for (let slot = 0; slot < hold.size && open.length > 0; slot++) {
    const hungry = grain < upkeep + 2;
    open.sort((a, b) => (hungry ? b.grain - a.grain || b.timber - a.timber : b.timber - a.timber || b.grain - a.grain));
    const t = open.shift()!;
    grain += t.grain;
    timber += t.timber;
  }
  if (hold.buildings.includes('sawmill')) timber += 2;
  return { grain, timber, upkeep };
}

export function visibleTiles(state: GameState, seat: number): Set<number> {
  const seen = new Set<number>();
  for (const unit of state.units) if (unit.owner === seat) for (const t of within(state, unit.at, UNITS[unit.kind].sight)) seen.add(t);
  for (const hold of state.holds) if (hold.owner === seat) for (const t of within(state, hold.at, holdSight(hold.size))) seen.add(t);
  return seen;
}

export function score(state: GameState, seat: number, claimMap = claims(state)): number {
  const holds = state.holds.filter((h) => h.owner === seat);
  const ids = new Set(holds.map((h) => h.id));
  let tiles = 0;
  for (const id of claimMap) if (ids.has(id)) tiles++;
  return tiles + 3 * holds.reduce((sum, h) => sum + h.size, 0) + state.units.filter((u) => u.owner === seat).length;
}

// ---------------------------------------------------------------------------------------------
// Changing the state

function log(state: GameState, text: string, seats?: number[]) {
  state.log.push(seats ? { round: state.round, text, seats } : { round: state.round, text });
  if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
}

function reveal(state: GameState, seat: number) {
  const player = state.players[seat];
  if (!player) return;
  const bits = player.explored.split('');
  for (const tile of visibleTiles(state, seat)) bits[tile] = '1';
  player.explored = bits.join('');
}

const nameOf = (state: GameState, seat: number) => state.players[seat]?.name ?? 'Someone';
/** 'a Spearband', 'an Outrider'. */
export const withArticle = (word: string) => `${/^[AEIOU]/.test(word) ? 'an' : 'a'} ${word}`;

const SYLLABLES_A = ['Ash', 'Bram', 'Cor', 'Dun', 'Ell', 'Fen', 'Gar', 'Hol', 'Isen', 'Kel', 'Lor', 'Mar', 'Nor', 'Orl', 'Pell', 'Quill', 'Rav', 'Sel', 'Tarn', 'Ul', 'Vey', 'Wen', 'Yar', 'Zel'];
const SYLLABLES_B = ['ford', 'wick', 'mere', 'stead', 'holm', 'by', 'crest', 'fall', 'gate', 'haven', 'moor', 'reach', 'ton', 'vale', 'wold', 'brook'];

function holdName(state: GameState): string {
  const taken = new Set(state.holds.map((h) => h.name));
  for (let i = 0; i < 400; i++) {
    const n = (state.seed + state.nextId * 7919 + i * 104729) >>> 0;
    const name = `${SYLLABLES_A[n % SYLLABLES_A.length]}${SYLLABLES_B[Math.floor(n / SYLLABLES_A.length) % SYLLABLES_B.length]}`;
    if (!taken.has(name)) return name;
  }
  return `Hold ${state.nextId}`;
}

function placeUnit(state: GameState, owner: number, kind: UnitKind, near: number): Unit | null {
  const occupied = new Set(state.units.map((u) => u.at));
  const spot = [near, ...neighbours(state, near)].find((t) => passable(state.terrain, t) && !occupied.has(t));
  if (spot === undefined) return null;
  const unit: Unit = { id: state.nextId++, owner, kind, at: spot, moves: 0, health: MAX_HEALTH };
  state.units.push(unit);
  return unit;
}

/** Seats that are still in the game. */
const alive = (state: GameState) => state.players.filter((p) => !p.eliminated);

function checkElimination(state: GameState, seat: number) {
  const player = state.players[seat];
  if (!player || player.eliminated) return;
  const hasHold = state.holds.some((h) => h.owner === seat);
  const hasFounder = state.units.some((u) => u.owner === seat && u.kind === 'founder');
  if (hasHold || hasFounder) return;
  player.eliminated = true;
  state.units = state.units.filter((u) => u.owner !== seat);
  log(state, `${player.name} has no holds and no founders left and is out of the game.`);
}

function finish(state: GameState, winner: number | null, outcome: string) {
  state.status = 'finished';
  state.winner = winner;
  state.outcome = outcome;
  state.deadline = null;
  log(state, outcome);
}

function finishByScore(state: GameState, why: string) {
  const claimMap = claims(state);
  const ranked = alive(state)
    .map((p) => ({ seat: p.seat, score: score(state, p.seat, claimMap) }))
    .sort((a, b) => b.score - a.score);
  const top = ranked[0];
  if (!top) return finish(state, null, `${why} Nobody is left standing.`);
  if (ranked[1] && ranked[1].score === top.score) return finish(state, null, `${why} The top score is shared, so the game is a draw.`);
  finish(state, top.seat, `${why} ${nameOf(state, top.seat)} wins with ${top.score} points.`);
}

/** Ends the game when one player is left, or one player holds every capital. */
function checkVictory(state: GameState) {
  if (state.status !== 'active') return;
  const standing = alive(state);
  if (standing.length === 1) return finish(state, standing[0]!.seat, `${standing[0]!.name} is the last one standing and wins.`);
  if (standing.length === 0) return finish(state, null, 'Nobody is left standing.');
  const capitals = state.holds.filter((h) => h.capitalOf !== null);
  if (capitals.length === 0) return;
  const owner = capitals[0]!.owner;
  if (!capitals.every((h) => h.owner === owner)) return;
  // Everyone still in the game must have founded a capital for it to be taken.
  if (standing.some((p) => p.seat !== owner && !p.founded)) return;
  if (standing.length > 1) finish(state, owner, `${nameOf(state, owner)} holds every capital and wins.`);
}

/** The start of a player's turn: holds grow and produce, units heal and get their moves back. */
function beginTurn(state: GameState, seat: number, now: Date) {
  const claimMap = claims(state);
  for (const hold of state.holds.filter((h) => h.owner === seat)) {
    const y = holdYield(state, hold, claimMap);
    hold.grain += y.grain - y.upkeep;
    if (hold.grain >= growthCost(hold.size)) {
      hold.grain -= growthCost(hold.size);
      hold.size += 1;
      log(state, `${hold.name} grew to size ${hold.size}.`, [seat]);
    } else if (hold.grain < 0) {
      hold.grain = 0;
      if (hold.size > 1) {
        hold.size -= 1;
        log(state, `${hold.name} is starving and shrank to size ${hold.size}.`, [seat]);
      }
    }
    hold.timber += y.timber;
    const item = hold.build;
    if (!item) {
      hold.timber = Math.min(hold.timber, MAX_STORED_TIMBER);
      continue;
    }
    if (hold.timber < buildCost(item)) continue;
    if (isUnitKind(item)) {
      if (item === 'founder' && hold.size < 2) continue;
      const unit = placeUnit(state, seat, item, hold.at);
      if (!unit) continue;
      if (item === 'founder') hold.size -= 1;
      hold.timber -= buildCost(item);
      // One order at a time: the player picks what comes next.
      hold.build = null;
      log(state, `${hold.name} trained ${withArticle(UNITS[item].name)}.`, [seat]);
    } else {
      hold.timber -= buildCost(item);
      hold.buildings.push(item);
      hold.build = null;
      log(state, `${hold.name} finished ${withArticle(BUILDINGS[item].name)}.`, [seat]);
    }
  }
  const ownLand = new Set(state.holds.filter((h) => h.owner === seat).map((h) => h.id));
  for (const unit of state.units.filter((u) => u.owner === seat)) {
    unit.moves = UNITS[unit.kind].moves;
    if (unit.health < MAX_HEALTH && ownLand.has(claimMap[unit.at] ?? -1)) unit.health += 1;
  }
  state.turn = seat;
  state.deadline = new Date(now.getTime() + state.turnSeconds * 1000).toISOString();
  reveal(state, seat);
}

/** Passes the turn to the next player still in the game; a new round starts after the last seat. */
export function endTurn(state: GameState, now: Date, timedOut: boolean) {
  if (state.status !== 'active') return;
  if (timedOut) log(state, `${nameOf(state, state.turn)}'s turn ran out of time.`);
  for (const unit of state.units.filter((u) => u.owner === state.turn)) unit.moves = 0;
  state.seq += 1;
  let seat = state.turn;
  for (let i = 0; i < state.players.length; i++) {
    seat = (seat + 1) % state.players.length;
    if (seat === 0) {
      state.round += 1;
      if (state.round > state.roundLimit) {
        state.round = state.roundLimit;
        return finishByScore(state, `The last round is over.`);
      }
      if (state.players.every((p) => p.eliminated || p.lastActive < state.round - IDLE_ROUNDS)) {
        return finishByScore(state, `Nobody has played for ${IDLE_ROUNDS} rounds, so the game ends early.`);
      }
    }
    if (!state.players[seat]?.eliminated) break;
  }
  beginTurn(state, seat, now);
}

/** Starts a fresh game on a generated map. */
export function startGame(state: GameState, starts: number[], now: Date) {
  state.players.forEach((player, seat) => {
    const start = starts[seat]!;
    placeUnit(state, seat, 'founder', start);
    const step = neighbours(state, start).find((t) => passable(state.terrain, t) && !state.units.some((u) => u.at === t));
    placeUnit(state, seat, 'pathfinder', step ?? start);
    reveal(state, seat);
  });
  log(state, 'The game has begun. Found your capital and scout the land.');
  beginTurn(state, 0, now);
}

function ownUnit(state: GameState, seat: number, id: unknown): Unit {
  const unit = state.units.find((u) => u.id === id);
  if (!unit || unit.owner !== seat) throw new RuleError('That unit is not yours.');
  return unit;
}

/** Whether a founder may found a hold on its tile, and why not. */
export function foundingProblem(state: Pick<GameState, 'width' | 'height' | 'terrain' | 'holds'>, seat: number, tile: number, claimMap: Int32Array | null): string | null {
  if (!passable(state.terrain, tile)) return 'Holds cannot be founded here.';
  const close = state.holds.find((h) => distance(state, h.at, tile) < MIN_HOLD_SPACING);
  if (close) return `Too close to ${close.name}: holds need ${MIN_HOLD_SPACING} steps between them.`;
  if (claimMap) {
    const claimer = state.holds.find((h) => h.id === claimMap[tile]);
    if (claimer && claimer.owner !== seat) return `This land belongs to ${claimer.name}.`;
  }
  return null;
}

/**
 * Applies one player's action to the state, or throws a RuleError explaining why it is not allowed.
 * The caller saves the state afterwards.
 */
export function applyAction(state: GameState, seat: number, action: Action, now: Date) {
  if (state.status !== 'active') throw new RuleError('The game is over.');
  if (state.turn !== seat) throw new RuleError('It is not your turn.');
  const player = state.players[seat]!;
  player.lastActive = state.round;

  switch (action.type) {
    case 'end':
      endTurn(state, now, false);
      return;

    case 'move': {
      const unit = ownUnit(state, seat, action.unit);
      if (unit.moves <= 0) throw new RuleError('That unit has no moves left this turn.');
      const enemyUnit = state.units.find((u) => u.at === action.to && u.owner !== seat);
      if (enemyUnit) throw new RuleError('Another unit stands there. Move next to it to attack.');
      const left = reachable(state, unit).get(action.to);
      if (left === undefined) throw new RuleError('That tile is out of reach this turn.');
      unit.at = action.to;
      unit.moves = left;
      const hold = state.holds.find((h) => h.at === action.to);
      if (hold && hold.owner !== seat) capture(state, hold, seat);
      reveal(state, seat);
      checkVictory(state);
      return;
    }

    case 'attack': {
      const unit = ownUnit(state, seat, action.unit);
      if (!UNITS[unit.kind].soldier) throw new RuleError(`${withArticle(UNITS[unit.kind].name)} cannot attack.`.replace(/^a/, 'A'));
      if (unit.moves <= 0) throw new RuleError('That unit has no moves left this turn.');
      const target = state.units.find((u) => u.at === action.target && u.owner !== seat);
      if (!target) throw new RuleError('There is no enemy unit there.');
      if (distance(state, unit.at, target.at) !== 1) throw new RuleError('Move next to the enemy first.');
      const hold = state.holds.find((h) => h.at === target.at) ?? null;
      const attack = UNITS[unit.kind].strength;
      const defence = defenceOf(target.kind, state.terrain, target.at, hold);
      const result = fightOutcome(attack, defence, UNITS[target.kind].soldier);
      unit.health -= result.attackerLoses;
      target.health -= result.defenderLoses;
      unit.moves = 0;
      const them = nameOf(state, target.owner);
      const parts = [`${player.name}'s ${UNITS[unit.kind].name} (${attack}) attacked ${them}'s ${UNITS[target.kind].name} (${defence}).`];
      if (target.health <= 0) parts.push(`${them}'s ${UNITS[target.kind].name} was destroyed.`);
      if (unit.health <= 0) parts.push(`${player.name}'s ${UNITS[unit.kind].name} was destroyed.`);
      if (target.health > 0 && unit.health > 0) parts.push('Both sides held.');
      log(state, parts.join(' '), [seat, target.owner]);
      state.units = state.units.filter((u) => u.health > 0);
      // A soldier that wins moves in, and takes the hold if it stood in one.
      if (target.health <= 0 && unit.health > 0) {
        unit.at = target.at;
        if (hold && hold.owner !== seat) capture(state, hold, seat);
      }
      reveal(state, seat);
      checkElimination(state, target.owner);
      checkVictory(state);
      return;
    }

    case 'found': {
      const unit = ownUnit(state, seat, action.unit);
      if (unit.kind !== 'founder') throw new RuleError('Only a Founder can found a hold.');
      const problem = foundingProblem(state, seat, unit.at, claims(state));
      if (problem) throw new RuleError(problem);
      const capital = !player.founded;
      const hold: Hold = {
        id: state.nextId++,
        name: holdName(state),
        owner: seat,
        at: unit.at,
        size: 1,
        grain: 0,
        timber: 0,
        build: 'spearband',
        buildings: [],
        capitalOf: capital ? seat : null,
      };
      state.holds.push(hold);
      state.units = state.units.filter((u) => u.id !== unit.id);
      player.founded = true;
      log(state, capital ? `${player.name} founded the capital ${hold.name}.` : `${player.name} founded ${hold.name}.`);
      reveal(state, seat);
      checkVictory(state);
      return;
    }

    case 'build': {
      const hold = state.holds.find((h) => h.id === action.hold);
      if (!hold || hold.owner !== seat) throw new RuleError('That hold is not yours.');
      if (!isBuildKind(action.item)) throw new RuleError('That cannot be built.');
      if (!isUnitKind(action.item) && hold.buildings.includes(action.item)) throw new RuleError(`${hold.name} already has ${withArticle(BUILDINGS[action.item].name)}.`);
      hold.build = action.item;
      return;
    }

    default:
      throw new RuleError('That action is not known.');
  }
}

function capture(state: GameState, hold: Hold, seat: number) {
  const loser = hold.owner;
  hold.owner = seat;
  hold.size = Math.max(1, hold.size - 1);
  hold.build = 'spearband';
  hold.timber = 0;
  hold.grain = 0;
  for (const unit of state.units) if (unit.owner === seat && unit.at === hold.at) unit.moves = 0;
  const what = hold.capitalOf !== null ? `the capital ${hold.name}` : hold.name;
  log(state, `${nameOf(state, seat)} captured ${what} from ${nameOf(state, loser)}.`);
  checkElimination(state, loser);
}
