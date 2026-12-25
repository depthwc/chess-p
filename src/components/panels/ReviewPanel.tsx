import { useMemo } from 'react';
import type { MoveVerdict } from '@/backend/api';
import { CLASS_META, KEY_MOMENT_CLASSES, REVIEW_ORDER } from '@/chess/classes';
import { gameAccuracy } from '@/chess/evaluation';
import { moveLabel } from '@/chess/notation';
import type { Classification, GameMove } from '@/chess/types';
import { ClassBadge } from '@/components/ClassBadge';
import { useElementSize } from '@/hooks/useElementSize';
import type { PositionEval } from '@/hooks/useEngine';
import { Card } from '@/components/ui/primitives';

export function ReviewCard({
  moves,
  verdicts,
  evals,
  progress,
  ply,
  onGoto,
}: {
  moves: GameMove[];
  verdicts: (MoveVerdict | null)[];
  evals: (PositionEval | null)[];
  progress: { evaluated: number; total: number } | null;
  ply: number;
  onGoto: (ply: number) => void;
}) {
  const stats = useMemo(() => {
    const counts: Record<'w' | 'b', Partial<Record<Classification, number>>> = { w: {}, b: {} };
    const acc: Record<'w' | 'b', number[]> = { w: [], b: [] };
    verdicts.forEach((v, i) => {
      if (!v) return;
      const c = moves[i].color;
      counts[c][v.classification] = (counts[c][v.classification] ?? 0) + 1;
      if (v.classification !== 'book' && v.classification !== 'forced') acc[c].push(v.accuracy);
    });
    return { counts, white: gameAccuracy(acc.w), black: gameAccuracy(acc.b) };
  }, [verdicts, moves]);

  const reviewed = verdicts.filter(Boolean).length;
  const running = reviewed < moves.length;
  const keyMoments = verdicts
    .map((v, i) => ({ v, i }))
    .filter((x): x is { v: MoveVerdict; i: number } => !!x.v && KEY_MOMENT_CLASSES.has(x.v.classification));

  return (
    <Card title="Game review" action={running ? <span className="meta tabular">{reviewed} of {moves.length} rated</span> : undefined}>
      {running && (
        <div className="progress-track mb-5" aria-hidden="true">
          <div className="progress-fill" style={{ width: `${(reviewed / moves.length) * 100}%` }} />
        </div>
      )}
      <section className="grid grid-cols-2 gap-x-6" aria-label="Accuracy">
        <Figure label="White accuracy" value={stats.white} />
        <Figure label="Black accuracy" value={stats.black} />
      </section>

      <div className="edit-section">
        <span className="label mb-2">Evaluation{progress && running ? `, ${progress.evaluated} of ${progress.total} positions checked` : ''}</span>
        <EvalGraph evals={evals} verdicts={verdicts} ply={ply} onGoto={onGoto} />
      </div>

      <div className="edit-section">
        <table className="class-table">
          <thead>
            <tr>
              <th className="th-label text-right">White</th>
              <th className="th-label">
                <span className="sr-only">Classification</span>
              </th>
              <th className="th-label text-left">Black</th>
            </tr>
          </thead>
          <tbody>
            {REVIEW_ORDER.map((cls) => (
              <tr key={cls}>
                <td className="tabular text-right">{stats.counts.w[cls] ?? 0}</td>
                <td>
                  <span className="flex items-center justify-center gap-2">
                    <ClassBadge cls={cls} size={18} title="" />
                    <span>{CLASS_META[cls].label}</span>
                  </span>
                </td>
                <td className="tabular">{stats.counts.b[cls] ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="edit-section">
        <span className="label mb-1">Key moments</span>
        {keyMoments.length === 0 ? (
          <p className="meta">{running ? 'Key moments appear as the review goes.' : 'No brilliancies or errors in this game.'}</p>
        ) : (
          <ul className="-mx-1 space-y-0.5">
            {keyMoments.map(({ v, i }) => (
              <li key={i}>
                <button type="button" className="related-row line-row" aria-current={ply === i + 1 ? 'true' : undefined} onClick={() => onGoto(i + 1)}>
                  <span className="flex items-center gap-2.5">
                    <ClassBadge cls={v.classification} size={20} />
                    <span className="text-[0.875rem] font-semibold">
                      {moveLabel(moves[i].fenBefore)} {moves[i].san}
                    </span>
                    <span className="meta">
                      {CLASS_META[v.classification].label}
                      {v.bestSan && v.bestUci !== v.uci ? `, best was ${v.bestSan}` : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** A key figure: a rule with a number under it. */
function Figure({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="kpi">
      <span aria-hidden="true" className="animate-rule absolute top-0 right-0 left-0 h-px" style={{ background: 'var(--ink)' }} />
      <span aria-hidden="true" className="node node-tl" />
      <p className="display text-[2.25rem] tabular">{value === null ? '–' : value.toFixed(1)}</p>
      <p className="mt-2 text-[0.8125rem]">{label}</p>
    </div>
  );
}

function EvalGraph({
  evals,
  verdicts,
  ply,
  onGoto,
}: {
  evals: (PositionEval | null)[];
  verdicts: (MoveVerdict | null)[];
  ply: number;
  onGoto: (ply: number) => void;
}) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const height = 132;
  const n = Math.max(1, evals.length - 1);
  const x = (i: number) => (i / n) * width;
  const y = (win: number) => height - (win / 100) * height;

  // Unknown positions borrow their neighbour's value, so the shape stays continuous while the review runs.
  let last = 50;
  const wins = evals.map((e) => (e ? (last = e.winWhite) : last));
  const known = evals.some(Boolean);
  const area = `M0,${height} ${wins.map((w, i) => `L${x(i)},${y(w)}`).join(' ')} L${width},${height} Z`;

  const pick = (clientX: number, rect: DOMRect) => onGoto(Math.round(((clientX - rect.left) / rect.width) * n));

  return (
    <div ref={ref} className="eval-graph" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="slider"
          tabIndex={0}
          aria-label="Evaluation over the game. Click to go to a move."
          aria-valuemin={0}
          aria-valuemax={n}
          aria-valuenow={ply}
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            e.currentTarget.setPointerCapture(e.pointerId);
            pick(e.clientX, rect);
          }}
          onPointerMove={(e) => {
            if (e.buttons !== 1) return;
            pick(e.clientX, e.currentTarget.getBoundingClientRect());
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') onGoto(Math.max(0, ply - 1));
            else if (e.key === 'ArrowRight') onGoto(Math.min(n, ply + 1));
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <rect width={width} height={height} className="eval-graph-black" />
          {known && <path d={area} className="eval-graph-white" />}
          <line x1={0} x2={width} y1={height / 2} y2={height / 2} className="eval-graph-mid" />
          <line x1={x(ply)} x2={x(ply)} y1={0} y2={height} className="eval-graph-cursor" />
          {verdicts.map((v, i) =>
            v && KEY_MOMENT_CLASSES.has(v.classification) ? (
              <circle key={i} cx={x(i + 1)} cy={y(wins[i + 1])} r={3.5} className="eval-graph-dot" data-cls={v.classification} />
            ) : null,
          )}
        </svg>
      )}
    </div>
  );
}
