import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { FILES, fileOf, isLightSquare, rankOf, squareAt } from '@/chess/board';
import { pieceName } from '@/chess/classes';
import { pieceUrl } from '@/chess/pieces';
import type { Arrow, BoardMap, Classification, Color, Piece, PieceSymbol, Square } from '@/chess/types';
import { ClassBadge } from '@/components/ClassBadge';
import type { BoardTheme } from '@/state/settings';
import { cn } from '@/lib/utils';

export type EditTool = 'move' | 'erase' | `${Color}${PieceSymbol}`;

export interface LegalMove {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
}

export interface BoardProps {
  position: BoardMap;
  orientation: Color;
  size: number;
  theme: BoardTheme;
  showCoordinates: boolean;
  turn?: Color;
  /** Which side the user may move: one colour, 'both' (whoever is to move) or 'none'. */
  movable?: Color | 'both' | 'none';
  legalMoves?: LegalMove[];
  onMove?: (from: Square, to: Square, promotion?: PieceSymbol) => void;
  autoQueen?: boolean;
  lastMove?: { from: Square; to: Square } | null;
  checkSquare?: Square | null;
  arrows?: Arrow[];
  badge?: { square: Square; cls: Classification } | null;
  /** Changes key whenever pieces should slide (a move played, or stepping through the game). */
  animation?: { key: string; moves: { from: Square; to: Square }[] } | null;
  editMode?: boolean;
  editTool?: EditTool;
  onEditPut?: (square: Square, piece: Piece | null) => void;
  onEditMove?: (from: Square, to: Square | null) => void;
  /** Squares to mark for attention (a screenshot square read with low confidence). */
  highlights?: Square[];
  /** In edit mode: where a piece on this square could legally go, shown as guidance only. */
  editGuide?: (from: Square) => Square[];
  label?: string;
}

interface DragState {
  from: Square;
  piece: Piece;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  /** Pointer went down on the already-selected square: a click there deselects. */
  deselectOnClick: boolean;
}

const USER_ARROW = 'var(--board-annotation)';

