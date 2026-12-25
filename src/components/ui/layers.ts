/**
 * The layers open over the page, dialogs and menus, in the order they opened,
 * and the one listener that decides which of them a key belongs to.
 *
 * Escape means "close the thing on top", once. Every dialog and every menu
 * used to listen for it on the document for itself, so all of them heard the
 * same press: Escape on the "…" menu inside a record's pop-up closed the menu
 * and the pop-up behind it, and Escape on a dropdown inside the Filters pop-up
 * closed the dialog the dropdown was in. Now there is one listener and one
 * stack, and only the top of the stack is told.
 *
 * A press that something has already used is not an Escape for a layer. A
 * suggestion list or a dropdown closes itself in its own key handler and
 * calls `preventDefault()` to say so. React's handlers run on the way up,
 * before this listener on the document, so the dialog the list sits in sees a
 * key that has been dealt with and stays open.
 *
 * A dialog is also a modal layer. While it is the top-most one, Tab and
 * Shift+Tab go round inside it, whether or not a menu is open over it, and the
 * rest of the page is inert.
 */

export interface Layer {
  /** Escape reached this layer: it is on top, and nothing inside it used the key. */
  onEscape: () => void;
  /**
   * The element a dialog lives in, for a modal layer. While it is the top-most
   * one, Tab stays inside it and everything outside it is inert.
   */
  modal?: HTMLElement | null;
}

const stack: Layer[] = [];

/**
 * Open a layer on top of the others. Returns the call that closes it, which
 * is safe to make more than once.
 */
export function openLayer(layer: Layer): () => void {
  stack.push(layer);
  if (stack.length === 1) document.addEventListener('keydown', onKeyDown);
  isolate();

  return () => {
    const at = stack.indexOf(layer);
    if (at === -1) return;
    stack.splice(at, 1);
    if (!stack.length) document.removeEventListener('keydown', onKeyDown);
    isolate();
  };
}

/**
 * Whether the key was pressed in a select whose list is open.
 *
 * Such a list owns its keys, as a dropdown of ours does. Where the browser
 * draws a select's list in the page (`appearance: base-select`, main.css),
 * Escape reaches this listener before the list closes, and taking it here
 * closed the dialog around the list, form and all, while claiming the key
 * stopped the list itself from closing. Focus is on one of the options while
 * the list is open, so it is the enclosing select that is asked. A browser
 * that does not know `:open` throws, and there the list is the system's own,
 * which keeps its keys to itself.
 */
function inOpenSelect(target: EventTarget | null): boolean {
  const select = target instanceof Element ? target.closest('select') : null;
  if (!select) return false;
  try {
    return select.matches(':open');
  } catch {
    return false;
  }
}

function onKeyDown(e: KeyboardEvent) {
  // Used by something closer to the focus, or half of an IME composition.
  if (e.defaultPrevented || e.isComposing) return;
  if (inOpenSelect(e.target)) return;
  const top = stack[stack.length - 1];
  if (!top) return;

  if (e.key === 'Escape') {
    // Used here, so nothing further along acts on the same press.
    e.preventDefault();
    top.onEscape();
  } else if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    /*
      The top-most dialog's, not the top layer's. A menu open inside a dialog
      is a layer over it that is not modal, and asking the top alone let Tab
      from the dialog's last control walk out of it while the menu was open.
    */
    const modal = topModal();
    if (modal) keepTabInside(e, modal);
  }
}

/** The element of the top-most modal layer. Menus open over it do not count. */
function topModal(): HTMLElement | undefined {
  for (let i = stack.length - 1; i >= 0; i--) {
    const modal = stack[i].modal;
    if (modal) return modal;
  }
  return undefined;
}

/* -------------------------------------------------------------------------- */
/* Focus                                                                       */
/* -------------------------------------------------------------------------- */

const FOCUSABLE =
  'a[href], area[href], button, input, select, textarea, iframe, summary, [contenteditable], [tabindex]';

/** What Tab could land on inside `root`, in document order, before asking what is drawn. */
function candidates(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(':disabled') &&
      !(el instanceof HTMLInputElement && el.type === 'hidden') &&
      !el.closest('[inert], [hidden]')
  );
}

/*
  Whether it is on screen, which is what the browser's own Tab order goes by.

  Asked last and one element at a time, because it costs a style lookup and a
  record's pop-up holds a few hundred links. jsdom lays nothing out, so every
  rectangle it reports is empty; a browser always gives the page itself one,
  which is how the two are told apart.
*/
function isShown(el: HTMLElement): boolean {
  if (document.documentElement.getClientRects().length === 0) return true;
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}

/** Focus the first of these that is on screen and will take it. */
function focusFirstOf(list: HTMLElement[]): boolean {
  for (const el of list) {
    if (!isShown(el)) continue;
    el.focus();
    if (document.activeElement === el) return true;
  }
  return false;
}

/** Move focus to the first control inside `root`. False when there is none to take it. */
export function focusInside(root: HTMLElement): boolean {
  return focusFirstOf(candidates(root));
}

/*
  Round, rather than out.

  The dialog is the last thing in the document, so Tab from its last control
  went on to the browser's own toolbar, and Shift+Tab from its first went back
  into the page it covers. The browser still moves focus BETWEEN the controls,
  because it knows the order better than a list does; this only steps in at
  the two ends.
*/
function keepTabInside(e: KeyboardEvent, root: HTMLElement) {
  const stops = candidates(root);
  const back = e.shiftKey;
  let edge: HTMLElement | undefined;
  for (let i = 0; i < stops.length && !edge; i++) {
    const el = stops[back ? i : stops.length - 1 - i];
    if (isShown(el)) edge = el;
  }

  const from = document.activeElement;
  const toward = back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const staysInside =
    from instanceof HTMLElement &&
    root.contains(from) &&
    edge !== undefined &&
    edge !== from &&
    (from.compareDocumentPosition(edge) & toward) !== 0;
  if (staysInside) return;

  e.preventDefault();
  focusFirstOf(back ? [...stops].reverse() : stops);
}

/* -------------------------------------------------------------------------- */
/* Inert                                                                       */
/* -------------------------------------------------------------------------- */

/*
  What keeps talking while a dialog is open.

  The toasts live inside the app's root, so making the root inert silenced
  them: a screen reader stopped announcing "Note saved" and every error raised
  by a dialog's own Save, which is exactly when somebody is listening for it.
  So the walk goes round anything that announces, and makes the rest inert.

  Not a log. The one log is the assistant's transcript, which is full of links
  and chips, and gone round with the rest, they stayed focusable and on the
  accessibility tree behind every dialog. It goes inert with the page it is
  part of; an answer that lands meanwhile is there to read once the dialog
  closes. What is left holds words, not controls.
*/
const ANNOUNCES = '[aria-live], [role="status"], [role="alert"]';

/** What this module made inert, so exactly that is given back. */
let muted: Element[] = [];

function isolate() {
  for (const el of muted) el.removeAttribute('inert');
  muted = [];

  const top = topModal();
  if (top?.isConnected) mute(document.body, top);
}

function mute(parent: Element, keep: Element) {
  for (const child of Array.from(parent.children)) {
    // Inert already means somebody else decided, and gets it back from them.
    if (child === keep || child.hasAttribute('inert') || child.matches(ANNOUNCES)) continue;
    if (child.contains(keep) || child.querySelector(ANNOUNCES)) {
      mute(child, keep);
      continue;
    }
    child.setAttribute('inert', '');
    muted.push(child);
  }
}
