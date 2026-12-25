import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CastlingRights } from '@/chess/board';
import { pieceName } from '@/chess/classes';
import { pieceUrl } from '@/chess/pieces';
import type { Color, Piece, PieceSymbol, Square } from '@/chess/types';
import type { EditTool } from '@/components/board/Board';
import { EraserIcon, HandIcon } from '@/components/chess-icons';
import { cn } from '@/lib/utils';

const TYPES: PieceSymbol[] = ['k', 'q', 'r', 'b', 'n', 'p'];
const GHOST = 64;

/**
 * The board editor's tools. Pieces go on the board by dragging them from the
 * palette, or by choosing one and clicking squares; the hand moves pieces that
 * are already there, and the eraser clears squares.
 */
export function EditorTools({
  tool,
  onTool,
  onDropPiece,
  castling,
  possible,
  onCastling,
  fen,
  problem,
  onLoadFen,
}: {
  tool: EditTool;
  onTool: (t: EditTool) => void;
  /** A palette piece dragged onto a square. */
  onDropPiece: (square: Square, piece: Piece) => void;
  castling: CastlingRights;
  possible: CastlingRights;
  onCastling: (c: CastlingRights) => void;
  fen: string;
  problem: string | null;
  onLoadFen: (fen: string) => string | null;
}) {
  const [fenText, setFenText] = useState(fen);
  const [fenError, setFenError] = useState<string | null>(null);
  useEffect(() => setFenText(fen), [fen]);

  // Dragging from the palette.
  const drag = useRef<{ piece: Piece; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [ghost, setGhost] = useState<{ piece: Piece; x: number; y: number } | null>(null);

  const paletteHandlers = (piece: Piece) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { piece, x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.moved = true;
      if (d.moved) setGhost({ piece, x: e.clientX, y: e.clientY });
    },
    onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => {
      const d = drag.current;
      drag.current = null;
      setGhost(null);
      if (!d?.moved) return;
      suppressClick.current = true;
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-square]');
      const square = target?.dataset.square as Square | undefined;
      if (square) onDropPiece(square, piece);
    },
    onPointerCancel: () => {
      drag.current = null;
      setGhost(null);
    },
  });

  const toolButton = (t: EditTool, labelText: string, content: ReactNode, piece?: Piece) => (
    <button
      key={t}
      type="button"
      className={cn('tool-btn', tool === t && 'tool-btn-on')}
      aria-pressed={tool === t}
      aria-label={labelText}
      title={labelText}
      onClick={() => {
        // A drag onto the board is not also a click on the tool.
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        onTool(t);
      }}
      {...(piece ? paletteHandlers(piece) : {})}
    >
      {content}
    </button>
  );

  const castle = (key: keyof CastlingRights, text: string) => (
    <label className={cn('check-row', !possible[key] && 'opacity-40')}>
      <input
        type="checkbox"
        disabled={!possible[key]}
        checked={castling[key] && possible[key]}
        onChange={(e) => onCastling({ ...castling, [key]: e.target.checked })}
      />
      <span>{text}</span>
    </label>
  );

  return (
    <>
      <div className="flex gap-1.5">
        {toolButton('move', 'Move pieces', <HandIcon size={18} />)}
        {toolButton('erase', 'Erase', <EraserIcon size={18} />)}
      </div>
      {(['w', 'b'] as Color[]).map((c) => (
        <div key={c} className="mt-1.5 flex gap-1.5">
          {TYPES.map((t) =>
            toolButton(
              `${c}${t}` as EditTool,
              `${c === 'w' ? 'White' : 'Black'} ${pieceName(t)}: drag onto the board, or choose and click squares`,
              <span className="tool-piece" style={{ backgroundImage: `url("${pieceUrl(c, t)}")` }} />,
              { color: c, type: t },
            ),
          )}
        </div>
      ))}

      <div className="edit-section">
        <span className="label mb-1.5">Castling</span>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
          {castle('K', 'White O-O')}
          {castle('Q', 'White O-O-O')}
          {castle('k', 'Black O-O')}
          {castle('q', 'Black O-O-O')}
        </div>

        <label className="mt-4 block" data-invalid={fenError ? true : undefined}>
          <span className="label mb-1.5">FEN</span>
          <span className="flex gap-2">
            <input
              className="input tabular"
              value={fenText}
              spellCheck={false}
              onChange={(e) => {
                setFenText(e.target.value);
                setFenError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') setFenError(onLoadFen(fenText));
              }}
            />
            <button type="button" className="btn-secondary shrink-0" onClick={() => setFenError(onLoadFen(fenText))}>
              Load
            </button>
          </span>
        </label>
        {fenError && <p className="error-text mt-2">{fenError}</p>}
      </div>

      {problem ? (
        <p className="error-text mt-4" role="status">
          {problem}
        </p>
      ) : (
        <p className="meta mt-4" role="status">
          Legal position.
        </p>
      )}

      {ghost &&
        createPortal(
          <span
            className="drag-ghost"
            style={{
              width: GHOST,
              height: GHOST,
              left: ghost.x - GHOST / 2,
              top: ghost.y - GHOST / 2,
              backgroundImage: `url("${pieceUrl(ghost.piece.color, ghost.piece.type)}")`,
            }}
          />,
          document.body,
        )}
    </>
  );
}
