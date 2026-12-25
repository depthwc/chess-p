import { START_FEN } from '@/chess/board';
import type { GameMove } from '@/chess/types';

/**
 * One line of moves and a cursor into it. Playing a different move from an
 * earlier position replaces everything after it; playing the move that is
 * already next just steps forward.
 */
export interface GameState {
  startFen: string;
  moves: GameMove[];
  /** How many moves are applied: 0 is the start position. */
  ply: number;
  /** Bumped on every load or reset, so views can tell a new game from a new move. */
  gameId: number;
}

export type GameAction =
  | { type: 'play'; move: GameMove }
  | { type: 'goto'; ply: number }
  | { type: 'load'; startFen: string; moves?: GameMove[]; ply?: number }
  | { type: 'takeback'; plies?: number };

export const initialGame: GameState = { startFen: START_FEN, moves: [], ply: 0, gameId: 0 };

export function gameReducer(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    case 'play': {
      const next = state.moves[state.ply];
      if (next && next.uci === action.move.uci) return { ...state, ply: state.ply + 1 };
      return { ...state, moves: [...state.moves.slice(0, state.ply), action.move], ply: state.ply + 1 };
    }
    case 'goto':
      return { ...state, ply: Math.max(0, Math.min(state.moves.length, action.ply)) };
    case 'load': {
      const moves = action.moves ?? [];
      return { startFen: action.startFen, moves, ply: action.ply ?? moves.length, gameId: state.gameId + 1 };
    }
    case 'takeback': {
      const n = Math.min(action.plies ?? 1, state.moves.length);
      if (!n) return state;
      const moves = state.moves.slice(0, state.moves.length - n);
      return { ...state, moves, ply: Math.min(state.ply, moves.length) };
    }
  }
}

export function fenAt(state: GameState, ply = state.ply): string {
  return ply === 0 ? state.startFen : state.moves[ply - 1].fenAfter;
}

/** FENs of every position from the start up to and including `ply`. */
export function positionsUpTo(state: GameState, ply = state.ply): string[] {
  return [state.startFen, ...state.moves.slice(0, ply).map((m) => m.fenAfter)];
}
