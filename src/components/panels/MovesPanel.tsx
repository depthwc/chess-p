import { useRef } from 'react';
import type { ReactNode } from 'react';
import type { Color } from '@/chess/types';
import { Segmented } from '@/components/ui/Segmented';

export type PanelMode = 'moves' | 'edit';

const TABS: { mode: PanelMode; label: string }[] = [
  { mode: 'moves', label: 'Moves' },
  { mode: 'edit', label: 'Edit' },
];

/**
 * The top of the right panel: two fixed tabs, the move list and the board
 * editor. Who is to move can be changed in either: while editing it is part of
 * the setup; otherwise it starts a fresh position with the other side to move.
 */
export function MovesPanel({
  mode,
  onMode,
  turn,
  onTurn,
  turnDisabled,
  onClear,
  children,
}: {
  mode: PanelMode;
  onMode: (m: PanelMode) => void;
  turn: Color;
  onTurn: (c: Color) => void;
  turnDisabled?: boolean;
  onClear: () => void;
  children: ReactNode;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <section className="tab-section">
      <div className="tabs" role="tablist" aria-label="Moves or edit the board">
        {TABS.map((t, i) => (
          <button
            key={t.mode}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            id={`tab-${t.mode}`}
            type="button"
            role="tab"
            className="tab"
            aria-selected={mode === t.mode}
            aria-controls="tab-panel"
            tabIndex={mode === t.mode ? 0 : -1}
            onClick={() => onMode(t.mode)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              const next = TABS[(i + 1) % TABS.length];
              tabs.current[TABS.indexOf(next)]?.focus();
              onMode(next.mode);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="tab-panel" id="tab-panel" role="tabpanel" aria-labelledby={`tab-${mode}`}>
        <div className="turn-row">
          <span className="label">To move</span>
          <span className={turnDisabled ? 'pointer-events-none opacity-40' : undefined} aria-disabled={turnDisabled || undefined}>
            <Segmented
              label="Side to move"
              value={turn}
              options={[
                { value: 'w', label: 'White' },
                { value: 'b', label: 'Black' },
              ]}
              onChange={onTurn}
            />
          </span>
          {mode === 'edit' && (
            <button type="button" className="btn-secondary ml-auto" onClick={onClear}>
              Clear board
            </button>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}
