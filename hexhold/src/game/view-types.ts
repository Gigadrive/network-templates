// What one player's browser is told about a game. The server builds it per seat (src/view.ts), so
// fog of war is enforced on the server: tiles a player has not seen arrive as '?', and other
// players' units and holds arrive only where that player can see them now.

import type { Banner, BuildingKind, BuildKind, UnitKind } from './rules.js';

export interface SeatView {
  seat: number;
  name: string;
  banner: Banner;
}

export interface PlayerView extends SeatView {
  eliminated: boolean;
  founded: boolean;
  score: number;
  holds: number;
}

export interface UnitView {
  id: number;
  owner: number;
  kind: UnitKind;
  at: number;
  health: number;
  /** Move points left; sent for the player's own units only. */
  moves: number | null;
}

export interface HoldView {
  id: number;
  name: string;
  owner: number;
  at: number;
  size: number;
  capital: boolean;
  buildings: BuildingKind[];
  /** The rest is sent for the player's own holds only. */
  own: null | {
    build: BuildKind | null;
    timber: number;
    grain: number;
    grainPerTurn: number;
    timberPerTurn: number;
    growthCost: number;
    /** Turns until it grows, or null when it is not growing. */
    growIn: number | null;
    /** Turns until the current build is done, or null. */
    doneIn: number | null;
  };
}

export interface BoardView {
  width: number;
  height: number;
  /** One character per tile; '?' where the player has never looked. */
  terrain: string;
  /** One character per tile; '1' where the player sees right now. */
  visible: string;
  /** The seat that claims each tile the player can see, or -1. */
  territory: number[];
  round: number;
  roundLimit: number;
  turn: number;
  seq: number;
  deadline: string | null;
  players: PlayerView[];
  units: UnitView[];
  holds: HoldView[];
  log: { round: number; text: string }[];
  winner: number | null;
  outcome: string | null;
}

export interface GameView {
  id: string;
  status: 'lobby' | 'active' | 'finished';
  version: number;
  me: number;
  turnSeconds: number;
  roundLimit: number;
  /** The invite path, shown to everyone in the lobby. */
  invitePath: string;
  seats: SeatView[];
  /** The server's clock when the view was built, so the countdown does not depend on the browser's. */
  serverNow: string;
  board: BoardView | null;
}

/** What the game's WebSocket sends. */
export type ServerMessage = { type: 'state'; view: GameView } | { type: 'error'; message: string };
