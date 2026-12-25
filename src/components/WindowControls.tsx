import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'react';
import { inDesktopApp } from '@/backend/api';

/**
 * Minimise, maximise and close, drawn by the app: the window has no native
 * title bar, so these take the place of the system's three buttons, in the
 * kit's round icon-button style. Closing is the one red action.
 */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!inDesktopApp) return;
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    let alive = true;
    const sync = () => void win.isMaximized().then((m) => alive && setMaximized(m));
    sync();
    void win.onResized(sync).then((u) => {
      if (alive) unlisten = u;
      else u();
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  if (!inDesktopApp) return null;
  const win = getCurrentWindow();

  return (
    <div className="win-controls" role="group" aria-label="Window">
      <button type="button" className="icon-btn win-btn" aria-label="Minimise" title="Minimise" onClick={() => void win.minimize()}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M5.5 12h13" />
        </svg>
      </button>
      <button
        type="button"
        className="icon-btn win-btn"
        aria-label={maximized ? 'Restore' : 'Maximise'}
        title={maximized ? 'Restore' : 'Maximise'}
        onClick={() => void win.toggleMaximize()}
      >
        {maximized ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
            <rect x="5" y="8.5" width="10.5" height="10.5" rx="1.5" />
            <path d="M8.5 8.5V6.5A1.5 1.5 0 0 1 10 5h7.5A1.5 1.5 0 0 1 19 6.5V14a1.5 1.5 0 0 1-1.5 1.5h-2" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
            <rect x="5.5" y="5.5" width="13" height="13" rx="1.5" />
          </svg>
        )}
      </button>
      <button type="button" className="icon-btn win-btn win-btn-close" aria-label="Close" title="Close" onClick={() => void win.close()}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
        </svg>
      </button>
    </div>
  );
}
