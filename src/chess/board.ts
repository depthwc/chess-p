import { Chess, DEFAULT_POSITION, validateFen } from 'chess.js';
import type { BoardMap, Color, GameMove, Piece, PieceSymbol, Square } from './types';

export const START_FEN = DEFAULT_POSITION;
export const FILES = 'abcdefgh';

export const PIECE_VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** fileIndex 0–7 (a–h), rankIndex 0–7 (rank 1–8). */
export function squareAt(fileIndex: number, rankIndex: number): Square {
  return `${FILES[fileIndex]}${rankIndex + 1}` as Square;
}

export function fileOf(sq: Square): number {
  return FILES.indexOf(sq[0]);
}

export function rankOf(sq: Square): number {
  return Number(sq[1]) - 1;
}

export function isLightSquare(sq: Square): boolean {
  return (fileOf(sq) + rankOf(sq)) % 2 === 1;
}

/** Reads the piece-placement field of a FEN without validating it, so the editor can show any position. */
export function parsePlacement(fen: string): BoardMap {
  const map: BoardMap = {};
  const rows = fen.trim().split(/\s+/)[0].split('/');
  rows.forEach((row, i) => {
    const rank = 7 - i;
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
      } else if (file < 8 && rank >= 0) {
        const color: Color = ch === ch.toUpperCase() ? 'w' : 'b';
        map[squareAt(file, rank)] = { color, type: ch.toLowerCase() as PieceSymbol };
        file += 1;
      }
    }
  });
  return map;
}

export function placementOf(map: BoardMap): string {
  const rows: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < 8; file++) {
      const p = map[squareAt(file, rank)];
      if (!p) {
        empty += 1;
        continue;
      }
      if (empty) row += empty;
      empty = 0;
      row += p.color === 'w' ? p.type.toUpperCase() : p.type;
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return rows.join('/');
}

export function sideToMove(fen: string): Color {
  return fen.split(/\s+/)[1] === 'b' ? 'b' : 'w';
}

export interface CastlingRights {
  K: boolean;
  Q: boolean;
  k: boolean;
  q: boolean;
}

const has = (map: BoardMap, sq: Square, color: Color, type: PieceSymbol) =>
  map[sq]?.color === color && map[sq]?.type === type;

/** Which castling rights the placement allows: king and rook still on their home squares. */
export function castlingPossible(map: BoardMap): CastlingRights {
  const wk = has(map, 'e1', 'w', 'k');
  const bk = has(map, 'e8', 'b', 'k');
  return {
    K: wk && has(map, 'h1', 'w', 'r'),
    Q: wk && has(map, 'a1', 'w', 'r'),
    k: bk && has(map, 'h8', 'b', 'r'),
    q: bk && has(map, 'a8', 'b', 'r'),
  };
}

export function castlingFromFen(fen: string): CastlingRights {
  const field = fen.split(/\s+/)[2] ?? '-';
  return { K: field.includes('K'), Q: field.includes('Q'), k: field.includes('k'), q: field.includes('q') };
}

export function buildFen(map: BoardMap, turn: Color, castling: CastlingRights): string {
  const possible = castlingPossible(map);
  const c =
    (castling.K && possible.K ? 'K' : '') +
    (castling.Q && possible.Q ? 'Q' : '') +
    (castling.k && possible.k ? 'k' : '') +
    (castling.q && possible.q ? 'q' : '');
  return `${placementOf(map)} ${turn} ${c || '-'} - 0 1`;
}

