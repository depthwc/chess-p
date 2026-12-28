import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { explorePosition } from '@/backend/api';
import type { ExploreResult, RatedMove } from '@/backend/api';
import { parsePlacement } from '@/chess/board';
import { CLASS_META } from '@/chess/classes';
import { formatScore } from '@/chess/evaluation';
import { formatLine, moveLabel } from '@/chess/notation';
import type { Classification, Color } from '@/chess/types';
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
/** Every legal reply, ranked: the backend caps it at the number of legal moves. */
const ALL_REPLIES = 256;
/** Of each open move's replies, how many get theirs ready in the background. Others wait for a click. */
const PREPARE_TOP = 5;

const ERRORS: ReadonlySet<Classification> = new Set(['mistake', 'blunder', 'miss']);

const needsSearch = (n: TreeNode | undefined) => !!n && n.children === null && !n.loading && !n.outcome && !n.error;

/** Best for the player making them first: the engine's grades, ordered by winning chances. */
function bestFirst(moves: RatedMove[]): RatedMove[] {
  return [...moves].sort((a, b) => b.winPct - a.winPct || a.loss - b.loss);
}

/** Every move on screen: the root, and the replies of every open move. */
function visibleIds(tree: Tree, rootId: string | null, open: ReadonlySet<string>): string[] {
  if (!rootId || !tree[rootId]) return [];
  const out: string[] = [];
  const walk = (id: string) => {
    out.push(id);
    if (open.has(id)) for (const k of tree[id].children ?? []) if (tree[k]) walk(k);
  };
  walk(rootId);
  return out;
}

/**
 * What Stockfish prepares next: the selected move's replies first, then those of every move
 * on screen, nearest the root first, so opening a move is usually instant. Nothing deeper
 * than what can be opened in one click is searched.
 */
function nextToPrepare(tree: Tree, rootId: string | null, open: ReadonlySet<string>, selected: string | null): string | null {
  if (selected && needsSearch(tree[selected])) return selected;
  const strong = (id: string) => {
    const p = tree[id].parent;
    return !p || (tree[p].children ?? []).indexOf(id) < PREPARE_TOP;
  };
  const shown = visibleIds(tree, rootId, open).filter((id) => needsSearch(tree[id]) && strong(id));
  shown.sort((a, b) => tree[a].ply - tree[b].ply);
  return shown[0] ?? null;
}

