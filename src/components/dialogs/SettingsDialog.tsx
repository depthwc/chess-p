import type { EngineInfo } from '@/backend/api';
import { pieceUrl } from '@/chess/pieces';
import { Modal } from '@/components/ui/Modal';
import { Card, Field } from '@/components/ui/primitives';
import { BOARD_THEMES, STRENGTHS } from '@/state/settings';
import type { Settings, Strength } from '@/state/settings';
import { cn } from '@/lib/utils';

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: string }) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = '',
  hint,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  hint?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between">
        <span className="label">{label}</span>
        <span className="text-[0.8125rem] font-semibold tabular">
          {value}
          {suffix}
        </span>
      </span>
      <input type="range" className="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span className="meta">{hint}</span>}
    </label>
  );
}

const SHORTCUTS: [string, string][] = [
  ['← →', 'Previous and next move'],
  ['Home, End', 'Start and end of the game'],
  ['F', 'Flip the board'],
  ['Ctrl+Z', 'Take back the last move'],
  ['Right-drag', 'Draw an arrow; right-click a square to circle it'],
];

export function SettingsDialog({
  open,
  onClose,
  settings,
  update,
  reset,
  info,
  infoError,
}: {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  reset: () => void;
  info: EngineInfo | null;
  infoError: string | null;
}) {
  const maxThreads = Math.max(1, info?.logicalCpus ?? 8);
  return (
    <Modal open={open} title="Settings" onClose={onClose} width="max-w-5xl">
    <div className="settings-page">
      <Card title="Board">
        <span className="label mb-2">Colours</span>
        <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Board colours">
          {BOARD_THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={settings.boardTheme === t.id}
              className={cn('theme-swatch', settings.boardTheme === t.id && 'theme-swatch-on')}
              onClick={() => update({ boardTheme: t.id })}
            >
              <span className="theme-swatch-board" style={{ ['--l' as string]: t.light, ['--d' as string]: t.dark }}>
                <span style={{ backgroundImage: `url("${pieceUrl('b', 'n')}")` }} />
                <span />
                <span />
                <span style={{ backgroundImage: `url("${pieceUrl('w', 'n')}")` }} />
              </span>
              <span className="text-[0.8125rem]">{t.name}</span>
            </button>
          ))}
        </div>
        <div className="mt-5 grid gap-2">
          <Check checked={settings.showCoordinates} onChange={(v) => update({ showCoordinates: v })}>
            Show coordinates
          </Check>
          <Check checked={settings.showBestArrow} onChange={(v) => update({ showBestArrow: v })}>
            Show the best move as an arrow
          </Check>
          <Check checked={settings.showEvalBar} onChange={(v) => update({ showEvalBar: v })}>
            Show the evaluation bar
          </Check>
          <Check checked={settings.sounds} onChange={(v) => update({ sounds: v })}>
            Play move sounds
          </Check>
          <Check checked={settings.autoQueen} onChange={(v) => update({ autoQueen: v })}>
            Always promote to a queen
          </Check>
        </div>
      </Card>

      <Card title="Analysis">
        <div className="grid gap-5">
          <Slider
            label="Search depth"
            value={settings.analysisDepth}
            min={12}
            max={40}
            hint="For the evaluation bar and best-move arrow."
            onChange={(v) => update({ analysisDepth: v })}
          />
          <Slider
            label="Threads"
            value={settings.analysisThreads ?? info?.analysisThreads ?? 4}
            min={1}
            max={maxThreads}
            hint={`Processor threads for the live analysis. This computer has ${maxThreads}.`}
            onChange={(v) => update({ analysisThreads: v })}
          />
          <label className="block">
            <span className="label mb-1.5">Hash table</span>
            <select className="input" value={settings.analysisHashMb} onChange={(e) => update({ analysisHashMb: Number(e.target.value) })}>
              {[64, 128, 256, 512, 1024, 2048].map((mb) => (
                <option key={mb} value={mb}>
                  {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label mb-1.5">Analysis strength</span>
            <select className="input" value={settings.strength} onChange={(e) => update({ strength: e.target.value as Strength })}>
              {STRENGTHS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}, depth {s.depth}
                </option>
              ))}
            </select>
            <span className="meta">Chess.com’s Game Review levels, for moves by type and the review.</span>
          </label>
        </div>
      </Card>

      <Card title="Engine">
        {infoError ? (
          <p className="error-text">{infoError}</p>
        ) : (
          <dl className="grid gap-4">
            <Field label="Engine">{info?.name}</Field>
            <Field label="Location">{info && <span className="break-all">{info.path}</span>}</Field>
            <Field label="Live analysis">{info && `${info.analysisThreads} threads, ${info.analysisHashMb} MB hash`}</Field>
          </dl>
        )}
        <p className="meta mt-4">
          Stockfish is free software under the GNU GPL v3, by the Stockfish developers. Its licence is installed with the app as STOCKFISH-COPYING.txt.
        </p>
      </Card>

      <Card title="Keyboard">
        <dl className="grid gap-2.5">
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys} className="flex gap-4 text-[0.8125rem]">
              <dt className="w-28 shrink-0 font-semibold">{keys}</dt>
              <dd className="text-muted-strong">{what}</dd>
            </div>
          ))}
        </dl>
        <button type="button" className="btn-ghost mt-5 -ml-3" onClick={reset}>
          Restore default settings
        </button>
      </Card>
    </div>
    </Modal>
  );
}
