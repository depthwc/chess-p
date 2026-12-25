import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

import { focusInside, openLayer } from './layers';

/**
 * Dialog shell. Escape closes, backdrop click closes, body scroll is locked.
 *
 * RENDERED INTO document.body, always.
 *
 * `position: fixed` is only relative to the viewport while no ancestor
 * establishes a containing block, and several things do — a transform, a
 * filter, and `container-type`, which this app uses for its responsive record
 * layouts. A dialog opened from inside a `@container` therefore positioned
 * itself against that panel and was clipped by its scrollbox: the delete
 * confirmation lost its buttons, so the one thing the dialog exists to ask
 * could not be answered.
 *
 * A portal makes that unreachable rather than fixed: no ancestor of the call
 * site can affect it, whatever gets wrapped around it later.
 *
 * IT HOLDS FOCUS, as `aria-modal` promises.
 *
 * It said the page behind was out of reach and left focus there: opened from
 * the keyboard, the Filters dialog sat 124 Tab presses away behind its own
 * scrim, Tab walked out of the notes dialog into the rail, and closing any of
 * them dropped focus on the page body. Now focus moves in when it opens, goes
 * round inside while it is open, and goes back to whatever opened it. The
 * page behind is inert, and Escape reaches only the top dialog, through the
 * layer stack in ./layers.
 */
type ModalProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
};

export function Modal(props: ModalProps) {
  // Mounted only while open, so it can note where focus was before anything
  // inside it has had the chance to take it.
  if (!props.open) return null;
  return <OpenModal {...props} />;
}

function OpenModal({ title, onClose, children, footer, width = 'max-w-2xl' }: ModalProps) {
  /*
    Where focus was, read while rendering the open.

    Not in an effect: by the time the first one runs, a field inside with
    `autoFocus` (the notes box) has already taken focus, and the dialog would
    remember itself as the thing to go back to.
  */
  const [opener] = useState(() => document.activeElement);
  const host = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  // Most callers pass a new function on every render. Read through a ref, so
  // that is not a reason to close and reopen the layer each time.
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const root = host.current!;
    // In, unless something inside has already asked for it.
    if (!root.contains(document.activeElement) && !focusInside(dialog.current!)) {
      dialog.current!.focus();
    }
    const release = openLayer({ onEscape: () => close.current(), modal: root });
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      release();
      document.body.style.overflow = previous;
    };
  }, []);

  // Back where it came from, once the dialog has gone and the page behind is
  // live again. Unless that control went with it.
  useEffect(
    () => () => {
      if ((opener instanceof HTMLElement || opener instanceof SVGElement) && opener.isConnected) {
        opener.focus();
      }
    },
    [opener]
  );

  return createPortal(
    <div
      ref={host}
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto p-4 sm:p-8"
    >
      {/*
        A scrim, not a tint. This was the accent green at 20%, which washes the
        page rather than pushing it back — and in dark mode a 20% green over
        near-black is very nearly nothing.
      */}
      <div
        className="scrim-in fixed inset-0 bg-overlay"
        onClick={onClose}
        aria-hidden="true"
      />
      {/*
        A visible edge, whatever the theme.

        In dark mode this used to fail completely: `bg-paper` with a black
        `shadow-2xl`, and a black shadow on a near-black ground darkens
        nothing, so the window had no edges at all. The fix then was a lifted
        slate fill, which found the edges but tinted the whole window. Now the
        window keeps the page's dark ground and `--shadow-modal` draws a white
        rule round it; on paper the pair is the ordinary white dialog.

        Focusable itself, for a dialog with no control to take focus, and with
        no ring when it does: the window is its own outline.
      */}
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`dialog-in relative z-10 w-full ${width} rounded-surface bg-modal shadow-modal focus:outline-none`}
      >
        {/*
          Plain divs for the title bar and the button row. As <header> and
          <footer> on the page body they were the page's banner and
          contentinfo landmarks, so every open dialog added a second of each.
        */}
        <div className="flex items-center justify-between border-b border-rule-faint px-5 py-3">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          <button type="button" className="btn-ghost -mr-2 px-2" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex justify-end gap-2 border-t border-rule-faint px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
  busy = false,
  confirmDisabled = false,
  pendingLabel,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /**
   * Hold the confirm button while the dialog is still working out what it is
   * asking about. Distinct from `busy`, which means the action itself is
   * running: Cancel stays live here, because waiting to be told the
   * consequences is the moment someone is most likely to change their mind.
   */
  confirmDisabled?: boolean;
  /** What the confirm button says while `confirmDisabled` holds it. */
  pendingLabel?: string;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      width="max-w-md"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={destructive ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy || confirmDisabled}
          >
            {busy ? 'Working…' : confirmDisabled ? (pendingLabel ?? confirmLabel) : confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-sm text-ink">{message}</div>
    </Modal>
  );
}