/** Why the position cannot be played, in words the editor can show; null when it can. */
export function positionProblem(map: BoardMap, turn: Color, castling: CastlingRights): string | null {
  const pieces = Object.entries(map) as [Square, Piece][];
  const count = (color: Color, type: PieceSymbol) => pieces.filter(([, p]) => p.color === color && p.type === type).length;

  if (count('w', 'k') !== 1) return count('w', 'k') === 0 ? 'Add a white king.' : 'White can only have one king.';
  if (count('b', 'k') !== 1) return count('b', 'k') === 0 ? 'Add a black king.' : 'Black can only have one king.';
  if (pieces.some(([sq, p]) => p.type === 'p' && (sq[1] === '1' || sq[1] === '8')))
    return 'Pawns cannot stand on the first or last rank. Promote or move them.';
  if (count('w', 'p') > 8 || count('b', 'p') > 8) return 'A side can have at most eight pawns.';
  for (const c of ['w', 'b'] as Color[]) {
    const side = c === 'w' ? 'White' : 'Black';
    if (pieces.filter(([, p]) => p.color === c).length > 16) return `${side} has more than sixteen pieces.`;
    // Extra pieces can only come from promoted pawns.
    const promoted =
      Math.max(0, count(c, 'q') - 1) + Math.max(0, count(c, 'r') - 2) + Math.max(0, count(c, 'b') - 2) + Math.max(0, count(c, 'n') - 2);
    if (count(c, 'p') + promoted > 8) return `${side} has more pieces than promotions allow.`;
  }

  const fen = buildFen(map, turn, castling);
  const check = validateFen(fen);
  if (!check.ok) return check.error ?? 'This position is not valid.';

  // The side that just moved cannot be left in check.
  const flipped = buildFen(map, turn === 'w' ? 'b' : 'w', castling);
  try {
    if (new Chess(flipped, { skipValidation: true }).inCheck()) {
      return `${turn === 'w' ? 'Black' : 'White'} is in check but it is ${turn === 'w' ? 'White' : 'Black'}’s move. Switch the side to move or move the king.`;
    }
  } catch {
    return 'This position is not valid.';
  }
  return null;
}

export function materialCount(map: BoardMap): Record<Color, Record<PieceSymbol, number>> {
  const zero = () => ({ p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 });
  const out = { w: zero(), b: zero() };
  for (const p of Object.values(map)) if (p) out[p.color][p.type] += 1;
  return out;
}

/** Pieces each side has lost since `start`, best first, and White's material lead in pawns. */
export function capturedSummary(start: BoardMap, current: BoardMap) {
  const a = materialCount(start);
  const b = materialCount(current);
  const order: PieceSymbol[] = ['q', 'r', 'b', 'n', 'p'];
  const lost = (c: Color) => order.flatMap((t) => Array(Math.max(0, a[c][t] - b[c][t])).fill(t) as PieceSymbol[]);
  const value = (c: Color) => order.reduce((s, t) => s + b[c][t] * PIECE_VALUE[t], 0);
  return { lostByWhite: lost('w'), lostByBlack: lost('b'), whiteLead: value('w') - value('b') };
}

export function parseUci(uci: string): { from: Square; to: Square; promotion?: PieceSymbol } {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: (uci[4] as PieceSymbol | undefined) || undefined,
  };
}

/** Plays a move on `fen` and returns it as a GameMove, or null when it is illegal. */
export function makeMove(fen: string, move: { from: Square; to: Square; promotion?: PieceSymbol }): GameMove | null {
  const chess = new Chess(fen);
  try {
    const m = chess.move({ from: move.from, to: move.to, promotion: move.promotion });
    return {
      san: m.san,
      uci: m.from + m.to + (m.promotion ?? ''),
      from: m.from,
      to: m.to,
      color: m.color,
      piece: m.piece,
      captured: m.captured,
      promotion: m.promotion,
      fenBefore: fen,
      fenAfter: chess.fen(),
    };
  } catch {
    return null;
  }
}

/** The squares that move on the board for a move, rook included when castling, for animation. */
export function movedSquares(move: GameMove): { from: Square; to: Square }[] {
  const out = [{ from: move.from, to: move.to }];
  if (move.piece === 'k' && Math.abs(fileOf(move.from) - fileOf(move.to)) === 2) {
    const rank = move.from[1];
    const kingside = fileOf(move.to) > fileOf(move.from);
    out.push({ from: `${kingside ? 'h' : 'a'}${rank}` as Square, to: `${kingside ? 'f' : 'd'}${rank}` as Square });
  }
  return out;
}

