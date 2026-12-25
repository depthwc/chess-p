import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';

/**
 * Light and dark, switched with a wipe.
 *
 * At this contrast a cross-fade between pure black and pure white looks like a
 * fault — every element dips through grey independently. So the switch uses a
 * view transition and clips the incoming theme to a circle expanding from the
 * toggle itself: the new theme arrives as a wipe, from the thing you pressed.
 *
 * Browsers without view transitions get an instant switch, which is correct
 * rather than degraded. So does anyone who asked for reduced motion.
 */

type Theme = 'light' | 'dark';

const STORAGE_KEY = 'chess-p.theme';

interface ThemeApi {
  theme: Theme;
  /** `origin` is the element that triggered it — the wipe starts there. */
  toggle: (origin?: HTMLElement | null) => void;
}

const ThemeContext = createContext<ThemeApi | null>(null);

function read(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* private mode, blocked storage — fall through to the OS preference */
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* the theme simply will not persist; the app still works */
  }
}

// While it is on, colours change at once and nothing transitions: see the rule beside the wipe's in main.css.
const SWITCHING = 'data-theme-switch';
let holds = 0;
const hold = () => {
  holds += 1;
  document.documentElement.setAttribute(SWITCHING, '');
};
// Counted, so a second press does not lift the first one's hold early.
const release = () => {
  holds = Math.max(0, holds - 1);
  if (!holds) document.documentElement.removeAttribute(SWITCHING);
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(read);

  useEffect(() => {
    apply(theme);
  }, [theme]);

  const toggle = useCallback(
    (origin?: HTMLElement | null) => {
      const next: Theme = theme === 'dark' ? 'light' : 'dark';

      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const supported = 'startViewTransition' in document;

      if (!supported || reduced) {
        hold();
        apply(next);
        setTheme(next);
        // Lifted once a frame has drawn the new colours, so none of them transitions.
        requestAnimationFrame(() => requestAnimationFrame(release));
        return;
      }

      // Start the wipe from the middle of whatever was pressed.
      const box = origin?.getBoundingClientRect();
      const x = box ? box.left + box.width / 2 : window.innerWidth - 40;
      const y = box ? box.top + box.height / 2 : 40;

      // Radius reaches the furthest corner, so the circle covers the viewport.
      const radius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      const transition = (
        document as Document & {
          startViewTransition: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
        }
      ).startViewTransition(() => {
        // In place before the browser captures the new state, so the wipe reveals it and the page restyles once.
        hold();
        apply(next);
        flushSync(() => setTheme(next));
      });

      transition.ready
        .then(() => {
          document.documentElement.animate(
            { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            {
              duration: 520,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            }
          );
        })
        // A second press skips the first wipe; the theme is still applied.
        .catch(() => {});
      // Lifted as the wipe ends, when the browser restyles the whole page anyway, so it costs nothing extra.
      transition.finished.finally(release).catch(() => {});
    },
    [theme]
  );

  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeApi {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}
