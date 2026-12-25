import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

/**
 * Transient feedback. The only piece of genuinely global client state in the
 * app besides auth — everything else is either server cache (TanStack Query)
 * or URL state.
 */

type ToastTone = 'success' | 'error' | 'info';

interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastApi {
  success(message: string): void;
  error(message: string): void;
  info(message: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((message: string, tone: ToastTone) => {
    const id = nextId++;
    setToasts((t) => {
      /*
        The same message twice is one event, not two.

        A failing mutation that retries, or a user clicking a broken button
        again, produced a column of twelve identical toasts that covered the
        screen and buried the record underneath — which made a bad situation
        actively harder to read. Repeats refresh the existing toast instead of
        stacking, and the cap is a backstop for anything that still slips past.
      */
      const withoutDuplicate = t.filter((x) => x.message !== message);
      return [...withoutDuplicate, { id, message, tone }].slice(-4);
    });
    // Errors stay longer: they are usually something the user must read and
    // act on, not just an acknowledgement.
    window.setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, tone === 'error' ? 8000 : 4000);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push(m, 'success'),
      error: (m) => push(m, 'error'),
      info: (m) => push(m, 'info'),
    }),
    [push]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex
          -translate-x-1/2 flex-col items-center gap-2"
        role="status"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-in pointer-events-auto rounded-lg px-4 py-2 text-sm font-medium
              shadow-lg ring-1 ${
                t.tone === 'success'
                  ? 'bg-block text-block-ink ring-[var(--rule)]'
                  : t.tone === 'error'
                    ? 'bg-block text-block-ink ring-[var(--rule)]'
                    : 'bg-block text-block-ink ring-[var(--rule)]'
              }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
