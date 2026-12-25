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

export interface Settings {
  boardTheme: BoardThemeId;
  showCoordinates: boolean;
  showBestArrow: boolean;
  showEvalBar: boolean;
  sounds: boolean;
  autoQueen: boolean;
  analysisDepth: number;
  /** null: the backend's default (half the logical processors, at most 8). */
  analysisThreads: number | null;
  analysisHashMb: number;
  /** Depth of the search that rates every legal move. */
  rateDepth: number;
  reviewDepth: number;
}

export const DEFAULT_SETTINGS: Settings = {
  boardTheme: 'graphite',
  showCoordinates: true,
  showBestArrow: true,
  showEvalBar: true,
  sounds: true,
  autoQueen: false,
  analysisDepth: 24,
  analysisThreads: null,
  analysisHashMb: 256,
  rateDepth: 14,
  reviewDepth: 16,
};

const STORAGE_KEY = 'chess-p.settings';

function read(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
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
