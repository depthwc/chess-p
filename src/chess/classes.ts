import type { Classification } from './types';

export type ClassIcon = 'star' | 'thumb' | 'check' | 'book' | 'arrow' | 'cross';

export interface ClassMeta {
  label: string;
  /** Annotation glyph set as type (!!, ?!…). Classes without one draw an icon. */
  glyph?: string;
  icon?: ClassIcon;
  /** Completes "Nf3 …". */
  verdict: string;
  description: string;
}

export const CLASS_META: Record<Classification, ClassMeta> = {
  brilliant: {
    label: 'Brilliant',
    glyph: '!!',
    verdict: 'is brilliant',
    description: 'A good piece sacrifice, and the best or nearly best move.',
  },
  great: {
    label: 'Great',
    glyph: '!',
    verdict: 'is a great move',
    description: 'A move critical to the outcome: the only good one here.',
  },
  best: {
    label: 'Best',
    icon: 'star',
    verdict: 'is the best move',
    description: 'Stockfish’s first choice.',
  },
  excellent: {
    label: 'Excellent',
    icon: 'thumb',
    verdict: 'is excellent',
    description: 'Nearly as strong as the best move.',
  },
  good: {
    label: 'Good',
    icon: 'check',
    verdict: 'is good',
    description: 'A reasonable move. A stronger one was available.',
  },
  book: {
    label: 'Book',
    icon: 'book',
    verdict: 'is a book move',
    description: 'Known opening theory.',
  },
  tricky: {
    label: 'Tricky',
    glyph: '!?',
    verdict: 'is tricky',
    description: 'Not the best move, but a sacrifice or threat that puts your opponent in a hard spot.',
  },
  inaccuracy: {
    label: 'Inaccuracy',
    glyph: '?!',
    verdict: 'is an inaccuracy',
    description: 'A small slip. There was something better.',
  },
  mistake: {
    label: 'Mistake',
    glyph: '?',
    verdict: 'is a mistake',
    description: 'This gives back a real part of the advantage.',
  },
  miss: {
    label: 'Miss',
    icon: 'cross',
    verdict: 'is a miss',
    description: 'The opponent erred, and this misses the chance to win.',
  },
  blunder: {
    label: 'Blunder',
    glyph: '??',
    verdict: 'is a blunder',
    description: 'A serious error that swings the game.',
  },
  forced: {
    label: 'Forced',
    icon: 'arrow',
    verdict: 'is forced',
    description: 'The only legal move.',
  },
};

/** Order of the review table, best to worst. */
export const REVIEW_ORDER: Classification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'tricky',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

/** Classes worth jumping to from the review's key moments. */
export const KEY_MOMENT_CLASSES: ReadonlySet<Classification> = new Set(['brilliant', 'great', 'miss', 'mistake', 'blunder']);

const PIECE_NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export function pieceName(symbol: string): string {
  return PIECE_NAME[symbol] ?? symbol;
}

/** Groups of the moves-by-type list, best to worst, with the only-legal-move group last. */
export const MOVE_GROUP_ORDER: Classification[] = [...REVIEW_ORDER, 'forced'];

const GROUP_LABEL: Partial<Record<Classification, string>> = { great: 'Great move', best: 'Best move' };

/** The heading of a moves-by-type group: "Great move", "Best move", "Excellent"… */
export function groupLabel(cls: Classification): string {
  return GROUP_LABEL[cls] ?? CLASS_META[cls].label;
}

/**
 * Miss, after Chess.com: failing to capitalize on the opponent's mistake. The best move
 * would have left the mover winning; this one leaves the game in the balance. Same rule
 * as the backend's `is_miss` (src-tauri/src/chess/classify.rs).
 */
export function withMiss(cls: Classification, loss: number, win: number, bestWin: number, opponentErred: boolean): Classification {
  const error = cls === 'inaccuracy' || cls === 'mistake' || cls === 'blunder' || cls === 'tricky';
  return opponentErred && error && loss >= 8 && bestWin >= 70 && win >= 30 && win < 60 ? 'miss' : cls;
}

const PIECE_NAME_FOR_TAG: Record<string, string> = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };

/** Short tags for what a move does: "Knight sacrifice", "Exchange sacrifice", "Fork", "Mate threat". */
export function tacticTags(m: { sacrifice: { net: number; piece: string } | null; threat: 'fork' | 'mateThreat' | null }): string[] {
  const tags: string[] = [];
  if (m.sacrifice && m.sacrifice.net >= 2) {
    tags.push(m.sacrifice.piece === 'r' && m.sacrifice.net === 2 ? 'Exchange sacrifice' : `${PIECE_NAME_FOR_TAG[m.sacrifice.piece] ?? 'Piece'} sacrifice`);
  }
  if (m.threat === 'fork') tags.push('Fork');
  if (m.threat === 'mateThreat') tags.push('Mate threat');
  return tags;
}
