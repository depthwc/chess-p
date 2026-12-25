import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyze,
  cancelReview,
  engineInfo,
  inDesktopApp,
  listOpenings,
  openingExplorer,
  rateMoves,
  reviewGame,
  setEngineConfig,
  stopAnalysis,
} from '@/backend/api';
import type {
  AnalysisUpdate,
  EngineInfo,
  MoveVerdict,
  MovesUpdate,
  OpeningEntry,
  OpeningInfo,
  ReviewSummary,
} from '@/backend/api';
import type { GameMove, Score } from '@/chess/types';

/*
  Results are matched on placement, side to move and castling only. The FENs
  come from two libraries (shakmaty in Rust, chess.js here), which may write the
  en passant field and the move counters differently for the same position.
*/
const fenKey = (fen: string) => fen.split(/\s+/).slice(0, 3).join(' ');
const sameFen = (a: string, b: string) => fenKey(a) === fenKey(b);

function message(e: unknown): string {
  return typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
}

/** Live multi-line analysis of one position, streamed while Stockfish deepens. */
export function useAnalysis(fen: string, opts: { enabled: boolean; depth: number; lines: number }) {
  const [update, setUpdate] = useState<AnalysisUpdate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { enabled, depth, lines } = opts;

  useEffect(() => {
    if (!inDesktopApp) return;
    if (!enabled) {
      setUpdate(null);
      void stopAnalysis().catch(() => {});
      return;
    }
    let alive = true;
    // Keep the old lines while re-running the same position at a new depth or width.
    setUpdate((prev) => (prev && sameFen(prev.fen, fen) ? prev : null));
    setError(null);
    analyze(fen, { depth, multipv: lines }, (u) => {
      if (alive && sameFen(u.fen, fen)) setUpdate(u);
    })
      .then((final) => {
        if (alive && final) setUpdate(final);
      })
      .catch((e) => alive && setError(message(e)));
    return () => {
      alive = false;
    };
  }, [fen, enabled, depth, lines]);

  const current = update && sameFen(update.fen, fen) ? update : null;
  return { update: current, error };
}

/**
 * Every legal move of the position, rated and grouped by the backend. The
 * "miss" grade depends on the opponent's last move, which the review supplies
 * a moment later, so it is applied here rather than by restarting the search.
 */
export function useRatedMoves(
  fen: string,
  opts: { enabled: boolean; depth: number; allowBook: boolean; recaptureSquare: string | null },
) {
  const [update, setUpdate] = useState<MovesUpdate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { enabled, depth, allowBook, recaptureSquare } = opts;

  useEffect(() => {
    if (!inDesktopApp || !enabled) {
      setUpdate(null);
      return;
    }
    let alive = true;
    setError(null);
    setUpdate((prev) => (prev && sameFen(prev.fen, fen) ? prev : null));
    // A short wait, so stepping quickly through a game does not start a search per position.
    const timer = window.setTimeout(() => {
      rateMoves(fen, { depth, allowBook, opponentErred: false, recaptureSquare }, (u) => {
        if (alive && sameFen(u.fen, fen)) setUpdate(u);
      })
        .then((final) => {
          if (alive && final) setUpdate(final);
        })
        .catch((e) => alive && setError(message(e)));
    }, 160);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [fen, enabled, depth, allowBook, recaptureSquare]);

  return { update: update && sameFen(update.fen, fen) ? update : null, error };
}

/** The opening book's view of the position: its name and the book moves from it. */
export function useOpening(fen: string, enabled: boolean) {
  const [info, setInfo] = useState<{ fen: string; value: OpeningInfo } | null>(null);
  useEffect(() => {
    if (!inDesktopApp || !enabled) return;
    let alive = true;
    openingExplorer(fen)
      .then((value) => alive && setInfo({ fen, value }))
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
  }, [fen, enabled]);
  return info && sameFen(info.fen, fen) ? info.value : null;
}

let openingList: Promise<OpeningEntry[]> | null = null;

/** Every named opening, fetched once and kept. */
export function useOpeningList(enabled: boolean) {
  const [list, setList] = useState<OpeningEntry[] | null>(null);
  useEffect(() => {
    if (!inDesktopApp || !enabled || list) return;
    openingList ??= listOpenings();
    let alive = true;
    openingList.then((l) => alive && setList(l)).catch(() => (openingList = null));
    return () => {
      alive = false;
    };
  }, [enabled, list]);
  return list;
}

export interface PositionEval {
  scoreWhite: Score | null;
  winWhite: number;
}

const verdictKey = (index: number, uci: string, fenBefore: string) => `${index}|${uci}|${fenKey(fenBefore)}`;

/**
 * Background review of the whole line: every position evaluated once (the
 * backend caches them), every move classified. Results are kept by position
 * and by move, so stepping back and branching keeps what is already known.
 */
export function useReview(startFen: string, moves: GameMove[], opts: { enabled: boolean; depth: number }) {
  const verdicts = useRef(new Map<string, MoveVerdict>());
  const positions = useRef(new Map<string, PositionEval>());
  const [version, setVersion] = useState(0);
  const [progress, setProgress] = useState<{ evaluated: number; total: number } | null>(null);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { enabled, depth } = opts;

  // A new depth makes the old judgements stale.
  useEffect(() => {
    verdicts.current.clear();
    positions.current.clear();
    setVersion((v) => v + 1);
  }, [depth]);

  const ucis = useMemo(() => moves.map((m) => m.uci), [moves]);
  const key = `${startFen}|${ucis.join(' ')}`;

  useEffect(() => {
    if (!inDesktopApp || !enabled) {
      setProgress(null);
      void cancelReview().catch(() => {});
      return;
    }
    let alive = true;
    const fens = [startFen, ...moves.map((m) => m.fenAfter)];
    setError(null);
    const timer = window.setTimeout(() => {
      reviewGame(startFen, ucis, depth, (e) => {
        if (!alive) return;
        if (e.kind === 'progress') setProgress({ evaluated: e.evaluated, total: e.total });
        else if (e.kind === 'position') {
          const fen = fens[e.index];
          if (fen) positions.current.set(fenKey(fen), { scoreWhite: e.scoreWhite, winWhite: e.winWhite });
          setVersion((v) => v + 1);
        } else {
          const v = e.verdict;
          verdicts.current.set(verdictKey(v.index, v.uci, v.fenBefore), v);
          setVersion((n) => n + 1);
        }
      })
        .then((s) => {
          if (alive && s) setSummary(s);
        })
        .catch((e) => alive && setError(message(e)));
    }, 350);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // `key` stands for startFen + moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, depth]);

  const list = useMemo(
    () => moves.map((m, i) => verdicts.current.get(verdictKey(i, m.uci, m.fenBefore)) ?? null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [moves, version],
  );

  const evals = useMemo(
    () => [startFen, ...moves.map((m) => m.fenAfter)].map((f) => positions.current.get(fenKey(f)) ?? null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [startFen, moves, version],
  );

  const done = list.every(Boolean);
  return { verdicts: list, evals, progress, summary, error, done };
}

export function useEngineInfo(threads: number | null, hashMb: number) {
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inDesktopApp) return;
    let alive = true;
    const apply = threads ? setEngineConfig(threads, hashMb) : Promise.resolve();
    apply
      .then(() => engineInfo())
      .then((i) => alive && setInfo(i))
      .catch((e) => alive && setError(message(e)));
    return () => {
      alive = false;
    };
  }, [threads, hashMb]);

  return { info, error };
}
