import type { Color, Score } from './types';

/** Centipawns treated as "mate" when a mate score has to be put on the centipawn scale. */
const MATE_CP = 10000;

export function negate(score: Score): Score {
  return { type: score.type, value: -score.value };
}

/** Converts a side-to-move score to White's point of view. */
export function toWhitePov(score: Score, turn: Color): Score {
  return turn === 'w' ? score : negate(score);
}

export function scoreToCp(score: Score): number {
  if (score.type === 'cp') return score.value;
  // "mate 0" means the side to move is already mated.
  if (score.value === 0) return -MATE_CP;
  return score.value > 0 ? MATE_CP - score.value * 10 : -MATE_CP - score.value * 10;
}

/**
 * Winning chances (0–100) for the side the score belongs to.
 * Same logistic model Lichess uses to turn centipawns into expected points.
 */
export function winPct(score: Score): number {
  if (score.type === 'mate') {
    if (score.value === 0) return 0;
    return score.value > 0 ? 100 : 0;
  }
  const cp = Math.max(-1500, Math.min(1500, score.value));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Per-move accuracy from the drop in winning chances (Lichess formula, clamped 0–100). */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  const diff = Math.max(0, winBefore - winAfter);
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411 + 1;
  return Math.max(0, Math.min(100, raw));
}

/** Blend of arithmetic and harmonic mean: one bad blunder hurts, as it should. */
export function gameAccuracy(accuracies: number[]): number | null {
  if (accuracies.length === 0) return null;
  const mean = accuracies.reduce((s, a) => s + a, 0) / accuracies.length;
  const harmonic = accuracies.length / accuracies.reduce((s, a) => s + 1 / Math.max(a, 1), 0);
  return (mean + harmonic) / 2;
}

/** Formats a White-POV score: "+1.24", "−0.50", "M3", "−M2". */
export function formatScore(score: Score | null | undefined): string {
  if (!score) return '…';
  if (score.type === 'mate') {
    if (score.value === 0) return '#';
    return `${score.value > 0 ? '' : '−'}M${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  if (Math.abs(pawns) < 0.005) return '0.00';
  return `${pawns > 0 ? '+' : '−'}${Math.abs(pawns).toFixed(2)}`;
}

/** Short form for the eval bar: "1.2", "M3". */
export function formatScoreShort(score: Score | null | undefined): string {
  if (!score) return '';
  if (score.type === 'mate') return score.value === 0 ? '#' : `M${Math.abs(score.value)}`;
  const pawns = Math.abs(score.value / 100);
  return pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1);
}
