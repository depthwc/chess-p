import type { RatedMove } from '@/backend/api';
import { PIECE_VALUE, makeMove, parseUci } from '@/chess/board';
import { CLASS_META, tacticTags } from '@/chess/classes';
import { formatScore } from '@/chess/evaluation';
import { formatLine, moveLabel } from '@/chess/notation';
import type { Classification, Color, Score, Square } from '@/chess/types';

/** One move in the explanation tree. The root is the move being explained. */
export interface TreeNode {
  id: string;
  parent: string | null;
  /** 0 for the root move, 1 for the replies to it, and so on. */
  ply: number;
  uci: string;
  san: string;
  mover: Color;
  from: Square;
  to: Square;
  captured: boolean;
  /** Value of what the move takes, in pawns (0 when nothing). */
  capturedValue: number;
  fenBefore: string;
  fenAfter: string;
  cls: Classification;
  scoreWhite: Score | null;
  /** Winning chances the mover gives away against their best move here. */
  loss: number;
  tags: string[];
  /** The named opening this move leads into, for book moves. */
  opening: string | null;
  /** The engine's expected continuation, starting with this move. */
  pvSan: string[];
  /** Asked for as a natural reply (a capture), not because the engine ranks it highly. */
  natural: boolean;
  /** null until explored. */
  children: string[] | null;
  loading: boolean;
  /** Depth Stockfish has reached on the replies to this move. */
  searchDepth: number;
  /** Every legal reply was asked for, not just the best few. */
  allReplies: boolean;
  /** Set when the game ends after this move. */
  outcome: 'checkmate' | 'stalemate' | 'draw' | null;
  error: string | null;
}

export type Tree = Record<string, TreeNode>;

/** What the explainer starts from: a move in a position, already graded. */
export interface ExplainStart {
  fen: string;
  uci: string;
  cls: Classification;
  scoreWhite: Score | null;
  loss: number;
  tags: string[];
  pvSan: string[];
  /** The engine's best move in the position, when this move is not it. */
  best: { san: string; scoreWhite: Score | null } | null;
  /** The explained move can be played from the current position. */
  playable: boolean;
  /** The game started from the initial position and is still in its opening: book moves count as book. */
  bookAllowed: boolean;
  opening: string | null;
}

export function makeNode(
  fenBefore: string,
  move: { uci: string; cls: Classification; scoreWhite: Score | null; loss: number; tags: string[]; pvSan: string[]; opening: string | null },
  parent: TreeNode | null,
  natural = false,
): TreeNode | null {
  const played = makeMove(fenBefore, parseUci(move.uci));
  if (!played) return null;
  return {
    id: parent ? `${parent.id} ${move.uci}` : move.uci,
    parent: parent?.id ?? null,
    ply: parent ? parent.ply + 1 : 0,
    uci: move.uci,
    san: played.san,
    mover: played.color,
    from: played.from,
    to: played.to,
    captured: !!played.captured,
    capturedValue: played.captured ? PIECE_VALUE[played.captured] : 0,
    fenBefore,
    fenAfter: played.fenAfter,
    cls: move.cls,
    scoreWhite: move.scoreWhite,
    loss: move.loss,
    tags: move.tags,
    opening: move.opening,
    pvSan: move.pvSan.length ? move.pvSan : [played.san],
    natural,
    children: null,
    loading: false,
    searchDepth: 0,
    allReplies: false,
    outcome: null,
    error: null,
  };
}

export function nodeFromRated(m: RatedMove, parent: TreeNode, natural: boolean): TreeNode | null {
  return makeNode(
    parent.fenAfter,
    {
      uci: m.uci,
      cls: m.classification,
      scoreWhite: m.scoreWhite,
      loss: m.loss,
      tags: tacticTags(m),
      pvSan: m.pvSan,
      opening: m.book ? `${m.book.eco} ${m.book.name}` : null,
    },
    parent,
    natural,
  );
}

/** A child's grade and evaluation refreshed from a deeper search, keeping what was found below it. */
export function refreshNode(node: TreeNode, m: RatedMove): TreeNode {
  return {
    ...node,
    cls: m.classification,
    scoreWhite: m.scoreWhite,
    loss: m.loss,
    tags: tacticTags(m),
    opening: m.book ? `${m.book.eco} ${m.book.name}` : null,
    pvSan: m.pvSan.length ? m.pvSan : node.pvSan,
  };
}

/* ------------------------------------------------------------------ layout -- */

/** Node sizes: a labelled card, or a small board with its label underneath. */
export const NODE_SIZE = {
  moves: { w: 176, h: 42, col: 64, row: 12 },
  boards: { w: 160, h: 192, col: 56, row: 16 },
} as const;
export type TreeView = keyof typeof NODE_SIZE;

export interface Layout {
  pos: Map<string, { x: number; y: number }>;
  width: number;
  height: number;
}

/**
 * Left to right by ply; each leaf takes a row, and a move sits level with its first (best)
 * reply. Only open moves show their replies.
 */
export function layoutTree(tree: Tree, rootId: string, view: TreeView, open: ReadonlySet<string>): Layout {
  const { w: NODE_W, h: NODE_H, col: COL_GAP, row: ROW_GAP } = NODE_SIZE[view];
  const pos = new Map<string, { x: number; y: number }>();
  let row = 0;
  let maxPly = 0;
  const place = (id: string): number => {
    const node = tree[id];
    maxPly = Math.max(maxPly, node.ply);
    const x = node.ply * (NODE_W + COL_GAP);
    const kids = open.has(id) ? (node.children ?? []).filter((k) => tree[k]) : [];
    if (!kids.length) {
      const y = row * (NODE_H + ROW_GAP);
      row += 1;
      pos.set(id, { x, y });
      return y;
    }
    // Level with its first reply, the best one, so the replies read downward from the move.
    const y = kids.map(place)[0];
    pos.set(id, { x, y });
    return y;
  };
  if (tree[rootId]) place(rootId);
  return { pos, width: (maxPly + 1) * (NODE_W + COL_GAP) - COL_GAP, height: Math.max(1, row) * (NODE_H + ROW_GAP) - ROW_GAP };
}

