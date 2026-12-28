import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type BoardThemeId = 'graphite' | 'newsprint' | 'slate' | 'walnut' | 'moss';

export interface BoardTheme {
  id: BoardThemeId;
  name: string;
  light: string;
  dark: string;
}

/**
 * Boards are objects, not interface: they keep their colours in both themes,
 * so the pieces read the same whichever way the app is set. Graphite is the
 * default because the app is black and white; the others are for taste.
 */
export const BOARD_THEMES: BoardTheme[] = [
  { id: 'graphite', name: 'Graphite', light: '#e6e6e6', dark: '#a3a3a3' },
  { id: 'newsprint', name: 'Newsprint', light: '#ffffff', dark: '#c9c9c9' },
  { id: 'slate', name: 'Slate', light: '#dfe4e7', dark: '#8a9fab' },
  { id: 'walnut', name: 'Walnut', light: '#eedbbd', dark: '#b38a63' },
  { id: 'moss', name: 'Moss', light: '#e5e9d3', dark: '#7f9c68' },
];

/**
 * Chess.com's Game Review strength levels, as depths. Fast is the default there and here.
 * Both the moves-by-type list and the game review use the chosen depth, so their grades agree.
 */
export type Strength = 'fast' | 'normal' | 'deep' | 'maximum';

export const STRENGTHS: { id: Strength; name: string; depth: number }[] = [
  { id: 'fast', name: 'Fast', depth: 18 },
  { id: 'normal', name: 'Normal', depth: 22 },
  { id: 'deep', name: 'Deep', depth: 24 },
  { id: 'maximum', name: 'Maximum', depth: 26 },
];

export function strengthDepth(id: Strength): number {
  return STRENGTHS.find((s) => s.id === id)?.depth ?? 18;
}

export interface Settings {
  boardTheme: BoardThemeId;
  showCoordinates: boolean;
  showBestArrow: boolean;
  showEvalBar: boolean;
  sounds: boolean;
  autoQueen: boolean;
  /** null: the backend's default (half the logical processors, at most 8). */
  analysisThreads: number | null;
  analysisHashMb: number;
  /** Depth of move grading, by Chess.com's Game Review levels. */
  strength: Strength;
  /** How the move-explanation tree shows each move: its name, or the board after it. */
  treeView: 'moves' | 'boards';
}

export const DEFAULT_SETTINGS: Settings = {
  boardTheme: 'graphite',
  showCoordinates: true,
  showBestArrow: true,
  showEvalBar: true,
  sounds: true,
  autoQueen: false,
  analysisThreads: null,
  analysisHashMb: 256,
  strength: 'fast',
  treeView: 'moves',
};

const STORAGE_KEY = 'chess-p.settings';

function read(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<Settings>;
      const known = Object.fromEntries(Object.entries(stored).filter(([k]) => k in DEFAULT_SETTINGS));
      return { ...DEFAULT_SETTINGS, ...known };
    }
  } catch {
    /* unreadable or blocked storage: start from the defaults */
  }
  return DEFAULT_SETTINGS;
}

interface SettingsApi {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  reset: () => void;
}

const SettingsContext = createContext<SettingsApi | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(read);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* settings simply will not persist */
    }
  }, [settings]);

  const update = useCallback((patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })), []);
  const reset = useCallback(() => setSettings(DEFAULT_SETTINGS), []);
  const api = useMemo(() => ({ settings, update, reset }), [settings, update, reset]);

  return <SettingsContext.Provider value={api}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsApi {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used inside <SettingsProvider>');
  return ctx;
}

export function boardTheme(id: BoardThemeId): BoardTheme {
  return BOARD_THEMES.find((t) => t.id === id) ?? BOARD_THEMES[0];
}
