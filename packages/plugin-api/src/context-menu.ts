// A plugin's menu for what was right-clicked (#1575). The desktop app decides what every right-click
// shows, in one place (apps/desktop/src/ui/context-menu.ts), and the system's own menu (Reload, Look
// Up, Speech) never shows in its windows. A control that has actions of its own offers them as rows,
// and the app draws them where the pointer is, in the one look its menus have. A plugin draws no
// menu at the pointer itself; where the app is not there to draw one (a page that embeds the editor)
// nothing is offered, and the browser's own menu stays.

/** The event, sent up the page from the element that was right-clicked, that offers a menu. */
export const CONTEXT_MENU_EVENT = 'rl-context-menu';

/** One row of an offered menu. */
export interface ContextMenuItem {
  label: string;
  run: () => void;
  /** Grayed, and a click does nothing. */
  disabled?: boolean;
  /** Why the row is disabled, as its hint. */
  why?: string;
  /** In bold, as a spelling guess is: what the menu is mostly for. */
  strong?: boolean;
}

/** A row, or a line between groups of rows. */
export type ContextMenuEntry = ContextMenuItem | 'divider';

/** What the event carries: where the pointer is (the window's coordinates) and the rows. */
export interface ContextMenuOffer {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
}

/**
 * Offers `entries` as the menu for the right-click `event`, from the element it was on. Returns
 * whether the app took the offer, which it does by drawing the menu: then the right-click is
 * answered (`event.preventDefault()` was called here) and the system's menu doesn't show. Call it
 * from the control's own `contextmenu` listener.
 */
export function offerContextMenu(event: MouseEvent, entries: readonly ContextMenuEntry[]): boolean {
  const { target } = event;
  if (!(target instanceof Element)) return false;
  const offer = new CustomEvent<ContextMenuOffer>(CONTEXT_MENU_EVENT, {
    bubbles: true,
    cancelable: true,
    detail: { x: event.clientX, y: event.clientY, entries: [...entries] },
  });
  // An element that was redrawn while the right-click was handled (a handle, by the selection the
  // right-click made) has left the page, and an event from it reaches nobody: the page's own
  // document is where the app listens.
  const from = target.isConnected ? target : target.ownerDocument;
  // `dispatchEvent` says false when a listener cancelled the event: the app took the offer.
  const taken = !from.dispatchEvent(offer);
  if (taken) event.preventDefault();
  return taken;
}

// An object's menu (#1883). A table and a picture each have one menu, the toolbar's Table or Image
// menu: a right-click on a handle of the object opens the toolbar at the pointer with that menu down,
// for what the handle selected (the row, the column, the whole table, the picture). The handle asks
// for it from the editor's element, and the toolbar of that editor answers; where there is no toolbar
// (an embed without one) nothing answers, and the handle keeps a menu of its own.

/** The event, sent from the editor's element, that asks for an object's menu at the pointer. */
export const OBJECT_MENU_EVENT = 'rl-object-menu';

/** The objects that have a menu of their own. */
export type ObjectMenu = 'table' | 'image';

/** What the event carries: which menu, and where the pointer is (the window's coordinates). */
export interface ObjectMenuRequest {
  menu: ObjectMenu;
  x: number;
  y: number;
}

/**
 * Asks for the `menu` of the object right-clicked by `event`, from `editor` (the editor's element,
 * `view.dom`), with the selection as the handle made it. Returns whether a toolbar opened it: then
 * the right-click is answered (`event.preventDefault()` was called here).
 */
export function openObjectMenu(editor: Element, event: MouseEvent, menu: ObjectMenu): boolean {
  const request = new CustomEvent<ObjectMenuRequest>(OBJECT_MENU_EVENT, {
    cancelable: true,
    detail: { menu, x: event.clientX, y: event.clientY },
  });
  const taken = !editor.dispatchEvent(request);
  if (taken) event.preventDefault();
  return taken;
}
