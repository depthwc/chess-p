import { memo } from 'react';
import { fileOf, parsePlacement, rankOf } from '@/chess/board';
import { pieceUrl } from '@/chess/pieces';
import type { Color, Piece, Square } from '@/chess/types';
import type { BoardTheme } from '@/state/settings';

/**
 * A small, static board for the explanation tree: one SVG per position, so a tree of
 * hundreds of moves stays light. The move just played is shaded, like on the real board.
 */
export const MiniBoard = memo(function MiniBoard({
  fen,
  size,
  orientation,
  theme,
  from,
  to,
}: {
  fen: string;
  size: number;
  orientation: Color;
  theme: BoardTheme;
  from?: Square;
  to?: Square;
}) {
  const map = parsePlacement(fen);
  const at = (sq: Square): [number, number] => {
    const f = fileOf(sq);
    const r = rankOf(sq);
    return orientation === 'w' ? [f, 7 - r] : [7 - f, r];
  };
  const squares = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const light = (x + y) % 2 === 0;
      squares.push(<rect key={`${x}${y}`} x={x} y={y} width={1} height={1} fill={light ? theme.light : theme.dark} />);
    }
  }
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden="true" className="mini-board">
      {squares}
      {[from, to].map((sq) => {
        if (!sq) return null;
        const [x, y] = at(sq);
        return <rect key={`m${sq}`} x={x} y={y} width={1} height={1} fill="rgb(0 0 0 / 0.18)" />;
      })}
      {(Object.entries(map) as [Square, Piece][]).map(([sq, p]) => {
        const [x, y] = at(sq);
        return <image key={sq} href={pieceUrl(p.color, p.type)} x={x} y={y} width={1} height={1} />;
      })}
    </svg>
  );
});
