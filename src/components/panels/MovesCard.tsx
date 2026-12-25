import { useEffect, useRef } from 'react';
import type { MoveVerdict } from '@/backend/api';
import { moveClock } from '@/chess/notation';
import type { GameMove } from '@/chess/types';
import { ClassBadge } from '@/components/ClassBadge';

/**
 * The game as a scoresheet: numbered rows, White's move then Black's. The
 * current move is the inverted block — the one emphatic mark in the list.
 */
export function MoveList({
  startFen,
  moves,
  ply,
  verdicts,
  result,
  onGoto,
}: {
  startFen: string;
  moves: GameMove[];
  ply: number;
  verdicts: (MoveVerdict | null)[];
  result: string | null;
  onGoto: (ply: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [ply]);

  const { number: firstNumber, turn: firstTurn } = moveClock(startFen);
  type Row = { number: number; white: number | null; black: number | null };
  const rows: Row[] = [];
  moves.forEach((m, i) => {
    if (m.color === 'w' || rows.length === 0) {
      const number = rows.length === 0 ? firstNumber : rows[rows.length - 1].number + 1;
      rows.push({ number, white: m.color === 'w' ? i : null, black: m.color === 'b' ? i : null });
    } else {
      rows[rows.length - 1].black = i;
    }
  });

  const cell = (index: number | null) => {
    if (index === null) return <span className="move-cell move-cell-empty">…</span>;
    const m = moves[index];
    const v = verdicts[index];
    return (
      <button type="button" className="move-cell" aria-current={ply === index + 1 ? 'true' : undefined} onClick={() => onGoto(index + 1)}>
        <span className="truncate">{m.san}</span>
        {v && <ClassBadge cls={v.classification} size={15} />}
      </button>
    );
  };

  if (moves.length === 0) {
    return <p className="meta">No moves yet. {firstTurn === 'w' ? 'White' : 'Black'} to play.</p>;
  }

  return (
    <div ref={listRef} className="scoresheet" role="list" aria-label="Moves">
      <button type="button" className="move-start" aria-current={ply === 0 ? 'true' : undefined} onClick={() => onGoto(0)}>
        Start position
      </button>
      {rows.map((r) => (
        <div key={r.number} className="move-row" role="listitem">
          <span className="move-number tabular">{r.number}.</span>
          {cell(r.white)}
          {r.black !== null ? cell(r.black) : <span />}
        </div>
      ))}
      {result && <p className="move-result display">{result}</p>}
    </div>
  );
}
