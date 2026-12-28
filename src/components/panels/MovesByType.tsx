import type { MovesUpdate, RatedMove } from '@/backend/api';
import { CLASS_META, tacticTags } from '@/chess/classes';
import { formatLine } from '@/chess/notation';
import type { Classification } from '@/chess/types';
import { ClassBadge } from '@/components/ClassBadge';
import { EvalChip } from '@/components/panels/AnalysisCards';
import { Card } from '@/components/ui/primitives';

export type RatedWithClass = RatedMove & { cls: Classification };

/**
 * Order of the sections. Book first, then the engine's picks from best down.
 * Brilliant and great moves are always the engine's best move with something
 * extra, so they sit just above the plain best moves.
 */
const SECTION_ORDER: Classification[] = [
  'book',
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'tricky',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
  'forced',
];

const SECTION_TITLE: Record<Classification, string> = {
  book: 'Book moves',
  brilliant: 'Brilliant moves',
  great: 'Great moves',
  best: 'Best moves',
  excellent: 'Excellent moves',
  good: 'Good moves',
  tricky: 'Tricky moves',
  inaccuracy: 'Inaccuracies',
  mistake: 'Mistakes',
  miss: 'Misses',
  blunder: 'Blunders',
  forced: 'Forced move',
};

/**
 * Every legal move in the position, rated by Stockfish and set out in one
 * section per type, the way the Opening section lists book moves. Always on:
 * each new position is rated as soon as it appears.
 */
export function MovesByTypePanel({
  fen,
  update,
  moves,
  error,
  gameOver,
  waiting,
  onHover,
  onExplain,
}: {
  fen: string;
  update: MovesUpdate | null;
  /** The update's moves with their final grade (the miss rule applied). */
  moves: RatedWithClass[];
  error: string | null;
  gameOver: boolean;
  /** Why there is nothing to rate yet (an illegal position in the editor). */
  waiting?: string | null;
  onHover: (uci: string | null) => void;
  /** Opens the explanation of a move; moves are played from there. */
  onExplain: (move: RatedWithClass) => void;
}) {
  const status = waiting
    ? ''
    : update
    ? `${update.total} moves, depth ${update.depth}${update.done ? '' : ` of ${update.targetDepth}`}`
    : gameOver
      ? ''
      : 'Rating every move…';

  let body;
  if (waiting) body = <p className="meta">{waiting}</p>;
  else if (error) body = <p className="error-text">{error}</p>;
  else if (gameOver || (update?.done && update.total === 0)) body = <p className="meta">The game is over in this position.</p>;
  else if (!update || moves.length === 0)
    body = (
      <div className="space-y-5" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} style={{ opacity: 1 - i * 0.25 }}>
            <div className="mb-2 h-3 w-24 animate-pulse" style={{ background: 'var(--rule-faint)' }} />
            <div className="h-20 animate-pulse" style={{ background: 'var(--rule-faint)' }} />
          </div>
        ))}
      </div>
    );
  else
    body = SECTION_ORDER.map((cls) => {
      const items = moves.filter((m) => m.cls === cls);
      if (!items.length) return null;
      return (
        <Card key={cls} title={SECTION_TITLE[cls]} action={<span className="meta tabular">{items.length}</span>}>
          <ul className="-mx-1 space-y-0.5" onMouseLeave={() => onHover(null)}>
            {items.map((m) => (
              <li key={m.uci}>
                <button
                  type="button"
                  className="related-row line-row"
                  title={`Explain ${m.san} (${CLASS_META[cls].label})`}
                  aria-haspopup="dialog"
                  onMouseEnter={() => onHover(m.uci)}
                  onFocus={() => onHover(m.uci)}
                  onBlur={() => onHover(null)}
                  onClick={() => onExplain(m)}
                >
                  <span className="flex items-center gap-2.5">
                    <ClassBadge cls={cls} size={18} title="" />
                    <span className="w-12 shrink-0 text-[0.875rem] font-semibold">{m.san}</span>
                    <EvalChip score={m.scoreWhite} />
                  </span>
                  <span className="pv pv-wrap">{note(fen, m)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      );
    });

  return (
    <aside className="side side-left" aria-label="Moves by type">
      <div className="panel-heading">
        <h2 className="display text-[1.375rem]">Moves by type</h2>
        {status && <p className="meta tabular">{status}</p>}
      </div>
      {body}
    </aside>
  );
}

/** The second line of a move row: the opening it leads into, or the engine's line. */
function note(fen: string, m: RatedWithClass): string {
  const parts: string[] = [];
  if (m.book) parts.push(`${m.book.eco} ${m.book.name}`);
  parts.push(...tacticTags(m));
  if (m.mateIn && m.mateIn > 0) parts.push(`Mate in ${m.mateIn}`);
  if (!m.book && m.pvSan.length > 1) parts.push(formatLine(fen, m.pvSan, 5));
  return parts.join('. ') || formatLine(fen, m.pvSan, 5);
}
