import { memo } from 'react';
import { fileOf, parsePlacement, rankOf } from '@/chess/board';
import { pieceUrl } from '@/chess/pieces';
import type { Classification, Color, Piece, Square } from '@/chess/types';
import type { BoardTheme } from '@/state/settings';

/**
 * A small, static board for the explanation tree: one SVG per position, so a tree of
 * hundreds of moves stays light. The move just played stands out: its two squares are
 * tinted in its grade colour and an arrow runs from where the piece left to where it landed.
 */
export const MiniBoard = memo(function MiniBoard({
  fen,
  size,
  orientation,
  theme,
  from,
  to,
  cls,
}: {
  fen: string;
  size: number;
  orientation: Color;
  theme: BoardTheme;
  from?: Square;
  to?: Square;
  /** The move's grade, for its colour. */
  cls?: Classification;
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
  const color = cls ? `var(--cls-${cls})` : 'rgb(0 0 0)';
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden="true" className="mini-board">
      {squares}
      {from && <rect x={at(from)[0]} y={at(from)[1]} width={1} height={1} fill={color} fillOpacity={0.35} />}
      {to && <rect x={at(to)[0]} y={at(to)[1]} width={1} height={1} fill={color} fillOpacity={0.6} />}
      {(Object.entries(map) as [Square, Piece][]).map(([sq, p]) => {
        const [x, y] = at(sq);
        return <image key={sq} href={pieceUrl(p.color, p.type)} x={x} y={y} width={1} height={1} />;
      })}
      {from && to && <MoveArrow from={at(from)} to={at(to)} color={color} />}
    </svg>
  );
});

/** An arrow from the centre of one square to the centre of another, in board units. */
function MoveArrow({ from, to, color }: { from: [number, number]; to: [number, number]; color: string }) {
  const [fx, fy] = [from[0] + 0.5, from[1] + 0.5];
  const [tx, ty] = [to[0] + 0.5, to[1] + 0.5];
  const len = Math.hypot(tx - fx, ty - fy);
  if (!len) return null;
  const [ux, uy] = [(tx - fx) / len, (ty - fy) / len];
  const [nx, ny] = [-uy, ux];
  const HEAD = 0.55;
  const HALF = 0.34;
  const [bx, by] = [tx - ux * HEAD, ty - uy * HEAD];
  return (
    <g opacity={0.9}>
      <line x1={fx + ux * 0.15} y1={fy + uy * 0.15} x2={bx} y2={by} stroke={color} strokeWidth={0.24} />
      <polygon points={`${tx},${ty} ${bx + nx * HALF},${by + ny * HALF} ${bx - nx * HALF},${by - ny * HALF}`} fill={color} />
    </g>
  );
}
