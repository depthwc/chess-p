import { useMemo, useState } from 'react';
import type { OpeningEntry, OpeningInfo } from '@/backend/api';
import { Card } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';

/**
 * The opening the game is in, by name and ECO code, and every book move from
 * the position, each named by the line it leads into.
 */
export function OpeningCard({
  info,
  lastKnown,
  onBrowse,
}: {
  info: OpeningInfo | null;
  /** The latest named opening the game passed through, when this position has no name of its own. */
  lastKnown: string | null;
  onBrowse: () => void;
}) {
  const name = info?.name ?? lastKnown;
  return (
    <Card
      title="Opening"
      action={
        <button type="button" className="btn-ghost -my-1 px-2.5 py-1 text-xs" onClick={onBrowse}>
          Browse openings
        </button>
      }
    >
      {name ? (
        <p className="flex items-baseline gap-2.5">
          {info?.eco && <span className="eco-chip tabular">{info.eco}</span>}
          <span className="text-[0.9375rem] font-semibold">{name}</span>
        </p>
      ) : (
        <p className="meta">{info ? 'No opening yet.' : 'Looking up the opening book…'}</p>
      )}
      {info && !info.inBook && <p className="meta mt-1.5">Out of book.</p>}
    </Card>
  );
}

/** Search the opening book by name, ECO code or moves, and load a line onto the board. */
export function OpeningsDialog({
  open,
  list,
  onClose,
  onLoad,
}: {
  open: boolean;
  list: OpeningEntry[] | null;
  onClose: () => void;
  onLoad: (entry: OpeningEntry) => void;
}) {
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    if (!list) return [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    const words = q.split(/\s+/);
    return list.filter((o) => {
      const hay = `${o.eco} ${o.name} ${o.moves}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [list, query]);
  const limit = 200;

  return (
    <Modal open={open} title="Openings" onClose={onClose} width="max-w-3xl">
      <input
        className="input"
        autoFocus
        placeholder="Search by name, ECO code or moves: Najdorf, C42, e4 c6…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search openings"
      />
      <p className="meta mt-2">
        {list ? `${matches.length.toLocaleString()} of ${list.length.toLocaleString()} openings` : 'Loading the opening book…'}
        {matches.length > limit ? `, showing the first ${limit}` : ''}
      </p>
      <ul className="opening-list mt-3">
        {matches.slice(0, limit).map((o) => (
          <li key={`${o.eco}|${o.name}|${o.moves}`}>
            <button
              type="button"
              className="related-row opening-row"
              onClick={() => {
                onLoad(o);
                onClose();
              }}
            >
              <span className="eco-chip tabular">{o.eco}</span>
              <span className="min-w-0">
                <span className="block truncate text-[0.875rem] font-medium">{o.name}</span>
                <span className="meta block truncate">{numbered(o.moves)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {list && matches.length === 0 && <p className="meta mt-3">No opening matches “{query}”.</p>}
    </Modal>
  );
}

function numbered(moves: string): string {
  return moves
    .split(' ')
    .map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m))
    .join(' ');
}