/**
 * Why a move is what it is. The window opens on the move and every reply to it, best
 * first, each graded the Chess.com way. Clicking a move opens its replies in turn;
 * Stockfish prepares them in the background, so the tree only grows where you look.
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
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [status, setStatus] = useState<{ id: string | null; depth: number; prepared: number }>({ id: null, depth: 0, prepared: 0 });
  const session = useRef(0);
  const treeRef = useRef<Tree>({});
  const rootRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const openRef = useRef<ReadonlySet<string>>(new Set());
  const wakeRef = useRef<(() => void) | null>(null);

  const commit = useCallback((fn: (t: Tree) => Tree) => {
    treeRef.current = fn(treeRef.current);
    setTree(treeRef.current);
  }, []);
  const setOpenIds = useCallback((fn: (s: ReadonlySet<string>) => ReadonlySet<string>) => {
    openRef.current = fn(openRef.current);
    setOpen(openRef.current);
  }, []);
  const wake = () => {
    wakeRef.current?.();
    wakeRef.current = null;
  };

  /** One search: every reply to a move, best first, streamed into the tree as Stockfish deepens. */
  const prepare = useCallback(
    async (id: string, sid: number, startInfo: ExplainStart) => {
      const node = treeRef.current[id];
      if (!node) return;
      commit((t) => ({ ...t, [id]: { ...t[id], loading: true } }));
      setStatus((s) => ({ ...s, id, depth: 0 }));
      const apply = (res: ExploreResult) => {
        if (sid !== session.current) return;
        setStatus((s) => ({ ...s, depth: res.depth }));
        commit((t) => {
          const parent = t[id];
          if (!parent) return t;
          const next: Tree = { ...t };
          const ids: string[] = [];
          for (const m of bestFirst(res.moves)) {
            const cid = `${id} ${m.uci}`;
            const kid = next[cid] ? refreshNode(next[cid], m) : nodeFromRated(m, parent, false);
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
              multipv: ALL_REPLIES,
              recaptureSquare: node.captured ? node.to : null,
              also: [],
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
      if (sid === session.current) setStatus((s) => ({ ...s, id: null, prepared: s.prepared + 1 }));
    },
    [commit],
  );

  // A new move to explain: the move with its replies open, and Stockfish preparing what can be opened next.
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
    setOpenIds(() => new Set([root.id]));
    setRootId(root.id);
    rootRef.current = root.id;
    setSelected(root.id);
    selectedRef.current = root.id;
    setStatus({ id: null, depth: 0, prepared: 0 });
    void (async () => {
      while (sid === session.current) {
        const id = nextToPrepare(treeRef.current, rootRef.current, openRef.current, selectedRef.current);
        if (!id) {
          // Everything on screen is ready: wait until a move is opened.
          await new Promise<void>((resolve) => (wakeRef.current = resolve));
          continue;
        }
        await prepare(id, sid, start);
      }
    })();
    return () => {
      session.current += 1;
      wake();
    };
    // `start` defines the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  /** Selecting a move opens it: its replies appear, best first. */
  const select = useCallback(
    (id: string) => {
      setSelected(id);
      selectedRef.current = id;
      setOpenIds((s) => (s.has(id) ? s : new Set(s).add(id)));
      wake();
    },
    [setOpenIds],
  );

  const toggle = useCallback(
    (id: string) => {
      setOpenIds((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      wake();
    },
    [setOpenIds],
  );

  // ------------------------------------------------------------ pan & zoom --

  const [viewRef, size] = useElementSize<HTMLDivElement>();
  const [cam, setCam] = useState({ x: 24, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const layout = useMemo(() => (rootId ? layoutTree(tree, rootId, view, open) : null), [tree, rootId, view, open]);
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

  // A new tree, or the other view: the selected move near the top left, its best replies beside it, at a readable size.
  const readable = view === 'boards' ? 0.85 : 1;
  useEffect(() => {
    const p = selectedRef.current ? layout?.pos.get(selectedRef.current) : undefined;
    if (size.height && p) setCam({ k: readable, x: Math.min(24, size.width * 0.25 - p.x * readable), y: 24 - p.y * readable });
    // Only for a new tree, a new view, or the canvas first getting its size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootId, view, size.height > 0]);

  // As replies appear, every move shifts. Keep the selected one where it is on screen.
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
    if ((e.target as HTMLElement).closest('.tree-node, .tree-toggle, .tree-tools')) return;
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

  // Arrow keys walk the tree: right opens a move and steps into its replies, left steps back out.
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
  const preparing = status.id ? tree[status.id] : null;
  const shown = layout ? [...layout.pos.keys()] : [];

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
            </div>
          )}
        </div>

        <div className="explainer-main">
          <div className="explainer-bar">
            <p className="engine-status" aria-live="polite">
              <span className={preparing ? 'engine-dot engine-dot-live' : 'engine-dot'} aria-hidden="true" />
              {preparing ? (
                <>
                  Stockfish is grading the replies to {moveLabel(preparing.fenBefore)} {preparing.san}
                  <span className="meta tabular">
                    {' '}
                    · depth {status.depth || '…'} of {EXPLORE_DEPTH}
                  </span>
                </>
              ) : (
                <>
                  Every move on screen is graded
                  <span className="meta"> · click a move to open its replies</span>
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
            aria-label="Every reply to the move, best first. Click a move to open its replies. Drag to move around, scroll to zoom, arrow keys to walk the tree."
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
                  {shown.map((id) => {
                    // A bracket per open move: a grey trunk down to its last reply, and a short
                    // line in each reply's grade colour. The line to the selected move is drawn bold.
                    const n = tree[id];
                    const a = layout.pos.get(id);
                    const kids = open.has(id) ? (n?.children ?? []).filter((k) => layout.pos.has(k)) : [];
                    if (!n || !a || !kids.length) return null;
                    const x1 = a.x + dims.w;
                    const y1 = a.y + dims.h / 2;
                    const mid = x1 + dims.col / 2;
                    const yOf = (k: string) => layout.pos.get(k)!.y + dims.h / 2;
                    const x2 = layout.pos.get(kids[0])!.x;
                    const lit = kids.find(onPath);
                    return (
                      <g key={id}>
                        <path d={`M${x1},${y1} H${mid} V${yOf(kids[kids.length - 1])}`} stroke="var(--rule-strong)" strokeWidth={1.5} fill="none" />
                        {kids.map((k) => (
                          <path key={k} d={`M${mid},${yOf(k)} H${x2}`} stroke={`var(--cls-${tree[k].cls})`} strokeWidth={2} fill="none" />
                        ))}
                        {lit && (
                          <path
                            d={`M${x1},${y1} H${mid} V${yOf(lit)} H${x2}`}
                            stroke={`var(--cls-${tree[lit].cls})`}
                            strokeWidth={3}
                            strokeLinejoin="round"
                            fill="none"
                          />
                        )}
                      </g>
                    );
                  })}
                </svg>
                {shown.map((id) => {
                  const n = tree[id];
                  const p = layout.pos.get(id);
                  if (!n || !p) return null;
                  return (
                    <TreeNodeView
                      key={n.id}
                      node={n}
                      x={p.x}
                      y={p.y}
                      view={view}
                      selected={n.id === selected}
                      isOpen={open.has(n.id)}
                      theme={theme}
                      orientation={orientation}
                      onSelect={select}
                      onToggle={toggle}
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
              Best moves at the top · click a move to open its replies · drag to move, scroll to zoom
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

/**
 * One move in the tree: a labelled card, or a small board with the label underneath, and
 * on its right edge the button that opens or closes its replies (with how many there are).
 */
const TreeNodeView = memo(function TreeNodeView({
  node: n,
  x,
  y,
  view,
  selected,
  isOpen,
  theme,
  orientation,
  onSelect,
  onToggle,
}: {
  node: TreeNode;
  x: number;
  y: number;
  view: TreeView;
  selected: boolean;
  isOpen: boolean;
  theme: BoardTheme;
  orientation: Color;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const { w, h } = NODE_SIZE[view];
  const count = n.children?.length ?? 0;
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
    <>
      <button
        type="button"
        role="treeitem"
        aria-selected={selected}
        aria-expanded={count ? isOpen : undefined}
        className={view === 'boards' ? 'tree-node tree-node-board' : 'tree-node'}
        style={{ left: x, top: y, width: w, height: h, '--node-color': `var(--cls-${n.cls})` } as CSSProperties}
        onClick={() => onSelect(n.id)}
        title={`${CLASS_META[n.cls].label}${n.opening ? `: ${n.opening}` : ''}. Click to open its replies.`}
      >
        {view === 'boards' ? (
          <>
            <MiniBoard fen={n.fenAfter} size={w - 12} orientation={orientation} theme={theme} from={n.from} to={n.to} cls={n.cls} />
            <span className="tree-node-row">{label}</span>
          </>
        ) : (
          label
        )}
        {n.loading && <span className="tree-node-busy" aria-label="Stockfish is grading its replies" />}
      </button>
      {!n.outcome && !n.loading && (count > 0 || n.children === null) && (
        <button
          type="button"
          className="tree-toggle"
          style={{ left: x + w - (view === 'boards' ? 4 : 9), top: y + h / 2 - 9 }}
          aria-label={isOpen ? `Close the replies to ${n.san}` : `Open the ${count || ''} replies to ${n.san}`}
          title={isOpen ? 'Close the replies' : count ? `Open ${count} replies` : 'Open the replies'}
          onClick={() => (isOpen ? onToggle(n.id) : onSelect(n.id))}
        >
          {isOpen ? '−' : count ? count : '+'}
        </button>
      )}
    </>
  );
});