/* ------------------------------------------------------------ explanation -- */

/** Grades that leave the position in good shape. */
const SOUND: ReadonlySet<Classification> = new Set(['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced']);

const side = (c: Color) => (c === 'w' ? 'White' : 'Black');
const article = (label: string) => (/^[aeiou]/i.test(label) ? 'an' : 'a');

/** Plain-language explanation of a node, built from the engine's grades of it and of the moves around it. */
export function explainNode(tree: Tree, id: string, start: ExplainStart): string[] {
  const n = tree[id];
  if (!n) return [];
  const meta = CLASS_META[n.cls];
  const label = `${moveLabel(n.fenBefore)} ${n.san}`;
  const out: string[] = [];

  // What it is.
  out.push(
    `${label} ${meta.verdict}. ${n.cls === 'book' && n.opening ? `It is opening theory: ${n.opening}.` : meta.description}${n.tags.length ? ` It is ${article(n.tags[0])} ${n.tags.join(' and ').toLowerCase()}.` : ''}`,
  );

  // How it compares with the best move here.
  const siblings = n.parent ? (tree[n.parent].children ?? []).map((k) => tree[k]).filter(Boolean) : [];
  const best = n.parent ? siblings[0] : start.best ? { san: start.best.san, scoreWhite: start.best.scoreWhite } : null;
  if (best && best.san !== n.san && n.loss >= 0.5) {
    out.push(
      `${side(n.mover)}’s best move here is ${best.san} (${formatScore(best.scoreWhite)}). ${n.san} (${formatScore(n.scoreWhite)}) gives away ${n.loss.toFixed(1)} points of winning chances.`,
    );
  } else if (n.cls === 'great') {
    out.push(`Every other move is clearly worse: this is the move that holds the result.`);
  } else {
    out.push(`Evaluation after it: ${formatScore(n.scoreWhite)}.`);
  }

  if (n.outcome === 'checkmate') {
    out.push(`It is checkmate: ${side(n.mover)} wins.`);
    return out;
  }
  if (n.outcome) {
    out.push(`The game ends in a draw (${n.outcome}).`);
    return out;
  }

  // What the opponent can do about it.
  const opp = side(n.mover === 'w' ? 'b' : 'w');
  const replies = (n.children ?? []).map((k) => tree[k]).filter(Boolean);
  if (n.loading && !replies.length) {
    out.push(`Stockfish is looking at ${opp}’s replies…`);
  } else if (replies.length) {
    const good = replies.filter((r) => SOUND.has(r.cls));
    const bad = replies.filter((r) => !SOUND.has(r.cls));
    const named = (r: TreeNode) => `${r.san} (${CLASS_META[r.cls].label.toLowerCase()})`;
    // Replies come best first: name the best few, count the rest.
    const some = (xs: TreeNode[], k: number) =>
      xs.length > k ? `${xs.slice(0, k).map((r) => r.san).join(', ')} and ${xs.length - k} more` : xs.map((r) => r.san).join(', ');
    // The worst of the wrong replies, worst first.
    const worst = bad.slice(-2).reverse();
    const worstText = worst.length > 1 ? `; the worst are ${worst.map(named).join(' and ')}` : worst.length ? `: ${named(worst[0])}` : '';
    if (!good.length) {
      out.push(`${opp} has no good answer: every reply loses ground. The best is ${named(replies[0])}.`);
    } else if (!bad.length) {
      out.push(`Every reply holds for ${opp}. The best: ${some(good, 4)}.`);
    } else {
      out.push(
        `${opp} has ${good.length === 1 ? 'only one good answer' : `${good.length} good answers`}: ${some(good, 4)}. ${bad.length === 1 ? 'The other reply goes' : `The other ${bad.length} replies go`} wrong${worstText}.`,
      );
    }
    // The trap: the most tempting wrong reply, which is the one that takes the most.
    const trap = [...bad].sort((a, b) => b.capturedValue - a.capturedValue)[0];
    if (trap && (n.cls === 'tricky' || n.cls === 'brilliant' || good.length <= 1)) {
      const punish = (trap.children ?? []).map((k) => tree[k]).filter(Boolean)[0];
      const why = punish
        ? ` because of ${punish.san}${punish.tags.length ? ` (${punish.tags.join(', ').toLowerCase()})` : ''}, after which it is ${formatScore(punish.scoreWhite)}`
        : '';
      out.push(
        `${n.cls === 'tricky' ? 'That is the trick' : 'That is the point'}: ${opp} has to find ${good[0]?.san ?? 'the right reply'}. ${trap.san} looks natural but is ${article(CLASS_META[trap.cls].label)} ${CLASS_META[trap.cls].label.toLowerCase()}${why}.`,
      );
    }
  } else if (!n.children) {
    out.push(`Select this move again to see ${opp}’s replies.`);
  }

  // The expected continuation.
  if (n.pvSan.length > 1) out.push(`Expected line: ${formatLine(n.fenBefore, n.pvSan, 8)}`);
  if (n.error) out.push(n.error);
  return out;
}