export function Board(props: BoardProps) {
  const {
    position,
    orientation,
    size,
    theme,
    showCoordinates,
    turn = 'w',
    movable = 'none',
    legalMoves = [],
    onMove,
    autoQueen,
    lastMove,
    checkSquare,
    arrows = [],
    badge,
    animation,
    editMode,
    editTool = 'move',
    onEditPut,
    onEditMove,
    editGuide,
    highlights,
    label,
  } = props;

  const boardRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Square | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverSquare, setHoverSquare] = useState<Square | null>(null);
  const [promo, setPromo] = useState<{ from: Square; to: Square; color: Color } | null>(null);
  const [userArrows, setUserArrows] = useState<{ from: Square; to: Square }[]>([]);
  const [userCircles, setUserCircles] = useState<Square[]>([]);
  const rightStart = useRef<Square | null>(null);
  const painting = useRef<Square | null>(null);
  const skipAnimation = useRef(false);

  const square = size / 8;
  const positionKey = useMemo(() => JSON.stringify(position), [position]);

  // A new position clears what belonged to the old one.
  useEffect(() => {
    setSelected(null);
    setPromo(null);
    setUserArrows([]);
    setUserCircles([]);
  }, [positionKey]);

  /** Display column/row (0–7, top-left origin) of a square for the current orientation. */
  const displayXY = useCallback(
    (sq: Square): [number, number] => {
      const f = fileOf(sq);
      const r = rankOf(sq);
      return orientation === 'w' ? [f, 7 - r] : [7 - f, r];
    },
    [orientation],
  );

  const squareFromPoint = useCallback(
    (x: number, y: number): Square | null => {
      const el = boardRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const col = Math.floor(((x - rect.left) / rect.width) * 8);
      const row = Math.floor(((y - rect.top) / rect.height) * 8);
      if (col < 0 || col > 7 || row < 0 || row > 7) return null;
      return orientation === 'w' ? squareAt(col, 7 - row) : squareAt(7 - col, row);
    },
    [orientation],
  );

  const canMove = (color: Color) => {
    if (editMode || !onMove || movable === 'none') return false;
    if (color !== turn) return false;
    return movable === 'both' || movable === color;
  };

  const targets = useMemo(() => {
    const from = drag?.active ? drag.from : selected;
    if (!from) return new Set<Square>();
    // Editing places pieces anywhere; the legal moves are only a guide.
    if (editMode) return new Set(editGuide?.(from) ?? []);
    return new Set(legalMoves.filter((m) => m.from === from).map((m) => m.to));
  }, [drag, selected, legalMoves, editMode, editGuide]);

  /** Tries a move; returns whether it was legal. Opens the promotion picker when needed. */
  const tryMove = (from: Square, to: Square, viaDrag: boolean): boolean => {
    const candidates = legalMoves.filter((m) => m.from === from && m.to === to);
    if (!candidates.length) return false;
    skipAnimation.current = viaDrag;
    if (candidates.some((m) => m.promotion)) {
      if (autoQueen) onMove?.(from, to, 'q');
      else setPromo({ from, to, color: position[from]?.color ?? turn });
    } else {
      onMove?.(from, to);
    }
    setSelected(null);
    return true;
  };

  // ------------------------------------------------------------ pointer --

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const sq = squareFromPoint(e.clientX, e.clientY);
    if (!sq || promo) return;

    if (e.button === 2) {
      if (editMode) {
        onEditPut?.(sq, null);
        return;
      }
      rightStart.current = sq;
      return;
    }
    if (e.button !== 0) return;

    if (!editMode) {
      setUserArrows([]);
      setUserCircles([]);
    }

    if (editMode && editTool !== 'move') {
      e.currentTarget.setPointerCapture(e.pointerId);
      painting.current = sq;
      if (editTool === 'erase') onEditPut?.(sq, null);
      else {
        const piece = { color: editTool[0] as Color, type: editTool[1] as PieceSymbol };
        const there = position[sq];
        // Clicking a square that already holds this piece takes it off again.
        onEditPut?.(sq, there && there.color === piece.color && there.type === piece.type ? null : piece);
      }
      return;
    }

    if (!editMode && selected && targets.has(sq)) {
      tryMove(selected, sq, false);
      return;
    }

    // Editing: with a piece picked up, a click on any other square puts it there.
    if (editMode && selected && sq !== selected) {
      onEditMove?.(selected, sq);
      setSelected(null);
      return;
    }

    const piece = position[sq];
    if (piece && (editMode || canMove(piece.color))) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({
        from: sq,
        piece,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: false,
        deselectOnClick: selected === sq,
      });
      setSelected(sq);
    } else {
      setSelected(null);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (painting.current && editMode && editTool !== 'move') {
      const sq = squareFromPoint(e.clientX, e.clientY);
      if (sq && sq !== painting.current) {
        painting.current = sq;
        onEditPut?.(sq, editTool === 'erase' ? null : { color: editTool[0] as Color, type: editTool[1] as PieceSymbol });
      }
      return;
    }
    if (!drag) return;
    const moved = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4;
    if (drag.active || moved) {
      setDrag({ ...drag, x: e.clientX, y: e.clientY, active: true });
      setHoverSquare(squareFromPoint(e.clientX, e.clientY));
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button === 2 && rightStart.current) {
      const from = rightStart.current;
      const to = squareFromPoint(e.clientX, e.clientY);
      rightStart.current = null;
      if (!to) return;
      if (from === to) {
        setUserCircles((c) => (c.includes(to) ? c.filter((s) => s !== to) : [...c, to]));
      } else {
        setUserArrows((a) =>
          a.some((x) => x.from === from && x.to === to) ? a.filter((x) => !(x.from === from && x.to === to)) : [...a, { from, to }],
        );
      }
      return;
    }
    painting.current = null;
    if (!drag) return;
    const target = squareFromPoint(e.clientX, e.clientY);
    if (drag.active) {
      if (editMode) {
        if (target !== drag.from) onEditMove?.(drag.from, target);
        setSelected(null);
      } else if (target && target !== drag.from) {
        if (!tryMove(drag.from, target, true)) setSelected(null);
      }
    } else if (drag.deselectOnClick) {
      setSelected(null);
    }
    setDrag(null);
    setHoverSquare(null);
  };

  const onPointerCancel = () => {
    setDrag(null);
    setHoverSquare(null);
    painting.current = null;
    rightStart.current = null;
  };

  // --------------------------------------------------------- animation --

  useLayoutEffect(() => {
    if (!animation) return;
    if (skipAnimation.current) {
      skipAnimation.current = false;
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = boardRef.current;
    if (!el) return;
    for (const { from, to } of animation.moves) {
      const piece = el.querySelector<HTMLElement>(`[data-square="${to}"] .piece`);
      if (!piece) continue;
      const [fx, fy] = displayXY(from);
      const [tx, ty] = displayXY(to);
      piece.style.transition = 'none';
      piece.style.transform = `translate(${(fx - tx) * 100}%, ${(fy - ty) * 100}%)`;
      piece.style.zIndex = '6';
      void piece.getBoundingClientRect();
      piece.style.transition = 'transform 190ms var(--ease-out-quint)';
      piece.style.transform = '';
      const done = () => {
        piece.style.zIndex = '';
        piece.style.transition = '';
      };
      piece.addEventListener('transitionend', done, { once: true });
      window.setTimeout(done, 260);
    }
    // Only a new animation key starts a slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animation?.key]);

  // ------------------------------------------------------------ render --

  const rows = [0, 1, 2, 3, 4, 5, 6, 7];
  const squares: Square[] = [];
  for (const row of rows) {
    for (const col of rows) {
      squares.push(orientation === 'w' ? squareAt(col, 7 - row) : squareAt(7 - col, row));
    }
  }

  const style = {
    width: size,
    height: size,
    '--sq-light': theme.light,
    '--sq-dark': theme.dark,
    '--sq': `${square}px`,
  } as CSSProperties;

  const allArrows: Arrow[] = [
    ...arrows,
    ...userArrows.map((a) => ({ ...a, color: USER_ARROW, opacity: 0.85 })),
  ];

  return (
    <div
      ref={boardRef}
      className={cn('board', editMode && 'board-edit', drag?.active && 'board-dragging')}
      style={style}
      role="img"
      aria-label={label ?? 'Chess board'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      {squares.map((sq, i) => {
        const piece = position[sq];
        const row = Math.floor(i / 8);
        const col = i % 8;
        const light = isLightSquare(sq);
        const isTarget = targets.has(sq);
        const dragging = drag?.active && drag.from === sq;
        return (
          <div key={sq} data-square={sq} className={cn('sq', light ? 'sq-light' : 'sq-dark')}>
            {lastMove && (lastMove.from === sq || lastMove.to === sq) && <span className="sq-mark sq-last" />}
            {selected === sq && <span className="sq-mark sq-selected" />}
            {checkSquare === sq && <span className="sq-mark sq-check" />}
            {highlights?.includes(sq) && <span className="sq-mark sq-flag" />}
            {hoverSquare === sq && drag?.active && <span className="sq-mark sq-hover" />}
            {showCoordinates && col === 0 && <span className="coord coord-rank">{sq[1]}</span>}
            {showCoordinates && row === 7 && <span className="coord coord-file">{sq[0]}</span>}
            {piece && (
              <span
                className={cn('piece', dragging && 'piece-lifted')}
                style={{ backgroundImage: `url("${pieceUrl(piece.color, piece.type)}")` }}
              />
            )}
            {isTarget && <span className={cn('sq-hint', piece ? 'sq-hint-capture' : 'sq-hint-move')} />}
            {badge?.square === sq && (
              <span className="sq-badge">
                <ClassBadge cls={badge.cls} size={Math.max(16, Math.round(square * 0.36))} />
              </span>
            )}
          </div>
        );
      })}

      <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
        {userCircles.map((sq) => {
          const [x, y] = displayXY(sq);
          return (
            <circle key={`c-${sq}`} cx={x + 0.5} cy={y + 0.5} r={0.45} fill="none" stroke={USER_ARROW} strokeWidth={0.07} opacity={0.85} />
          );
        })}
        {allArrows.map((a, i) => (
          <ArrowShape key={`${a.from}${a.to}${i}`} arrow={a} displayXY={displayXY} />
        ))}
      </svg>

      {promo && (
        <PromotionPicker
          color={promo.color}
          file={promo.to}
          fromTop={displayXY(promo.to)[1] === 0}
          col={displayXY(promo.to)[0]}
          onPick={(p) => {
            onMove?.(promo.from, promo.to, p);
            setPromo(null);
          }}
          onCancel={() => setPromo(null)}
        />
      )}

      {drag?.active &&
        createPortal(
          <span
            className="drag-ghost"
            style={{
              width: square,
              height: square,
              left: drag.x - square / 2,
              top: drag.y - square / 2,
              backgroundImage: `url("${pieceUrl(drag.piece.color, drag.piece.type)}")`,
            }}
          />,
          document.body,
        )}
    </div>
  );
}

function ArrowShape({ arrow, displayXY }: { arrow: Arrow; displayXY: (sq: Square) => [number, number] }) {
  const [fx, fy] = displayXY(arrow.from);
  const [tx, ty] = displayXY(arrow.to);
  const a = { x: fx + 0.5, y: fy + 0.5 };
  const b = { x: tx + 0.5, y: ty + 0.5 };
  const w = arrow.width ?? 1;
  const shaft = 0.15 * w;
  const headLen = 0.4;
  const headW = 0.44 + 0.06 * w;
  const dx = Math.abs(tx - fx);
  const dy = Math.abs(ty - fy);
  const knight = (dx === 1 && dy === 2) || (dx === 2 && dy === 1);

  // Knights get an L: along the long leg first, then the short one.
  const corner = knight ? (dx > dy ? { x: b.x, y: a.y } : { x: a.x, y: b.y }) : null;
  const start = corner ?? a;

  const len = Math.hypot(b.x - start.x, b.y - start.y) || 1;
  const ux = (b.x - start.x) / len;
  const uy = (b.y - start.y) / len;
  const nx = -uy;
  const ny = ux;
  // A straight arrow starts a little off the centre so it does not cover the piece it comes from.
  const s = corner ? { x: start.x - ux * (shaft / 2), y: start.y - uy * (shaft / 2) } : { x: start.x + ux * 0.18, y: start.y + uy * 0.18 };
  const tip = { x: b.x - ux * 0.08, y: b.y - uy * 0.08 };
  const e = { x: tip.x - ux * headLen, y: tip.y - uy * headLen };
  const pts = [
    [s.x + (nx * shaft) / 2, s.y + (ny * shaft) / 2],
    [e.x + (nx * shaft) / 2, e.y + (ny * shaft) / 2],
    [e.x + (nx * headW) / 2, e.y + (ny * headW) / 2],
    [tip.x, tip.y],
    [e.x - (nx * headW) / 2, e.y - (ny * headW) / 2],
    [e.x - (nx * shaft) / 2, e.y - (ny * shaft) / 2],
    [s.x - (nx * shaft) / 2, s.y - (ny * shaft) / 2],
  ]
    .map((p) => p.join(','))
    .join(' ');

  let leg: string | null = null;
  if (corner) {
    const lx = corner.x - a.x;
    const ly = corner.y - a.y;
    const ll = Math.hypot(lx, ly) || 1;
    const sx = a.x + (lx / ll) * 0.18;
    const sy = a.y + (ly / ll) * 0.18;
    leg = `M${sx},${sy} L${corner.x},${corner.y}`;
  }

  // One group with the opacity, so the joint of an L does not double up.
  return (
    <g opacity={arrow.opacity ?? 0.8} style={{ color: arrow.color }}>
      {leg && <path d={leg} stroke="currentColor" strokeWidth={shaft} fill="none" strokeLinecap="butt" />}
      <polygon points={pts} fill="currentColor" />
    </g>
  );
}

function PromotionPicker({
  color,
  col,
  fromTop,
  onPick,
  onCancel,
}: {
  color: Color;
  file: Square;
  col: number;
  fromTop: boolean;
  onPick: (p: PieceSymbol) => void;
  onCancel: () => void;
}) {
  const pieces: PieceSymbol[] = ['q', 'n', 'r', 'b'];
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => firstRef.current?.focus(), []);
  return (
    <div
      className="promo-scrim"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <div
        className="promo-column"
        role="dialog"
        aria-label="Promote to"
        style={{ left: `${col * 12.5}%`, [fromTop ? 'top' : 'bottom']: 0 }}
      >
        {(fromTop ? pieces : [...pieces].reverse()).map((p) => (
          <button
            key={p}
            ref={p === 'q' ? firstRef : undefined}
            type="button"
            className="promo-option"
            aria-label={`Promote to ${pieceName(p)}`}
            style={{ backgroundImage: `url("${pieceUrl(color, p)}")` }}
            onClick={() => onPick(p)}
          />
        ))}
      </div>
    </div>
  );
}

export { FILES };