/** The same position for repetition purposes: placement, side, castling and en passant. */
export function positionKey(fen: string): string {
  return fen.split(/\s+/).slice(0, 4).join(' ');
}

export type GameResult = { over: false } | { over: true; result: '1-0' | '0-1' | '½-½'; reason: string };

export function gameResult(fen: string, history: string[]): GameResult {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) {
    return { over: true, result: chess.turn() === 'w' ? '0-1' : '1-0', reason: `Checkmate. ${chess.turn() === 'w' ? 'Black' : 'White'} wins.` };
  }
  if (chess.isStalemate()) return { over: true, result: '½-½', reason: 'Stalemate.' };
  if (chess.isInsufficientMaterial()) return { over: true, result: '½-½', reason: 'Draw by insufficient material.' };
  if (chess.isDrawByFiftyMoves()) return { over: true, result: '½-½', reason: 'Draw by the fifty-move rule.' };
  const key = positionKey(fen);
  if (history.filter((f) => positionKey(f) === key).length >= 3) return { over: true, result: '½-½', reason: 'Draw by threefold repetition.' };
  return { over: false };
}

export function kingSquare(fen: string, color: Color): Square | null {
  const map = parsePlacement(fen);
  for (const [sq, p] of Object.entries(map) as [Square, Piece][]) if (p.type === 'k' && p.color === color) return sq;
  return null;
}

export function inCheck(fen: string): boolean {
  try {
    return new Chess(fen).inCheck();
  } catch {
    return false;
  }
}

/** PGN of a game, with the SetUp/FEN headers when it did not start from the initial position. */
export function toPgn(startFen: string, moves: GameMove[], result?: string): string {
  const chess = new Chess(startFen);
  chess.setHeader('Event', 'Chess-P analysis');
  chess.setHeader('Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
  if (startFen !== START_FEN) {
    chess.setHeader('SetUp', '1');
    chess.setHeader('FEN', startFen);
  }
  for (const m of moves) chess.move(m.san);
  if (result) chess.setHeader('Result', result.replace('½-½', '1/2-1/2'));
  return chess.pgn();
}

/** Reads a PGN or a FEN. Throws with a readable message when it is neither. */
export function parseGameText(text: string): { startFen: string; moves: GameMove[] } {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Paste a PGN or a FEN first.');
  const looksLikeFen = /^[rnbqkpRNBQKP1-8]+(\/[rnbqkpRNBQKP1-8]+){7}(\s|$)/.test(trimmed);
  if (looksLikeFen) {
    const fields = trimmed.split(/\s+/);
    const fen = [fields[0], fields[1] ?? 'w', fields[2] ?? '-', fields[3] ?? '-', fields[4] ?? '0', fields[5] ?? '1'].join(' ');
    const check = validateFen(fen);
    if (!check.ok) throw new Error(`That FEN is not valid: ${check.error}`);
    return { startFen: new Chess(fen).fen(), moves: [] };
  }
  const chess = new Chess();
  try {
    chess.loadPgn(trimmed, { strict: false });
  } catch (e) {
    throw new Error(`That PGN could not be read: ${(e as Error).message}`);
  }
  const history = chess.history({ verbose: true });
  const startFen = history.length ? history[0].before : chess.fen();
  return {
    startFen,
    moves: history.map((m) => ({
      san: m.san,
      uci: m.from + m.to + (m.promotion ?? ''),
      from: m.from,
      to: m.to,
      color: m.color,
      piece: m.piece,
      captured: m.captured,
      promotion: m.promotion,
      fenBefore: m.before,
      fenAfter: m.after,
    })),
  };
}
