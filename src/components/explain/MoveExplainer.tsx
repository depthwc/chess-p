import { Chess } from 'chess.js';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { explorePosition } from '@/backend/api';
import type { ExploreResult } from '@/backend/api';
import { PIECE_VALUE, parsePlacement } from '@/chess/board';
import { CLASS_META } from '@/chess/classes';
import { formatScore } from '@/chess/evaluation';
import { formatLine, moveLabel } from '@/chess/notation';
import type { Classification, Color, Square } from '@/chess/types';
import { Board } from '@/components/board/Board';
import { ClassBadge } from '@/components/ClassBadge';
import { Modal } from '@/components/ui/Modal';
import { Segmented } from '@/components/ui/Segmented';
import { useElementSize } from '@/hooks/useElementSize';
import type { BoardTheme } from '@/state/settings';
import { MiniBoard } from './MiniBoard';
import { NODE_SIZE, explainNode, layoutTree, makeNode, nodeFromRated, refreshNode } from './tree';
import type { ExplainStart, Tree, TreeNode, TreeView } from './tree';

/** Depth of each search in the tree. */
const EXPLORE_DEPTH = 14;
/** How many moves deep Stockfish keeps exploring on its own. */
const AUTO_PLY = 6;
/** Streamed results shallower than this would only make the tree flicker. */
const SHOW_FROM_DEPTH = 8;

const ERRORS: ReadonlySet<Classification> = new Set(['mistake', 'blunder', 'miss']);

/** How many replies to ask for: more near the root, all of them when asked. */
const repliesWanted = (n: TreeNode) => (n.allReplies ? 256 : n.ply === 0 ? 5 : n.ply === 1 ? 3 : 2);
/** How many of a node's replies are explored further without being asked. */
const autoBranch = (ply: number) => (ply <= 1 ? 6 : ply <= 3 ? 2 : 1);
const needsSearch = (n: TreeNode | undefined) => !!n && n.children === null && !n.loading && !n.outcome && !n.error;

/**
 * The replies a player reaches for first: taking material, the most valuable first, and
 * the piece that just moved before others of the same value. The engine may not rank them
 * among its best (they can be traps), so they are asked for by name.
 */
function naturalReplies(fen: string, justMoved: Square): string[] {
  try {
    const captures = new Chess(fen).moves({ verbose: true }).filter((m) => m.captured);
    const weight = (m: (typeof captures)[number]) => PIECE_VALUE[m.captured!] * 10 + (m.to === justMoved ? 1 : 0);
    captures.sort((a, b) => weight(b) - weight(a));
    return captures.slice(0, 2).map((m) => m.from + m.to + (m.promotion ?? ''));
  } catch {
    return [];
  }
}

function legalCount(fen: string): number {
  try {
    return new Chess(fen).moves().length;
  } catch {
    return 0;
  }
}

/** The next position Stockfish should look at: the selected move first, then breadth-first down the strongest lines. */
function nextToExplore(tree: Tree, rootId: string | null, selected: string | null): string | null {
  if (selected && needsSearch(tree[selected])) return selected;
  if (!rootId || !tree[rootId]) return null;
  const queue: TreeNode[] = [tree[rootId]];
  while (queue.length) {
    const n = queue.shift()!;
    if (needsSearch(n) && n.ply < AUTO_PLY) return n.id;
    (n.children ?? []).forEach((id, rank) => {
      const c = tree[id];
      if (c && (rank < autoBranch(c.ply) || (c.natural && c.ply <= 2))) queue.push(c);
    });
  }
  return null;
}

/**
 * Why a move is what it is: a tree of what can happen after it, every move graded the
 * Chess.com way and coloured by its grade, a board for whichever move is selected, and
 * the explanation in words. Stockfish keeps exploring while the window is open.
 */
