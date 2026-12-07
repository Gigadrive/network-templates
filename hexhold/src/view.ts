// Builds what one seat may see of a game (the types are in game/view-types.ts).

import type { GameRow } from './db.js';
import { buildCost, claims, growthCost, holdYield, score, visibleTiles } from './game/rules.js';
import type { BoardView, GameView, HoldView } from './game/view-types.js';

export function viewFor(game: GameRow, seat: number): GameView {
  return {
    id: game.id,
    status: game.status,
    version: game.version,
    me: seat,
    turnSeconds: game.turnSeconds,
    roundLimit: game.roundLimit,
    invitePath: `/j/${game.invite}`,
    seats: game.seats,
    serverNow: new Date().toISOString(),
    board: game.state ? boardFor(game, seat) : null,
  };
}

function boardFor(game: GameRow, seat: number): BoardView {
  const state = game.state!;
  const finished = state.status === 'finished';
  const claimMap = claims(state);
  const seen = visibleTiles(state, seat);
  const explored = state.players[seat]?.explored ?? '';
  // Once the game is over, everyone sees the whole map.
  const canSee = (tile: number) => finished || seen.has(tile);
  const holdOwner = new Map(state.holds.map((h) => [h.id, h.owner]));

  const terrain = [...state.terrain].map((code, tile) => (finished || explored[tile] === '1' ? code : '?')).join('');
  const visible = [...state.terrain].map((_, tile) => (canSee(tile) ? '1' : '0')).join('');
  const territory = [...state.terrain].map((_, tile) => (canSee(tile) ? (holdOwner.get(claimMap[tile] ?? -1) ?? -1) : -1));

  const holds: HoldView[] = state.holds
    .filter((h) => h.owner === seat || canSee(h.at))
    .map((h) => {
      const base = { id: h.id, name: h.name, owner: h.owner, at: h.at, size: h.size, capital: h.capitalOf !== null, buildings: h.buildings };
      if (h.owner !== seat) return { ...base, own: null };
      const y = holdYield(state, h, claimMap);
      const surplus = y.grain - y.upkeep;
      const cost = growthCost(h.size);
      const blocked = h.build === 'founder' && h.size < 2;
      return {
        ...base,
        own: {
          build: h.build,
          timber: h.timber,
          grain: h.grain,
          grainPerTurn: surplus,
          timberPerTurn: y.timber,
          growthCost: cost,
          growIn: surplus > 0 ? Math.max(1, Math.ceil((cost - h.grain) / surplus)) : null,
          // Production lands at the start of the owner's next turn, so a finished build still takes one.
          doneIn: !h.build || blocked || y.timber <= 0 ? null : Math.max(1, Math.ceil((buildCost(h.build) - h.timber) / y.timber)),
        },
      };
    });

  return {
    width: state.width,
    height: state.height,
    terrain,
    visible,
    territory,
    round: state.round,
    roundLimit: state.roundLimit,
    turn: state.turn,
    seq: state.seq,
    deadline: state.deadline,
    players: state.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      banner: p.banner,
      eliminated: p.eliminated,
      founded: p.founded,
      score: score(state, p.seat, claimMap),
      holds: state.holds.filter((h) => h.owner === p.seat).length,
    })),
    units: state.units
      .filter((u) => u.owner === seat || canSee(u.at))
      .map((u) => ({ id: u.id, owner: u.owner, kind: u.kind, at: u.at, health: u.health, moves: u.owner === seat ? u.moves : null })),
    holds,
    log: state.log
      .filter((entry) => !entry.seats || entry.seats.includes(seat))
      .slice(-30)
      .reverse()
      .map((entry) => ({ round: entry.round, text: entry.text })),
    winner: state.winner,
    outcome: state.outcome,
  };
}
