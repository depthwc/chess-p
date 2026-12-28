/**
 * The IPC contract with the Rust backend (src-tauri/src/commands.rs).
 *
 * Every type here is mirrored by a serde struct on the Rust side with
 * `#[serde(rename_all = "camelCase")]`. Streaming results arrive over a Tauri
 * `Channel`; each command's promise resolves with the final value, or `null`
 * when a newer request of the same kind superseded it.
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import type { Classification, Score } from '../chess/types';

export interface EngineInfo {
  /** As the engine reports it, e.g. "Stockfish 19". */
  name: string;
  path: string;
  logicalCpus: number;
  analysisThreads: number;
  analysisHashMb: number;
}

export interface AnalysisLine {
  multipv: number;
  depth: number;
  uci: string;
  san: string;
  /** The principal variation, first move included, at most 14 moves. */
  pvUci: string[];
  pvSan: string[];
  /** Side-to-move point of view. */
  score: Score;
  scoreWhite: Score;
  /** Winning chances for the side to move, 0–100. */
  winPct: number;
  /** Relative to the engine's first line. */
  classification: Classification;
  /** First line, and every other line is at least 12 points of winning chances worse. */
  onlyMove: boolean;
  isCheck: boolean;
  isCapture: boolean;
  /** Positive: the side to move mates in n. Negative: gets mated in n. */
  mateIn: number | null;
}

export interface AnalysisUpdate {
  fen: string;
  depth: number;
  targetDepth: number;
  done: boolean;
  nps: number;
  lines: AnalysisLine[];
}

export interface MoveVerdict {
  /** Index into the move list (0 = the first move played). */
  index: number;
  uci: string;
  fenBefore: string;
  classification: Classification;
  /** Mover's winning chances with the best move, 0–100. */
  winBefore: number;
  /** Mover's winning chances after the move played. */
  winAfter: number;
  loss: number;
  accuracy: number;
  bestUci: string | null;
  bestSan: string | null;
  bestScoreWhite: Score | null;
  playedScoreWhite: Score | null;
  /** Name of the opening after this move, while the game is still in the book. */
  opening: string | null;
  sacrifice: Sacrifice | null;
  threat: Threat | null;
}

export type ReviewEvent =
  | { kind: 'progress'; evaluated: number; total: number }
  | { kind: 'position'; index: number; scoreWhite: Score | null; winWhite: number }
  | { kind: 'verdict'; verdict: MoveVerdict };

export interface ReviewSummary {
  accuracyWhite: number | null;
  accuracyBlack: number | null;
  complete: boolean;
  opening: string | null;
}

/** Material a move leaves for the taking, after the exchange it may start. */
export interface Sacrifice {
  /** Net material offered, in pawns (2 or more is a piece sacrifice). */
  net: number;
  /** The piece the opponent can win, as a lowercase letter. */
  piece: string;
  square: string;
}

export type Threat = 'fork' | 'mateThreat';

export interface BookTag {
  eco: string;
  name: string;
}

/** One legal move of the position, searched with all the others and graded like a move played. */
export interface RatedMove {
  uci: string;
  san: string;
  pvSan: string[];
  /** Side-to-move point of view. */
  score: Score;
  scoreWhite: Score;
  /** Winning chances for the side to move after this move, 0–100. */
  winPct: number;
  /** Winning chances given away compared with the best move. */
  loss: number;
  classification: Classification;
  /** Set when the move leads into a named opening line. */
  book: BookTag | null;
  sacrifice: Sacrifice | null;
  threat: Threat | null;
  isCheck: boolean;
  isCapture: boolean;
  mateIn: number | null;
  depth: number;
}

export interface MovesUpdate {
  fen: string;
  depth: number;
  targetDepth: number;
  done: boolean;
  /** Legal moves in the position. */
  total: number;
  /** Best first. */
  moves: RatedMove[];
}

export interface BookMove {
  uci: string;
  san: string;
  eco: string;
  name: string;
  /** Named lines continuing through this move: a rough measure of how much theory follows. */
  lines: number;
}

export interface OpeningInfo {
  inBook: boolean;
  eco: string | null;
  name: string | null;
  /** Book moves from here, the most-travelled first. */
  moves: BookMove[];
}

export interface OpeningEntry {
  eco: string;
  name: string;
  /** SAN moves from the initial position, separated by spaces. */
  moves: string;
}

/** True when the page runs inside the Tauri shell (not a plain browser tab). */
export const inDesktopApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function engineInfo(): Promise<EngineInfo> {
  return invoke<EngineInfo>('engine_info');
}

export function setEngineConfig(analysisThreads: number, analysisHashMb: number): Promise<void> {
  return invoke('set_engine_config', { analysisThreads, analysisHashMb });
}

export function analyze(
  fen: string,
  opts: { depth: number; multipv: number },
  onUpdate: (u: AnalysisUpdate) => void,
): Promise<AnalysisUpdate | null> {
  const channel = new Channel<AnalysisUpdate>();
  channel.onmessage = onUpdate;
  return invoke<AnalysisUpdate | null>('analyze', { fen, depth: opts.depth, multipv: opts.multipv, onUpdate: channel });
}

export function stopAnalysis(): Promise<void> {
  return invoke('stop_analysis');
}

export function reviewGame(
  startFen: string,
  moves: string[],
  depth: number,
  onEvent: (e: ReviewEvent) => void,
): Promise<ReviewSummary | null> {
  const channel = new Channel<ReviewEvent>();
  channel.onmessage = onEvent;
  return invoke<ReviewSummary | null>('review_game', { startFen, moves, depth, onEvent: channel });
}

export function cancelReview(): Promise<void> {
  return invoke('cancel_review');
}

/**
 * Every legal move, searched together and graded. `allowBook` marks moves into the
 * opening book as book; `recaptureSquare` is where the opponent just captured.
 */
export function rateMoves(
  fen: string,
  opts: { depth: number; allowBook: boolean; opponentErred: boolean; recaptureSquare: string | null },
  onUpdate: (u: MovesUpdate) => void,
): Promise<MovesUpdate | null> {
  const channel = new Channel<MovesUpdate>();
  channel.onmessage = onUpdate;
  return invoke<MovesUpdate | null>('rate_moves', { fen, ...opts, onUpdate: channel });
}

export function openingExplorer(fen: string): Promise<OpeningInfo> {
  return invoke<OpeningInfo>('opening_explorer', { fen });
}

export function listOpenings(): Promise<OpeningEntry[]> {
  return invoke<OpeningEntry[]>('list_openings');
}
