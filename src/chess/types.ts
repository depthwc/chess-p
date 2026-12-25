import type { Color, PieceSymbol, Square } from 'chess.js';

export type { Color, PieceSymbol, Square };

export interface Piece {
  color: Color;
  type: PieceSymbol;
}

/** Partial map of occupied squares. Used by the board and the editor, so it may hold illegal positions. */
export type BoardMap = Partial<Record<Square, Piece>>;

/** Engine score from the side-to-move's point of view. */
export interface Score {
  type: 'cp' | 'mate';
  value: number;
}

export interface EngineLine {
  multipv: number;
  depth: number;
  score: Score;
  /** Principal variation in UCI notation, first move first. */
  pv: string[];
}

export interface Evaluation {
  fen: string;
  depth: number;
  lines: EngineLine[];
  /** Set for positions the engine is not asked about because the game is over. */
  terminal?: 'checkmate' | 'draw';
}

export type Classification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'interesting'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder'
  | 'forced';

export interface GameMove {
  san: string;
  uci: string;
  from: Square;
  to: Square;
  color: Color;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  promotion?: PieceSymbol;
  fenBefore: string;
  fenAfter: string;
}

export interface Arrow {
  from: Square;
  to: Square;
  color: string;
  /** 0–1, defaults to 0.8 */
  opacity?: number;
  /** Relative shaft width, defaults to 1 */
  width?: number;
}