export function MoveExplainer({
  start,
  theme,
  orientation,
  view,
  onViewChange,
  onClose,
  onPlay,
}: {
  start: ExplainStart | null;
  theme: BoardTheme;
  orientation: Color;
  view: TreeView;
  onViewChange: (v: TreeView) => void;
  onClose: () => void;
  /** Plays these moves, in order, from the current position. */
  onPlay: (ucis: string[]) => void;
}) {
  const [tree, setTree] = useState<Tree>({});
  const [rootId, setRootId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState<{ id: string | null; depth: number; explored: number }>({ id: null, depth: 0, explored: 0 });
  const session = useRef(0);
  const treeRef = useRef<Tree>({});
  const rootRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);

  const commit = useCallback((fn: (t: Tree) => Tree) => {
    treeRef.current = fn(treeRef.current);
    setTree(treeRef.current);
  }, []);
  const wake = () => {
    wakeRef.current?.();
    wakeRef.current = null;
  };

  /** One search: the replies to a move, streamed into the tree as Stockfish deepens. */
  const explore = useCallback(
    async (id: string, sid: number, startInfo: ExplainStart) => {
      const node = treeRef.current[id];
      if (!node) return;
      const also = naturalReplies(node.fenAfter, node.to);
      commit((t) => ({ ...t, [id]: { ...t[id], loading: true } }));
      setStatus((s) => ({ ...s, id, depth: 0 }));
      const apply = (res: ExploreResult) => {
        if (sid !== session.current || (!res.done && res.depth < SHOW_FROM_DEPTH)) return;
        setStatus((s) => ({ ...s, depth: res.depth }));
        commit((t) => {
          const parent = t[id];
          if (!parent) return t;
          const next: Tree = { ...t };
          const ids: string[] = [];
          for (const m of res.moves) {
            const cid = `${id} ${m.uci}`;
            const kid = next[cid] ? refreshNode(next[cid], m) : nodeFromRated(m, parent, also.includes(m.uci));
            if (!kid) continue;
            next[cid] = kid;
            ids.push(cid);
          }
          next[id] = { ...parent, children: ids, outcome: res.outcome, searchDepth: res.depth, loading: !res.done };
          return next;
        });
      };
      try {
        apply(
          await explorePosition(
            node.fenAfter,
            {
              depth: EXPLORE_DEPTH,
              multipv: repliesWanted(node),
              recaptureSquare: node.captured ? node.to : null,
              also,
              allowBook: startInfo.bookAllowed && node.ply < 30,
              opponentErred: ERRORS.has(node.cls),
            },
            apply,
          ),
        );
      } catch (e) {
        if (sid !== session.current) return;
        commit((t) => ({ ...t, [id]: { ...t[id], loading: false, children: t[id].children ?? [], error: `Could not look further: ${String(e)}` } }));
      }
      if (sid === session.current) setStatus((s) => ({ ...s, id: null, explored: s.explored + 1 }));
    },
    [commit],
  );

  // A new move to explain: a fresh tree, and Stockfish exploring it until the window closes.
  useEffect(() => {
    session.current += 1;
    const sid = session.current;
    wake();
    if (!start) {
      commit(() => ({}));
      setRootId(null);
      rootRef.current = null;
      return;
    }
    const root = makeNode(start.fen, start, null);
    if (!root) return;
    commit(() => ({ [root.id]: root }));
    setRootId(root.id);
    rootRef.current = root.id;
    setSelected(root.id);
    selectedRef.current = root.id;
    setStatus({ id: null, depth: 0, explored: 0 });
    void (async () => {
      while (sid === session.current) {
        const id = nextToExplore(treeRef.current, rootRef.current, selectedRef.current);
        if (!id) {
          // Nothing left on its own: wait for a click or a request for every move.
          await new Promise<void>((resolve) => (wakeRef.current = resolve));
          continue;
        }
        await explore(id, sid, start);
      }
    })();
    return () => {
      session.current += 1;
      wake();
    };
    // `start` defines the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const select = useCallback((id: string) => {
    setSelected(id);
    selectedRef.current = id;
    wake();
  }, []);

  const showAllReplies = (id: string) => {
    commit((t) => ({ ...t, [id]: { ...t[id], allReplies: true, children: null, loading: false } }));
    select(id);
  };

  // ------------------------------------------------------------ pan & zoom --

  const [viewRef, size] = useElementSize<HTMLDivElement>();
  const [cam, setCam] = useState({ x: 24, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const layout = useMemo(() => (rootId ? layoutTree(tree, rootId, view) : null), [tree, rootId, view]);
  const dims = NODE_SIZE[view];

  const fit = useCallback(() => {
    if (!layout || !size.width) return;
    const k = Math.max(0.2, Math.min(1, (size.width - 48) / layout.width, (size.height - 72) / layout.height));
    setCam({ k, x: Math.max(24, (size.width - layout.width * k) / 2), y: (size.height - layout.height * k) / 2 + 12 });
  }, [layout, size.width, size.height]);

  /** Puts a move a quarter of the way in from the left, level with the middle of the canvas. */
  const centerOn = useCallback(
    (id: string, k: number) => {
      const p = layout?.pos.get(id);
      if (!p || !size.width) return;
      setCam({ k, x: size.width * 0.25 - p.x * k, y: size.height / 2 - (p.y + dims.h / 2) * k });
    },
    [layout, size.width, size.height, dims.h],
  );

  // A new tree, or the other view: centre on the selected move at a readable size.
  const readable = view === 'boards' ? 0.85 : 1;
  useEffect(() => {
    if (size.height && selectedRef.current) centerOn(selectedRef.current, readable);
    // Only for a new tree, a new view, or the canvas first getting its size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootId, view, size.height > 0]);

  // As Stockfish grows the tree, every move shifts. Keep the selected one where it is on screen.
  const anchor = useRef<{ id: string; x: number; y: number; view: TreeView } | null>(null);
  useEffect(() => {
    const id = selectedRef.current;
    const p = id ? layout?.pos.get(id) : undefined;
    if (!id || !p) return;
    const prev = anchor.current;
    if (prev && prev.id === id && prev.view === view && (prev.x !== p.x || prev.y !== p.y)) {
      setCam((c) => ({ ...c, x: c.x - (p.x - prev.x) * c.k, y: c.y - (p.y - prev.y) * c.k }));
    }
    anchor.current = { id, x: p.x, y: p.y, view };
  }, [layout, view, selected]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.tree-node, .tree-tools')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y };
    setPanning(true);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setCam((c) => ({ ...c, x: d.cx + e.clientX - d.x, y: d.cy + e.clientY - d.y }));
  };
  const endPan = () => {
    drag.current = null;
    setPanning(false);
  };
  const zoomAt = (factor: number, px: number, py: number) =>
    setCam((c) => {
      const k = Math.max(0.2, Math.min(2.2, c.k * factor));
      return { k, x: px - ((px - c.x) * k) / c.k, y: py - ((py - c.y) * k) / c.k };
    });

  // The wheel zooms around the pointer; a passive listener could not stop the page scrolling.
  const viewport = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [rootId]);

  // Arrow keys walk the tree: right into the replies, left back, up and down between siblings.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const n = selected ? tree[selected] : null;
    if (!n) return;
    const siblings = n.parent ? (tree[n.parent].children ?? []) : [n.id];
    const at = siblings.indexOf(n.id);
    let next: string | undefined;
    if (e.key === 'ArrowRight') next = n.children?.[0];
    else if (e.key === 'ArrowLeft') next = n.parent ?? undefined;
    else if (e.key === 'ArrowDown') next = siblings[at + 1];
    else if (e.key === 'ArrowUp') next = siblings[at - 1];
    else return;
    e.preventDefault();
    if (!next) return;
    select(next);
    const p = layout?.pos.get(next);
    if (p) {
      const sx = p.x * cam.k + cam.x;
      const sy = p.y * cam.k + cam.y;
      if (sx < 0 || sy < 0 || sx + dims.w * cam.k > size.width || sy + dims.h * cam.k > size.height) centerOn(next, cam.k);
    }
  };

  // ------------------------------------------------------------------ render --

  const node = selected ? tree[selected] : null;
  const root = rootId ? tree[rootId] : null;
  const path: string[] = node ? node.id.split(' ') : [];
  const onPath = (id: string) => !!selected && (selected === id || selected.startsWith(`${id} `));
  const text = node && start ? explainNode(tree, node.id, start) : [];
  const exploring = status.id ? tree[status.id] : null;
  const replies = node && !node.outcome ? legalCount(node.fenAfter) : 0;

  return (
    <Modal
      open={!!start}
      title={root ? `Why ${moveLabel(root.fenBefore)} ${root.san} ${CLASS_META[root.cls].verdict}` : 'Move explanation'}
      onClose={onClose}
      width="max-w-[80rem]"
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Close
          </button>
          {start?.playable && root && (
            <>
              <button type="button" className="btn-secondary" disabled={!node || node.id === root.id} onClick={() => onPlay(path)}>
                Play this line
              </button>
              <button type="button" className="btn-primary" onClick={() => onPlay([root.uci])}>
                Play {root.san}
              </button>
            </>
          )}
        </>
      }
    >
      <div className="explainer">
        <div className="explainer-side">
          {node && (
            <Board
              position={parsePlacement(node.fenAfter)}
              orientation={orientation}
              size={288}
              theme={theme}
              showCoordinates
              lastMove={{ from: node.from, to: node.to }}
              badge={{ square: node.to, cls: node.cls }}
              label={`The position after ${node.san}`}
            />
          )}
          {node && (
            <div className="explainer-text" aria-live="polite">
              <p className="flex items-center gap-2">
                <ClassBadge cls={node.cls} size={22} />
                <span className="display text-[1.25rem]">
                  {moveLabel(node.fenBefore)} {node.san}
                </span>
                <span className="meta tabular">{formatScore(node.scoreWhite)}</span>
              </p>
              {text.map((t, i) => (
                <p key={i} className={i === 0 ? 'mt-2' : 'mt-2 text-muted-strong'}>
                  {t}
                </p>
              ))}
              {replies > 0 && !node.allReplies && (
                <button type="button" className="btn-secondary mt-3 text-xs" onClick={() => showAllReplies(node.id)}>
                  Show all {replies} replies
                </button>
              )}
            </div>
          )}
        </div>

        <div className="explainer-main">
          <div className="explainer-bar">
            <p className="engine-status" aria-live="polite">
              <span className={exploring ? 'engine-dot engine-dot-live' : 'engine-dot'} aria-hidden="true" />
              {exploring ? (
                <>
                  Stockfish is exploring after {moveLabel(exploring.fenBefore)} {exploring.san}
                  <span className="meta tabular">
                    {' '}
                    · depth {status.depth || '…'} of {EXPLORE_DEPTH} · {status.explored} positions
                  </span>
                </>
              ) : (
                <>
                  Stockfish explored {status.explored} positions
                  <span className="meta"> · click a move to look further</span>
                </>
              )}
            </p>
            <Segmented
              label="Tree shows"
              value={view}
              options={[
                { value: 'moves', label: 'Moves' },
                { value: 'boards', label: 'Boards' },
              ]}
              onChange={onViewChange}
            />
          </div>

          <div
            ref={(el) => {
              viewport.current = el;
              viewRef(el);
            }}
            className={panning ? 'tree-viewport tree-panning' : 'tree-viewport'}
            tabIndex={0}
            role="tree"
            aria-label="What can happen after the move. Drag to move around, scroll to zoom, arrow keys to walk the tree."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endPan}
            onPointerCancel={endPan}
            onKeyDown={onKeyDown}
          >
            {layout && rootId && (
              <div
                className="tree-canvas"
                style={{ width: layout.width, height: layout.height, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})` }}
              >
                <svg className="tree-edges" width={layout.width} height={layout.height} aria-hidden="true">
                  {Object.values(tree).map((n) => {
                    if (!n.parent) return null;
                    const a = layout.pos.get(n.parent);
                    const b = layout.pos.get(n.id);
                    if (!a || !b) return null;
                    const x1 = a.x + dims.w;
                    const y1 = a.y + dims.h / 2;
                    const x2 = b.x;
                    const y2 = b.y + dims.h / 2;
                    const mid = (x1 + x2) / 2;
                    return (
                      <path
                        key={n.id}
                        d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
                        stroke={`var(--cls-${n.cls})`}
                        strokeWidth={onPath(n.id) ? 3 : 2}
                        opacity={onPath(n.id) ? 1 : 0.55}
                        fill="none"
                      />
                    );
                  })}
                </svg>
                {Object.values(tree).map((n) => {
                  const p = layout.pos.get(n.id);
                  if (!p) return null;
                  return (
                    <TreeNodeView
                      key={n.id}
                      node={n}
                      x={p.x}
                      y={p.y}
                      view={view}
                      selected={n.id === selected}
                      theme={theme}
                      orientation={orientation}
                      onSelect={select}
                    />
                  );
                })}
              </div>
            )}
            <div className="tree-tools">
              <button type="button" className="icon-btn h-8 w-8" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.2, size.width / 2, size.height / 2)}>
                −
              </button>
              <button type="button" className="icon-btn h-8 w-8" aria-label="Zoom in" onClick={() => zoomAt(1.2, size.width / 2, size.height / 2)}>
                +
              </button>
              <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={fit}>
                Fit
              </button>
            </div>
            <div className="tree-legend meta" aria-hidden="true">
              Drag to move, scroll to zoom, click a move to see what follows
            </div>
          </div>
          {node && node.pvSan.length > 1 && (
            <p className="meta mt-2 truncate">Stockfish’s line: {formatLine(node.fenBefore, node.pvSan, 10)}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** One move in the tree: a labelled card, or a small board with the label underneath. */
const TreeNodeView = memo(function TreeNodeView({
  node: n,
  x,
  y,
  view,
  selected,
  theme,
  orientation,
  onSelect,
}: {
  node: TreeNode;
  x: number;
  y: number;
  view: TreeView;
  selected: boolean;
  theme: BoardTheme;
  orientation: Color;
  onSelect: (id: string) => void;
}) {
  const { w, h } = NODE_SIZE[view];
  const label = (
    <>
      <ClassBadge cls={n.cls} size={18} title="" />
      <span className="tree-node-san">
        {moveLabel(n.fenBefore)} {n.san}
      </span>
      <span className="tree-node-eval tabular">{formatScore(n.scoreWhite)}</span>
    </>
  );
  return (
    <button
      type="button"
      role="treeitem"
      aria-selected={selected}
      aria-expanded={n.children ? n.children.length > 0 : undefined}
      className={view === 'boards' ? 'tree-node tree-node-board' : 'tree-node'}
      style={{ left: x, top: y, width: w, height: h, '--node-color': `var(--cls-${n.cls})` } as CSSProperties}
      onClick={() => onSelect(n.id)}
      title={`${CLASS_META[n.cls].label}${n.opening ? `: ${n.opening}` : ''}`}
    >
      {view === 'boards' ? (
        <>
          <MiniBoard fen={n.fenAfter} size={w - 12} orientation={orientation} theme={theme} from={n.from} to={n.to} />
          <span className="tree-node-row">{label}</span>
        </>
      ) : (
        label
      )}
      {n.loading && <span className="tree-node-busy" aria-label="Stockfish is looking further" />}
      {!n.children && !n.loading && !n.outcome && <span className="tree-node-more" aria-hidden="true" />}
    </button>
  );
});
