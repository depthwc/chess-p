import type { Color } from './types';

/** Full-move number and side to move from a FEN. */
export function moveClock(fen: string): { number: number; turn: Color } {
  const parts = fen.split(/\s+/);
  return { number: Number(parts[5]) || 1, turn: parts[1] === 'b' ? 'b' : 'w' };
}

/** "12. Nf3 Nc6 13. Bb5" from a list of SAN moves starting at `fen`. */
export function formatLine(fen: string, sans: string[], max = sans.length): string {
  let { number, turn } = moveClock(fen);
  const out: string[] = [];
  sans.slice(0, max).forEach((san, i) => {
    if (turn === 'w') out.push(`${number}. ${san}`);
    else out.push(i === 0 ? `${number}… ${san}` : san);
    if (turn === 'b') number += 1;
    turn = turn === 'w' ? 'b' : 'w';
  });
  return out.join(' ');
}

/** "12." for a White move, "12…" for a Black one. */
export function moveLabel(fenBefore: string): string {
  const { number, turn } = moveClock(fenBefore);
  return turn === 'w' ? `${number}.` : `${number}…`;
}
