import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Chess } from 'chess.js';
import { explorePosition } from '@/backend/api';
import { PIECE_VALUE, parsePlacement } from '@/chess/board';
import { CLASS_META } from '@/chess/classes';
import { formatScore } from '@/chess/evaluation';
import { moveLabel } from '@/chess/notation';
import type { Color, Square } from '@/chess/types';
import { Board } from '@/components/board/Board';
import { ClassBadge } from '@/components/ClassBadge';
import { Modal } from '@/components/ui/Modal';
import { useElementSize } from '@/hooks/useElementSize';
import type { BoardTheme } from '@/state/settings';
import { NODE_H, NODE_W, explainNode, layoutTree, makeNode, nodeFromRated } from './tree';
import type { ExplainStart, Tree, TreeNode } from './tree';

/** Depth of each step of the tree: quick enough to feel live, deep enough to trust. */
const EXPLORE_DEPTH = 14;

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

/**
 * Why a move is what it is: a tree of what can happen after it, every move coloured
 * by its grade, a board for whichever move is selected, and the explanation in words.
 * The tree can be dragged and zoomed, and any move opened further.
 */
export function MoveExplainer({
  start,
  theme,
  orientation,
  onClose,
  onPlay,
}: {
  start: ExplainStart | null;
  theme: BoardTheme;
  orientation: Color;
  onClose: () => void;
  /** Plays these moves, in order, from the current position. */
  onPlay: (ucis: string[]) => void;
}) {
  const [tree, setTree] = useState<Tree>({});
  const [rootId, setRootId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const session = useRef(0);
  const treeRef = useRef<Tree>({});
  const commit = useCallback((fn: (t: Tree) => Tree) => {
    treeRef.current = fn(treeRef.current);
    setTree(treeRef.current);
  }, []);

  const expand = useCallback(async (id: string, multipv: number) => {
    const sid = session.current;
    const node = treeRef.current[id];
    if (!node || node.children || node.loading) return;
    commit((t) => ({ ...t, [id]: { ...t[id], loading: true } }));
    try {
      const res = await explorePosition(node.fenAfter, {
        depth: EXPLORE_DEPTH,
        multipv,
        recaptureSquare: node.captured ? node.to : null,
        also: naturalReplies(node.fenAfter, node.to),
      });
      if (sid !== session.current) return;
      commit((t) => {
        const parent = t[id];
        if (!parent) return t;
        const kids = res.moves.map((m) => nodeFromRated(m, parent)).filter((k): k is TreeNode => !!k);
        const next: Tree = { ...t, [id]: { ...parent, loading: false, children: kids.map((k) => k.id), outcome: res.outcome } };
        for (const k of kids) next[k.id] = k;
        return next;
      });
      return res;
    } catch (e) {
      if (sid !== session.current) return;
      commit((t) => ({ ...t, [id]: { ...t[id], loading: false, children: [], error: `Could not look further: ${String(e)}` } }));
    }
  }, [commit]);

  // A new move to explain: a fresh tree, its replies, and the best answer to each.
  useEffect(() => {
    session.current += 1;
    if (!start) {
      commit(() => ({}));
      setRootId(null);
      return;
    }
    const root = makeNode(start.fen, start, null);
    if (!root) return;
    commit(() => ({ [root.id]: root }));
    setRootId(root.id);
    setSelected(root.id);
    const sid = session.current;
    void (async () => {
      const res = await expand(root.id, 4);
      if (!res || sid !== session.current) return;
      for (const m of res.moves) await expand(`${root.id} ${m.uci}`, 2);
    })();
  }, [start, expand, commit]);

  const select = (id: string) => {
    setSelected(id);
    const n = treeRef.current[id];
    if (n && !n.children && !n.loading) void expand(id, 3);
  };

  // ------------------------------------------------------------ pan & zoom --

  const [viewRef, view] = useElementSize<HTMLDivElement>();
  const [cam, setCam] = useState({ x: 24, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const layout = useMemo(() => (rootId ? layoutTree(tree, rootId) : null), [tree, rootId]);

  const fit = useCallback(() => {
    if (!layout || !view.width) return;
    const k = Math.max(0.45, Math.min(1, (view.width - 48) / layout.width, (view.height - 48) / layout.height));
    setCam({ k, x: Math.max(24, (view.width - layout.width * k) / 2), y: (view.height - layout.height * k) / 2 });
  }, [layout, view.width, view.height]);

  // Re-centre when a new tree starts, and once its first replies arrive.
  const childCount = rootId ? (tree[rootId]?.children?.length ?? 0) : 0;
  useEffect(() => {
    if (view.height) fit();
    // Only for a new tree, and when the first level appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootId, childCount > 0, view.height > 0]);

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
      const k = Math.max(0.35, Math.min(2.2, c.k * factor));
      return { k, x: px - ((px - c.x) * k) / c.k, y: py - ((py - c.y) * k) / c.k };
    });

  // The wheel zooms around the pointer; a passive listener cannot stop the dialog from scrolling.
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
    else if (e.key === 'Enter') next = n.id;
    else return;
    e.preventDefault();
    if (next) select(next);
  };

  // ------------------------------------------------------------------ render --

  const node = selected ? tree[selected] : null;
  const root = rootId ? tree[rootId] : null;
  const path: string[] = node ? node.id.split(' ') : [];
  const onPath = (id: string) => !!selected && (selected === id || selected.startsWith(`${id} `));
  const text = node && start ? explainNode(tree, node.id, start) : [];

  return (
    <Modal
      open={!!start}
      title={root ? `Why ${moveLabel(root.fenBefore)} ${root.san} ${CLASS_META[root.cls].verdict}` : 'Move explanation'}
      onClose={onClose}
      width="max-w-[76rem]"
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
                  const x1 = a.x + NODE_W;
                  const y1 = a.y + NODE_H / 2;
                  const x2 = b.x;
                  const y2 = b.y + NODE_H / 2;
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
                  <button
                    key={n.id}
                    type="button"
                    role="treeitem"
                    aria-selected={n.id === selected}
                    aria-expanded={n.children ? n.children.length > 0 : undefined}
                    className="tree-node"
                    data-mover={n.mover}
                    style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H, '--node-color': `var(--cls-${n.cls})` } as CSSProperties}
                    onClick={() => select(n.id)}
                    title={`${CLASS_META[n.cls].label}. ${n.children ? '' : 'Select to see the replies.'}`}
                  >
                    <ClassBadge cls={n.cls} size={18} title="" />
                    <span className="tree-node-san">
                      {moveLabel(n.fenBefore)} {n.san}
                    </span>
                    <span className="tree-node-eval tabular">{formatScore(n.scoreWhite)}</span>
                    {n.loading && <span className="tree-node-busy" aria-label="Looking further" />}
                    {!n.children && !n.loading && <span className="tree-node-more" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
          <div className="tree-tools">
            <button type="button" className="icon-btn h-8 w-8" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.2, view.width / 2, view.height / 2)}>
              −
            </button>
            <button type="button" className="icon-btn h-8 w-8" aria-label="Zoom in" onClick={() => zoomAt(1.2, view.width / 2, view.height / 2)}>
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
      </div>
    </Modal>
  );
}
