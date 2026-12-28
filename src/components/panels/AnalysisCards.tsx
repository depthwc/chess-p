import type { MoveVerdict } from '@/backend/api';
import { CLASS_META, tacticTags } from '@/chess/classes';
import { formatScore } from '@/chess/evaluation';
import { moveLabel } from '@/chess/notation';
import type { GameMove, Score } from '@/chess/types';
import { ClassBadge } from '@/components/ClassBadge';
import { Card } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

export function EvalChip({ score }: { score: Score | null | undefined }) {
  const whiteBetter = !score || (score.type === 'cp' ? score.value >= 0 : score.value > 0);
  return <span className={cn('eval-chip tabular', whiteBetter ? 'eval-chip-white' : 'eval-chip-black')}>{formatScore(score)}</span>;
}

/* ---------------------------------------------------------------- verdict -- */

export function VerdictCard({
  move,
  verdict,
  reviewing,
  onShowBest,
  onExplain,
}: {
  move: GameMove | null;
  verdict: MoveVerdict | null;
  reviewing: boolean;
  onShowBest: () => void;
  onExplain: () => void;
}) {
  if (!move) return null;
  const label = `${moveLabel(move.fenBefore)} ${move.san}`;
  if (!verdict) {
    return (
      <Card title="This move">
        <p className="display text-[1.5rem]">{label}</p>
        <p className="meta mt-2">{reviewing ? 'Stockfish is rating this move…' : 'Turn on game review in Settings to rate moves.'}</p>
      </Card>
    );
  }
  const meta = CLASS_META[verdict.classification];
  const isBest = verdict.bestUci === verdict.uci || !verdict.bestSan;
  return (
    <Card
      title="This move"
      action={
        <button type="button" className="btn-ghost -my-1 px-2.5 py-1 text-xs" aria-haspopup="dialog" onClick={onExplain}>
          Explain
        </button>
      }
    >
      <div className="flex items-start gap-4">
        <ClassBadge cls={verdict.classification} size={44} className="mt-0.5" />
        <div className="min-w-0">
          <p className="display text-[1.75rem]">
            {move.san} {meta.verdict}
          </p>
          <p className="meta mt-1.5">
            {move.san.endsWith('#') ? 'Checkmate.' : verdict.classification === 'book' && verdict.opening ? verdict.opening : meta.description}
            {tacticTags(verdict).length > 0 && ` ${tacticTags(verdict).join(', ')}.`}
          </p>
        </div>
      </div>
      <dl className="figures mt-5">
        <div className="figure">
          <dt className="label">Evaluation</dt>
          <dd className="display text-[1.375rem] tabular">
            {verdict.playedScoreWhite ? formatScore(verdict.playedScoreWhite) : move.san.endsWith('#') ? (move.color === 'w' ? '1-0' : '0-1') : '½-½'}
          </dd>
        </div>
        <div className="figure">
          <dt className="label">Accuracy</dt>
          <dd className="display text-[1.375rem] tabular">{Math.round(verdict.accuracy)}</dd>
        </div>
        {!isBest && (
          <div className="figure">
            <dt className="label">Best was</dt>
            <dd>
              <button type="button" className="best-link" onClick={onShowBest}>
                <span className="display text-[1.375rem]">{verdict.bestSan}</span>
                <span className="meta tabular">{formatScore(verdict.bestScoreWhite)}</span>
              </button>
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}
