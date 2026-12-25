import { formatScoreShort } from '@/chess/evaluation';
import { pieceUrl } from '@/chess/pieces';
import type { Color, PieceSymbol, Score } from '@/chess/types';
import { cn } from '@/lib/utils';

/**
 * The evaluation as a column split between White and Black. White's share is
 * its winning chances, so the bar moves the way the game feels rather than
 * linearly in pawns.
 */
export function EvalBar({
  height,
  winWhite,
  scoreWhite,
  orientation,
}: {
  height: number;
  winWhite: number | null;
  scoreWhite: Score | null;
  orientation: Color;
}) {
  const white = winWhite ?? 50;
  const whiteAhead = white >= 50;
  const label = formatScoreShort(scoreWhite);
  return (
    <div
      className={cn('eval-bar', orientation === 'b' && 'eval-bar-flipped')}
      style={{ height }}
      role="meter"
      aria-label="Evaluation"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(white)}
      aria-valuetext={scoreWhite ? `${whiteAhead ? 'White' : 'Black'} ${label}` : 'Not evaluated'}
    >
      <div className="eval-bar-white" style={{ height: `${white}%` }} />
      {scoreWhite && (
        <span className={cn('eval-bar-label', whiteAhead ? 'eval-bar-label-white' : 'eval-bar-label-black')}>{label}</span>
      )}
    </div>
  );
}

export function PlayerStrip({
  color,
  name,
  detail,
  captured,
  lead,
  toMove,
}: {
  color: Color;
  name: string;
  detail?: string;
  /** Opponent pieces this side has taken, best first. */
  captured: PieceSymbol[];
  /** Material lead in pawns, shown only when positive. */
  lead: number;
  toMove: boolean;
}) {
  const takenColor: Color = color === 'w' ? 'b' : 'w';
  // One small stack per piece type, so "three pawns" reads at a glance.
  const groups: { type: PieceSymbol; count: number }[] = [];
  for (const p of captured) {
    const last = groups[groups.length - 1];
    if (last?.type === p) last.count++;
    else groups.push({ type: p, count: 1 });
  }
  return (
    <div className="player-strip">
      <span className={cn('player-chip', color === 'w' ? 'player-chip-white' : 'player-chip-black')} aria-hidden="true" />
      <span className="text-[0.8125rem] font-semibold">{name}</span>
      {detail && <span className="meta">{detail}</span>}
      {toMove && (
        <span className="to-move" aria-label="To move">
          <span className="to-move-dot" />
          <span className="meta">to move</span>
        </span>
      )}
      <span className="captured" aria-label={captured.length ? `Captured: ${captured.join(', ')}` : undefined}>
        {groups.map((g, i) => (
          <span key={i} className="captured-group">
            {Array.from({ length: g.count }, (_, k) => (
              <span
                key={k}
                className="captured-piece"
                data-color={takenColor}
                style={{ backgroundImage: `url("${pieceUrl(takenColor, g.type)}")` }}
              />
            ))}
          </span>
        ))}
        {lead > 0 && <span className="captured-lead tabular">+{lead}</span>}
      </span>
    </div>
  );
}
