// The toolbar (issues #313 and #504; design §5.1). It is shown only when summoned, in three ways:
// the title bar's wrench, which docks it at the bottom center (and a preference keeps it there), a
// right-click, at the pointer, in place of WebKit's own menu, and from the keyboard (Show Toolbar,
// ⇧⌘P, below the caret). What puts it away is `model.ts`'s. Its items are commands
// of the registry, by id, so that it, the Format menu and the shortcuts never disagree about names,
// keys or whether an item is there. Items show no labels: hovering names one and its keys, after the
// title bar's delay. Esc closes it, and it is reachable from the keyboard (Show Toolbar,
// or the context menu key), where the arrow keys move among its items.

import { EditorSelection, StateEffect } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import {
  askingAhead,
  cellPosAt,
  columnsPosAt,
  commandsSettled,
  type Editor,
  type EditorCommand,
  onSelectedCells,
  pictureAt,
} from '@redlines/editor';
import type { Plugin } from '@redlines/plugin-api';
import { OBJECT_MENU_EVENT, type ObjectMenuRequest } from '@redlines/plugin-api/context-menu';
import {
  type Dismissal,
  dismiss,
  fades,
  keyAction,
  setAtBottom as modelSetAtBottom,
  type Summoned,
  wrench,
} from './model.ts';
import { editCommands, type ToolbarClipboard, pageClipboard } from './edit.ts';
import { shownBar } from './items.ts';
import { type DrawnPanel, drawPanel, type PanelHandlers, type SpellingRows } from './panel.ts';
import { type AppCommand, entriesOf, type Entry } from './palette.ts';
import { drawSearch, type Search } from './search.ts';
import { installStyle } from './styles.ts';

export { pageClipboard } from './edit.ts';
export { entriesOf, paletteName, type AppCommand } from './palette.ts';
export { LEADS, MENU_ORDER, MENUS, shownBar } from './items.ts';

export interface ToolbarOptions {
  /**
   * The box the toolbar goes in. Default: the editor's own element. Where it goes
   * makes no difference to where it appears: it is fixed to the window.
   */
  container?: HTMLElement;
  /** How long the pointer rests on an item before its hint shows: the title bar's `TOOLTIP_MS`. */
  tooltipMs?: number;
  /** How the Edit items reach the clipboard. Without it, Cut, Copy and Paste are left out. */
  clipboard?: ToolbarClipboard;
  /**
   * Whether a right-click in the text opens the toolbar. Default: true. Where false, the browser's
   * own menu stays. ⇧ with the right-click always shows that one, which has what the toolbar
   * doesn't (Look Up, Services, Writing Tools).
   */
  contextMenu?: boolean;
  /**
   * The app's own commands and settings, which the palette searches beside the registry's: Track
   * Changes, Appearance, Preferences… A setting has a control that stays live in its line.
   * Default: none.
   */
  appCommands?: () => readonly AppCommand[];
  /**
   * What the palette's last line does: "Ask about “…”", for what was typed. Default: no such line.
   */
  askAbout?: (text: string) => void;
  /**
   * The review card of a place: asked for each time the toolbar opens, at a right-click and at ⇧⌘P
   * alike, with the position the right-click or the caret is at and the element under the pointer
   * (null from the keyboard). With a selection, ⇧⌘P's position is the selection's head, and a
   * right-click's the point clicked (it keeps a selection it is inside): two changes that touch
   * can show either card. A card it returns is stacked in the toolbar's card, above the bar and
   * under the spelling rows, and stays while the toolbar is open; a button of the card that has
   * done its work puts the toolbar away by sending a bubbling `rl-bubble-done` event from the card.
   * Return null where the place has none. Default: none.
   */
  bubbleAt?: (at: { pos: number; target: Element | null }) => HTMLElement | null;
  /**
   * The text of the comment, change or highlight under a right-click (#1576), with the same position
   * and element `bubbleAt` is given: what the right-click selects, in place of the word under the
   * pointer, as the editor's own flags do (a misspelled word, a grammar mistake's whole stretch).
   * Where more than one marks the place, the narrowest is selected. Return null where the place is
   * marked by none. The keyboard never asks: ⇧⌘P leaves the selection as it is. Default: none.
   */
  rangeAt?: (at: { pos: number; target: Element | null }) => { from: number; to: number } | null;
  /** Shows a one-line message that doesn't interrupt, for what can't be done. */
  notice(message: string): void;
  /** Called when the toolbar appears or goes away, however it came to: the wrench follows it. */
  onChange?(shown: boolean): void;
  /**
   * Called when a toolbar at the pointer or the caret appears (true) or goes away or is docked
   * (false): the host holds the hover cards of its own while it is open.
   */
  onFloating?(floating: boolean): void;
}

export interface Toolbar {
  /**
   * ⇧⌘P: opens the toolbar below the caret with the keyboard in its first item, or puts it away
   * when it is open there. Docked, it moves the keyboard between the toolbar and the text. Returns
   * whether it is open.
   */
  show(): boolean;
  /** The wrench: docks the toolbar at the bottom center, or puts it away. Returns whether it shows. */
  toggle(): boolean;
  /** The preference: keeps the toolbar docked at the bottom of the window, or lets it go again. */
  setAtBottom(atBottom: boolean): void;
  /**
   * Puts away a toolbar at the pointer or the caret, as a zoom does (it was placed for the old
   * layout). A docked one stays, where CSS places it.
   */
  hide(): void;
  isOpen(): boolean;
  /** Takes the toolbar and its commands out of the page. */
  destroy(): void;
}

/** Tells the selection's holder that the toolbar opened or closed. */
const holdChanged = StateEffect.define<null>();

/** How soon, and how near, a press of the mouse comes before the menu event it is the pointer's for. */
const PRESS_MS = 1000;
const PRESS_PX = 6;

/** The space around the toolbar, and between it and what it is placed against. */
const MARGIN = 8;
const GAP = 8;
/** The hint's distance from the item it names. */
const HINT_GAP = 6;

/** The room a docked toolbar leaves under the text: its distance from the window's edge, and a gap. */
const DOCK_BOTTOM = 16;
const DOCK_GAP = 8;

const NO_TEXT = 'The clipboard has no text to paste.';

/** The narrowest of the ranges that are there. */
function narrowest(
  ...ranges: ({ from: number; to: number } | null | undefined)[]
): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  for (const range of ranges) {
    if (!range || range.to <= range.from) continue;
    if (!found || range.to - range.from < found.to - found.from) found = range;
  }
  return found;
}

/**
 * Puts the page's own selection back where the editor's is. WebKit moves the page's selection as
 * it sends a right-click at a place it doesn't take to be in the selection (the empty part of a
 * selected cell, the room beside a table or a short line), before the page hears the right-click,
 * and the editor would read that a moment later as the person's own change: the selection that the
 * toolbar opened for would be gone under it. Where the toolbar moves the selection itself, the move
 * must be from the editor's selection too: from WebKit's, it left the cells that had been selected
 * drawn in the page's highlight, over the table, until the text there was drawn again (#1885).
 */
function restorePageSelection(view: EditorView): void {
  const { main } = view.state.selection;
  const selection = view.dom.ownerDocument.getSelection();
  if (!selection || !view.hasFocus) return;
  try {
    const at = (node: Node | null, offset: number) => (node ? view.posAtDOM(node, offset) : -1);
    if (
      at(selection.anchorNode, selection.anchorOffset) === main.anchor &&
      at(selection.focusNode, selection.focusOffset) === main.head
    ) {
      return;
    }
    const anchor = view.domAtPos(main.anchor, main.anchor === main.from ? 1 : -1);
    const head = view.domAtPos(main.head, main.head === main.from ? 1 : -1);
    selection.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
  } catch {
    // A place that isn't drawn: the page's selection stays as it is.
  }
}

/**
 * Puts the selection where a right-click is: kept where the pointer is inside it, else the whole of
 * what marks the place (`marked`: a comment, a change, a highlight, a misspelled word or a grammar
 * mistake's stretch, #1576: the marked piece is what is meant, and no word of it is highlighted
 * besides), else the word under the pointer, as the Mac selects it, and the caret where there is
 * none. The editor's word is the Mac's (an apostrophe inside a word is part of it, `don't`), and the
 * one the spell checker is asked about; CodeMirror's own, which splits at the apostrophe, is for
 * where the editor reads none.
 *
 * Selected cells are a selection by their boxes (`onCells`, #1885): the pointer is inside it over
 * one of them, wherever in its box, and outside it over any other cell and beside the table, though
 * the place there is between the selection's two ends.
 */
function moveSelectionTo(
  editor: Editor,
  pos: number,
  marked: { from: number; to: number } | null = null,
  onCells: boolean | null = null,
): void {
  const { view } = editor;
  const { main } = view.state.selection;
  if (onCells ?? (!main.empty && pos >= main.from && pos <= main.to)) return;
  if (marked) {
    view.dispatch({
      selection: EditorSelection.range(marked.from, marked.to),
      userEvent: 'select.pointer',
    });
    return;
  }
  const word = editor.wordAt(pos) ?? view.state.wordAt(pos);
  view.dispatch({
    selection: word ? EditorSelection.range(word.from, word.to) : EditorSelection.cursor(pos),
    userEvent: 'select.pointer',
  });
}

// The selection held while the toolbar has the focus. Made once, not for each editor: a theme
// mounts its styles in the document for good (#2194).
const HELD_THEME = EditorView.baseTheme({
  '.rl-toolbar-held': { backgroundColor: 'color-mix(in srgb, Highlight 40%, transparent)' },
});

/**
 * Adds the toolbar to an editor: its right-click, and the commands Show
 * Toolbar (⇧⌘P, in the View menu) and, with a clipboard, Cut, Copy and Paste (which have no menu
 * or key here). Register the plugins whose commands it shows first, or later: an item appears when
 * its command is registered. Returns the toolbar, whose `destroy` takes it out again.
 */
export function createToolbar(editor: Editor, options: ToolbarOptions): Toolbar {
  const { view } = editor;
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView ?? window;
  const tooltipMs = options.tooltipMs ?? 400;
  const removeStyle = installStyle(doc);

  // The parts: the toolbar, and the hint, which is the toolbar's own.
  const panel = doc.createElement('div');
  panel.className = 'rl-toolbar';
  panel.setAttribute('role', 'toolbar');
  panel.setAttribute('aria-label', 'Toolbar');
  panel.hidden = true;
  const tip = doc.createElement('div');
  tip.className = 'rl-toolbar-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  const tipName = doc.createElement('span');
  const tipKeys = doc.createElement('span');
  tipKeys.className = 'rl-toolbar-tip-keys';
  tip.append(tipName, tipKeys);
  const container = options.container ?? view.dom;
  container.append(panel, tip);

  let how: Summoned | null = null;
  let atBottom = false;
  let told = false;
  /** Whether a docked toolbar a right-click replaced comes back when that one goes. */
  let redock = false;
  let drawn: DrawnPanel | null = null;
  /** The spelling rows the toolbar holds, and where the word they are for is. */
  let spelling: { rows: SpellingRows; from: number; to: number } | null = null;
  /** The review card the toolbar holds, over the bar. */
  let bubble: HTMLElement | null = null;
  let placeAgain: () => void = () => {};
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  /** The palette, while the person is searching: it takes the bar's place in the card. */
  let searching: Search | null = null;

  const bar = () => shownBar(editor.commands.list(), view.state);

  // The hint.
  const hideHint = () => {
    clearTimeout(hintTimer);
    tip.hidden = true;
  };
  // The hint's middle, moved in so that the whole hint is inside the window: a long hint on an
  // item near an edge was cut there (#2193). One wider than the window is centred on it.
  const inside = (middle: number) => {
    const half = tip.offsetWidth / 2;
    const least = MARGIN + half;
    const most = win.innerWidth - MARGIN - half;
    return least > most ? win.innerWidth / 2 : Math.min(Math.max(middle, least), most);
  };
  const hint = (button: HTMLElement | null) => {
    hideHint();
    if (!button?.dataset['name']) return;
    hintTimer = setTimeout(() => {
      tipName.textContent = button.dataset['name'] ?? '';
      tipKeys.textContent = button.dataset['keys'] ?? '';
      tipKeys.hidden = !button.dataset['keys'];
      tip.hidden = false;
      const rect = button.getBoundingClientRect();
      // A short button of a shared line (H1 to H6) has its hint beside the menu, level with the
      // line: above or below, it would cover the name of a row (Body, Quote) the labels are read
      // against (#2358). On the side with room; the right first.
      const menu = button.classList.contains('rl-toolbar-compact')
        ? button.closest('.rl-toolbar-menu')
        : null;
      if (menu) {
        const box = menu.getBoundingClientRect();
        const right = box.right + HINT_GAP;
        const fits = right + tip.offsetWidth + MARGIN <= win.innerWidth;
        // The hint is centred on its left by its style: its left is its middle.
        const middle = fits
          ? right + tip.offsetWidth / 2
          : box.left - HINT_GAP - tip.offsetWidth / 2;
        tip.style.left = `${inside(middle)}px`;
        tip.style.top = `${rect.top + rect.height / 2 - tip.offsetHeight / 2}px`;
        return;
      }
      const below = rect.bottom + HINT_GAP;
      // Under the item; above it when there is no room under.
      const room = win.innerHeight - below - tip.offsetHeight;
      tip.style.left = `${inside(rect.left + rect.width / 2)}px`;
      // An item of a menu that opened over the bar has its hint above it: below would cover the bar.
      const over = button.closest('.rl-toolbar-menu-up') !== null;
      const under = !over && (room >= MARGIN || tip.offsetHeight === 0);
      tip.style.top = `${under ? below : rect.top - HINT_GAP - tip.offsetHeight}px`;
    }, tooltipMs);
  };

  // Where the toolbar goes: at a point, above a point, or below a box, kept inside the window.
  const clamp = (value: number, size: number, limit: number) =>
    Math.max(MARGIN, Math.min(value, limit - size - MARGIN));
  const placeAt = (x: number, y: number) => {
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    // At the pointer, or above it when the window ends first, as a menu does.
    const top = y + height + MARGIN > win.innerHeight ? y - height : y;
    panel.style.left = `${clamp(x, width, win.innerWidth)}px`;
    panel.style.top = `${clamp(top, height, win.innerHeight)}px`;
  };
  const placeBelow = (rect: { left: number; top: number; bottom: number }) => {
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const fits = rect.bottom + GAP + height + MARGIN <= win.innerHeight;
    // A caret scrolled out of the window is still a place: the toolbar stays in the window.
    const top = fits ? rect.bottom + GAP : rect.top - GAP - height;
    panel.style.left = `${clamp(rect.left, width, win.innerWidth)}px`;
    panel.style.top = `${clamp(top, height, win.innerHeight)}px`;
  };

  /** Draws the bar as the registry has it now, with the spelling rows above it if there are any. */
  const draw = (rows: SpellingRows | null) => {
    drawn = drawPanel(panel, bar(), rows, bubble, handlers, (menu) => {
      hideHint();
      // A menu that opens shows its items as they are now, not as they were asked ahead of time
      // while the person typed (`askingAhead`).
      if (menu !== null) refresh();
    });
  };

  /** Draws the items as the registry has them now; in place when they are the ones drawn. */
  const refresh = () => {
    if (how === null || searching) return;
    if (drawn?.refresh(bar())) return;
    // The items changed (List came or went with the selection): drawn again, with the menu that was
    // open open, and the keyboard on the same item, or at the start when that is gone.
    const active = doc.activeElement;
    const focused = active instanceof HTMLElement && panel.contains(active) ? active : null;
    const menu = drawn?.openId() ?? null;
    draw(spelling?.rows ?? null);
    drawn?.openMenu(menu);
    if (!focused) return;
    const same = focused.dataset['command']
      ? panel.querySelector<HTMLElement>(`[data-command="${focused.dataset['command']}"]`)
      : focused.dataset['menu']
        ? panel.querySelector<HTMLElement>(`[data-menu="${focused.dataset['menu']}"]`)
        : null;
    (same ?? drawn?.entry())?.focus();
  };

  /** Draws the toolbar again with other spelling rows, or none, and the keyboard where it was. */
  const respell = (next: typeof spelling): void => {
    spelling = next;
    // The palette has the card: the suggestions are drawn with the bar when it comes back.
    if (searching) return;
    const hadFocus = panel.contains(doc.activeElement);
    // A hint waiting for a button that is gone goes too.
    hideHint();
    draw(next?.rows ?? null);
    placeAgain();
    if (hadFocus) drawn?.entry()?.focus();
  };
  const dropSpelling = () => respell(null);

  /** Puts the toolbar away and the keyboard in the text: a choice made in the toolbar is for it. */
  const choose = (): void => {
    drawn?.openMenu(null);
    // A docked toolbar stays, and has the bar back for the next command.
    if (how === 'docked') stopSearch(false);
    // A docked toolbar stays: the next command may be one more.
    if (how !== 'docked') close();
    view.focus();
  };

  /** Puts the palette in the card, in place of the bar's row, with `initial` typed in. */
  const startSearch = (initial: string): void => {
    if (searching) return;
    drawn?.openMenu(null);
    hideHint();
    const entries = (): Entry[] =>
      entriesOf(editor.commands.list(), view.state, options.appCommands?.() ?? [], (id, where) => {
        choose();
        // ⌥↩ and ⌘↩ (#1580): an empty paragraph above or below the caret's block, which the
        // command then writes its block on, as it does on any empty line.
        if (where && !editor.openBlock(where)) return;
        editor.commands.run(id);
      });
    const asked = options.askAbout;
    searching = drawSearch(initial, {
      entries,
      ask: asked
        ? (query) => ({
            id: 'ask.about',
            name: `Ask about “${query}”`,
            where: null,
            icon: 'ask',
            keys: null,
            words: '',
            control: null,
            block: null,
            kind: 'app',
            run: () => asked(query),
          })
        : null,
      choose: (entry, where) => {
        // A command of the registry closes the toolbar itself; an app command does, here.
        if (entry.kind === 'app') choose();
        if (where && entry.runAround) entry.runAround(where);
        else entry.run();
      },
      canInsert: (where) => editor.canOpenBlock(where),
      leave: () => stopSearch(true),
    });
    panel.setAttribute('data-search', '');
    panel.append(searching.element);
    placeAgain();
    searching.input.focus();
    searching.input.setSelectionRange(initial.length, initial.length);
  };
  /** Takes the palette away and gives the bar back, with the keyboard on its first button. */
  const stopSearch = (focusBar: boolean): void => {
    if (!searching) return;
    searching.element.remove();
    searching = null;
    panel.removeAttribute('data-search');
    // The bar as the selection has it now, and the spelling rows that came while it was away.
    draw(spelling?.rows ?? null);
    placeAgain();
    if (focusBar) drawn?.entry()?.focus();
  };

  const handlers: PanelHandlers = {
    run(id) {
      choose();
      editor.commands.run(id);
    },
    pick(suggestion) {
      const held = spelling;
      choose();
      if (held) {
        editor.pickCorrection({ from: held.from, to: held.to }, held.rows.word, suggestion);
      }
    },
    learn() {
      const held = spelling;
      choose();
      if (held) editor.learnSpelling(held.rows.word);
    },
    ignore() {
      const held = spelling;
      choose();
      if (held) editor.ignoreSpelling(held.rows.word, held.rows.kind);
    },
    hint,
  };

  // What puts the toolbar away: Esc, a press elsewhere, leaving the window, a scroll or a resize,
  // and typing, which means the person went back to writing.
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    // A text box of the page that has the keyboard, a comment's or the find bar's, has the key.
    if (inOtherField()) return;
    // The palette goes first: Esc gives the bar back.
    if (searching) {
      event.preventDefault();
      event.stopPropagation();
      // From a control (a slider the pointer used), Esc returns to the search box first.
      if (doc.activeElement !== searching.input) searching.input.focus();
      else stopSearch(true);
      return;
    }
    // The review card's own menu or question goes first (`rl-bubble-escape`, bubble.ts): it
    // cancels the event when it had one open, and the toolbar stays.
    if (bubble && !bubble.dispatchEvent(new Event('rl-bubble-escape', { cancelable: true }))) {
      event.preventDefault();
      event.stopPropagation();
      hideHint();
      return;
    }
    // A menu that is open goes first, with the keyboard on its button.
    if (drawn?.escape()) {
      event.preventDefault();
      event.stopPropagation();
      hideHint();
      return;
    }
    // A docked toolbar stays; Esc in it only gives the keyboard back to the text.
    if (how === 'docked') {
      if (!panel.contains(doc.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      view.focus();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    close(true);
  };
  /** Puts the toolbar away for a reason, if the model says it goes. */
  const away = (why: Dismissal): void => {
    if (how !== null && dismiss({ how, atBottom }, why).how === null) close();
  };
  const onPress = (event: PointerEvent) => {
    const target = event.target;
    if (target instanceof Node && panel.contains(target)) return;
    // A press in the text puts an open menu away, whichever way the toolbar was shown.
    drawn?.openMenu(null);
    stopSearch(false);
    // The control that shows and hides the toolbar (the title bar's wrench) acts on the click.
    if (target instanceof Element && target.closest('[data-toolbar-control]')) return;
    away('press');
  };
  const onScroll = (event: Event) => {
    // The toolbar is fixed to the window, and what is under it can scroll.
    if (!(event.target instanceof Node) || !panel.contains(event.target)) away('scroll');
  };
  const onGone = () => away('blur');
  // The pointer moving brings back a bar that faded while the person typed.
  const onMove = () => {
    if (panel.hasAttribute('data-writing')) panel.removeAttribute('data-writing');
  };
  const onResize = () => away('resize');

  function listen(): void {
    doc.addEventListener('keydown', onKey, true);
    doc.addEventListener('pointerdown', onPress, true);
    doc.addEventListener('scroll', onScroll, true);
    doc.addEventListener('pointermove', onMove, true);
    win.addEventListener('blur', onGone);
    win.addEventListener('resize', onResize);
  }
  function unlisten(): void {
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', onPress, true);
    doc.removeEventListener('scroll', onScroll, true);
    doc.removeEventListener('pointermove', onMove, true);
    win.removeEventListener('blur', onGone);
    win.removeEventListener('resize', onResize);
  }

  function open(
    next: Summoned,
    place: () => void,
    rows: typeof spelling = null,
    card: HTMLElement | null = null,
  ): void {
    hideHint();
    if (how === null) listen();
    how = next;
    spelling = rows;
    bubble = card;
    holdSelection();
    options.onFloating?.(next !== 'docked');
    draw(rows?.rows ?? null);
    // Docked, CSS places it; elsewhere, `place` does, with a left and a top of its own.
    panel.classList.toggle('rl-toolbar-docked', next === 'docked');
    if (next === 'docked') {
      panel.style.removeProperty('left');
      panel.style.removeProperty('top');
    }
    panel.hidden = false;
    placeAgain = place;
    place();
    keepRoom();
    tell();
  }
  /**
   * Keeps the text clear of a docked toolbar: the room it takes at the bottom of the window is
   * published as `--rl-toolbar-room` on the toolbar's container (the page pads its scroller by it,
   * so that the last lines scroll above the bar), and the editor keeps what it scrolls to above it.
   */
  function keepRoom(): void {
    const docked = how === 'docked' && !panel.hidden;
    dockOnColumn(docked);
    if (docked) {
      const room = `${panel.offsetHeight + DOCK_BOTTOM + DOCK_GAP}px`;
      if (container.style.getPropertyValue('--rl-toolbar-room') !== room) {
        container.style.setProperty('--rl-toolbar-room', room);
      }
    } else if (container.style.getPropertyValue('--rl-toolbar-room') !== '') {
      container.style.removeProperty('--rl-toolbar-room');
    }
  }
  /**
   * Centers a docked toolbar on its container, the text column, rather than on the window: with the
   * sidebar open the column is to the right of the window's middle (#1896). The column's edges are
   * the toolbar's `--rl-dock-left` and `--rl-dock-right`, which its CSS centers it between.
   */
  function dockOnColumn(docked: boolean): void {
    if (!docked) {
      panel.style.removeProperty('--rl-dock-left');
      panel.style.removeProperty('--rl-dock-right');
      return;
    }
    const column = container.getBoundingClientRect();
    // The page's scroller, the editor's or the container itself, keeps room at its right for a
    // classic scrollbar (`scrollbar-gutter`), which the text column it centers is not in (#2193).
    let gutter = 0;
    for (let at: HTMLElement | null = view.dom; at; at = at.parentElement) {
      const { overflowY } = win.getComputedStyle(at);
      if (overflowY === 'auto' || overflowY === 'scroll')
        gutter = Math.max(gutter, at.offsetWidth - at.clientWidth);
      if (at === container) break;
    }
    const left = `${Math.max(0, Math.round(column.left))}px`;
    const right = `${Math.max(0, Math.round(win.innerWidth - column.right + gutter))}px`;
    if (panel.style.getPropertyValue('--rl-dock-left') !== left) {
      panel.style.setProperty('--rl-dock-left', left);
    }
    if (panel.style.getPropertyValue('--rl-dock-right') !== right) {
      panel.style.setProperty('--rl-dock-right', right);
    }
  }
  // A docked toolbar that wraps in a narrow window changes height, and the column it is centered on
  // moves when the sidebar opens or closes and when the window is resized.
  // (Next frame: what it publishes changes the layout around the toolbar, which an observer's own
  // callback may not do.)
  let sizing = 0;
  const watchSize =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          cancelAnimationFrame(sizing);
          sizing = requestAnimationFrame(keepRoom);
        });
  watchSize?.observe(panel);
  watchSize?.observe(container);
  /** Tells the host whether the toolbar shows, when that has changed. */
  function tell(): void {
    const shown = how !== null;
    if (shown === told) return;
    told = shown;
    options.onChange?.(shown);
  }

  /** Whether the keyboard is in a text field of the page other than the document and the toolbar. */
  function inOtherField(): boolean {
    const active = doc.activeElement;
    if (!(active instanceof HTMLElement) || panel.contains(active) || view.dom.contains(active)) {
      return false;
    }
    return (
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement &&
        !/^(button|checkbox|radio|submit|reset)$/.test(active.type)) ||
      active.isContentEditable
    );
  }

  function close(refocus = false): void {
    hideHint();
    if (how === null) return;
    const hadFocus = panel.contains(doc.activeElement);
    // The keyboard goes back to the text, unless it is in another field, which keeps it.
    const takeBack = hadFocus || (refocus && !inOtherField());
    how = null;
    drawn = null;
    spelling = null;
    bubble = null;
    options.onFloating?.(false);
    searching?.element.remove();
    searching = null;
    panel.removeAttribute('data-search');
    panel.hidden = true;
    panel.removeAttribute('data-writing');
    keepRoom();
    unlisten();
    holdSelection();
    tell();
    if (takeBack) view.focus();
    const again = redock;
    redock = false;
    if (again) open('docked', () => {});
  }

  // A button of the review card that did its work puts the toolbar away.
  panel.addEventListener('rl-bubble-done', () => {
    if (how !== 'docked') close(true);
  });

  // A press on the padding or the hairlines leaves the keyboard where it is, as one on an item does.
  // (A slider in the palette takes the press, which a drag needs.)
  panel.addEventListener('mousedown', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'range') return;
    event.preventDefault();
  });
  // The keys in the toolbar: the arrows move among the items, Home and End to the ends, and Tab and
  // Esc put it away. Return and Space press the item, as a button does.
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      drawn?.openMenu(null);
      stopSearch(false);
      // A docked toolbar stays: Tab only gives the keyboard back to the text.
      if (how === 'docked') view.focus();
      else close(true);
      return;
    }
    if (searching) return;
    // Typing with the bar open searches: the first character is the query's start.
    if (
      event.key.length === 1 &&
      event.key !== ' ' &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.isComposing
    ) {
      event.preventDefault();
      event.stopPropagation();
      startSearch(event.key);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || !drawn?.key(event)) return;
    event.preventDefault();
    event.stopPropagation();
  });

  // A Space that pressed a button on its key down must not press it again on its key up.
  panel.addEventListener('keyup', (event) => {
    if (event.key === ' ') event.preventDefault();
  });

  // Typing: a toolbar that the pointer opened goes, as the person went back to writing. A key that
  // only moves the caret or holds a modifier is not writing.
  const onWriting = (event: KeyboardEvent) => {
    if (event.key.length > 1 && !/^(Backspace|Delete|Enter|Tab)$/.test(event.key)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // Docked, it can't go: it fades, and the pointer moving brings it back.
    if (how === 'docked' && fades({ how, atBottom })) {
      drawn?.openMenu(null);
      hideHint();
      panel.setAttribute('data-writing', '');
    }
    away('writing');
  };
  view.contentDOM.addEventListener('keydown', onWriting);

  // The right-click.

  /**
   * What a right-click at (x, y) opens, and what ⇧⌘P opens at the caret or the selection (`how`
   * 'keyboard', `fromKeyboard`): the same bar, with the same card of the place and the same
   * spelling rows, for the caret's word (the selection stays as it is). The menu key is a
   * right-click at the caret.
   */
  function openContext(
    x: number,
    y: number,
    fromKeyboard: boolean,
    summoned: 'context' | 'keyboard' = 'context',
    target: Element | null = null,
  ): void {
    // A docked toolbar comes back when this one goes: it is the person's to put away.
    const wasDocked = how === 'docked';
    close();
    redock = wasDocked;
    let at = view.state.selection.main.head;
    if (!fromKeyboard) {
      // (In a table, the place in the cell whose box is under the pointer; over Quarto's columns,
      // the place their drawing reads there.)
      at = cellPosAt(view, x, y) ?? columnsPosAt(view, x, y) ?? view.posAtCoords({ x, y }, false);
    }
    // A picture, or one of its handles, is the picture's (#1883): it is selected, as a click selects
    // it, and its menu is the Image menu, open at the pointer.
    const picture = fromKeyboard || !target ? null : pictureAt(view, target);
    // What the spell checker flagged there, with its suggestions, which came with the underline: the
    // bar never waits for them. (Read before the selection moves: it is the text's, not the caret's.)
    const flag = picture ? null : editor.spellingAt(at);
    if (picture) {
      const { main } = view.state.selection;
      if (main.from !== picture.from || main.to !== picture.to) {
        view.dispatch({
          selection: EditorSelection.range(picture.from, picture.to),
          userEvent: 'select.pointer',
        });
      }
    } else if (!fromKeyboard) {
      // Where the right-click is: kept inside a selection, else the whole of the comment, change,
      // highlight, misspelled word or grammar mistake that marks the place (the narrowest), else the
      // word under it, else the caret.
      moveSelectionTo(
        editor,
        at,
        narrowest(flag, options.rangeAt?.({ pos: at, target })),
        onSelectedCells(view, x, y),
      );
    }
    const card = options.bubbleAt?.({ pos: at, target: fromKeyboard ? null : target }) ?? null;
    const rows: typeof spelling = flag
      ? {
          rows: {
            word: flag.word,
            kind: flag.kind,
            suggestions: flag.suggestions ?? [],
            ...(flag.suggestions ? {} : { looking: true }),
            canLearn: flag.kind === 'spelling' && flag.learnable,
            ...(flag.message ? { message: flag.message } : {}),
          },
          from: flag.from,
          to: flag.to,
        }
      : null;
    open(
      summoned,
      fromKeyboard
        ? () =>
            placeBelow(
              view.coordsAtPos(view.state.selection.main.head) ?? { left: x, top: y, bottom: y },
            )
        : () => placeAt(x, y),
      rows,
      card,
    );
    if (picture) drawn?.openMenu('image');
    // From the keyboard, the keyboard goes into the toolbar.
    if (fromKeyboard) drawn?.entry()?.focus();
    // Guesses still on their way (a right-click right after the word was drawn): taken in when
    // they come, for the word where it was.
    if (rows && flag && !flag.suggestions) {
      const held = rows;
      const foundIn = view.state.doc;
      void editor.spellingSuggestions(at)?.then(
        (suggestions) => {
          if (spelling !== held || view.state.doc !== foundIn) return;
          respell({ ...held, rows: { ...held.rows, suggestions, looking: false } });
        },
        () => {
          if (spelling !== held) return;
          respell({ ...held, rows: { ...held.rows, looking: false } });
        },
      );
    }
  }

  // The last press of the mouse in the text. A menu event after a press, at the same place, is the
  // pointer's: WebKit gives it the right button, and the buttons held only as the hardware has them
  // when the event is made, which a quick tap may have let go of already.
  let lastPress: { x: number; y: number; at: number } | null = null;
  const notePress = (event: MouseEvent) => {
    lastPress = { x: event.clientX, y: event.clientY, at: event.timeStamp };
  };
  view.contentDOM.addEventListener('mousedown', notePress, true);

  const onContextMenu = (event: MouseEvent) => {
    if (options.contextMenu === false || event.defaultPrevented || event.shiftKey) return;
    event.preventDefault();
    // The menu key and Ctrl-Return ask for the menu at the caret: WebKit sends the event with the
    // right button, no press before it, and no button held.
    const pressed =
      lastPress !== null &&
      event.timeStamp - lastPress.at < PRESS_MS &&
      Math.hypot(event.clientX - lastPress.x, event.clientY - lastPress.y) <= PRESS_PX;
    // WebKit has moved the page's selection already, to the place it takes the pointer to be at: it
    // goes back to the editor's first, and the toolbar decides where the selection goes (#1885).
    if (pressed) restorePageSelection(view);
    openContext(
      event.clientX,
      event.clientY,
      !pressed && event.buttons === 0,
      'context',
      event.target instanceof Element ? event.target : null,
    );
  };
  view.contentDOM.addEventListener('contextmenu', onContextMenu);

  // An object's menu, which a right-click on a table's handle asks for (#1883): the toolbar at the
  // pointer, with the Table menu down for what the handle selected.
  const onObjectMenu = (event: Event) => {
    if (options.contextMenu === false || event.defaultPrevented) return;
    const { detail } = event as CustomEvent<ObjectMenuRequest>;
    event.preventDefault();
    const wasDocked = how === 'docked';
    close();
    redock = wasDocked;
    open('context', () => placeAt(detail.x, detail.y));
    drawn?.openMenu(detail.menu);
  };
  view.dom.addEventListener(OBJECT_MENU_EVENT, onObjectMenu);

  // The selection keeps its highlight while the toolbar is open: with the keyboard in the toolbar the
  // page draws it as the inactive one (or none), so it is drawn here, under the text's own.
  const holder = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = this.build(v);
      }
      update(u: ViewUpdate) {
        if (
          u.selectionSet ||
          u.focusChanged ||
          u.docChanged ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(holdChanged)))
        ) {
          this.decorations = this.build(u.view);
        }
      }
      build(v: EditorView): DecorationSet {
        const { from, to, empty } = v.state.selection.main;
        if (how === null || empty || v.hasFocus) return Decoration.none;
        return Decoration.set([Decoration.mark({ class: 'rl-toolbar-held' }).range(from, to)]);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
  function holdSelection(): void {
    try {
      view.dispatch({ effects: holdChanged.of(null) });
    } catch {
      // The view is gone.
    }
  }

  // The toolbar stays true to the selection while it is open: Bold is on inside bold text, and
  // Cut and Copy need a selection.
  const removeExtension = editor.addExtension([
    holder,
    HELD_THEME,
    EditorView.scrollMargins.of(() => ({
      bottom: how === 'docked' && !panel.hidden ? panel.offsetHeight + DOCK_BOTTOM + DOCK_GAP : 0,
    })),
    EditorView.updateListener.of((update) => {
      if (how === null) return;
      if (update.geometryChanged || update.docChanged) keepRoom();
      // Suggestions are for the word where it was found: text that moves takes them away.
      if (update.docChanged && spelling) dropSpelling();
      // The review card is for the place as it was: text that moves takes it away too.
      // At every keystroke the items are asked ahead of time (`askingAhead`): one whose answer costs
      // more than a keystroke gives the one it gave last, and says when it has asked itself.
      if (update.docChanged && bubble) {
        bubble = null;
        if (!searching) {
          askingAhead(() => draw(spelling?.rows ?? null));
          placeAgain();
        }
      }
      if (update.selectionSet || update.docChanged) askingAhead(refresh);
      else if (update.transactions.some((tr) => tr.effects.some((e) => e.is(commandsSettled)))) {
        refresh();
      }
    }),
  ]);

  const failed = (what: 'cut' | 'copy' | 'paste') =>
    options.notice(what === 'paste' ? NO_TEXT : `Couldn’t ${what}.`);
  const show = (): boolean => {
    switch (keyAction({ how, atBottom }, panel.contains(doc.activeElement))) {
      case 'hide':
        close(true);
        return false;
      case 'focus-toolbar':
        // A bar that faded while typing is seen again when the keyboard goes to it.
        panel.removeAttribute('data-writing');
        drawn?.entry()?.focus();
        return true;
      case 'focus-document':
        view.focus();
        return true;
      case 'show-at-caret':
        // What a right-click at the caret or the selection opens.
        openContext(0, 0, true, 'keyboard');
        return true;
    }
  };
  const toggle = (): boolean => {
    redock = false;
    if (wrench({ how, atBottom }).how === 'docked') open('docked', () => {});
    else close();
    return how !== null;
  };
  const setAtBottom = (next: boolean): void => {
    if (next === atBottom) return;
    redock = false;
    const after = modelSetAtBottom({ how, atBottom }, next);
    atBottom = next;
    // At the bottom the toolbar is docked, and away from it a docked one goes.
    if (after.how === 'docked' && how !== 'docked') {
      close();
      open('docked', () => {});
    } else if (after.how === null && how === 'docked') {
      close();
    }
  };

  const commands: EditorCommand[] = [
    {
      id: 'toolbar.show',
      title: 'Show Toolbar',
      shortcut: 'Mod-Shift-p',
      menu: 'view',
      group: 'toolbar',
      run: () => {
        show();
        return true;
      },
    },
    ...(options.clipboard ? editCommands(options.clipboard, failed) : []),
  ];
  const removeCommands = editor.commands.register(commands);

  return {
    show,
    toggle,
    setAtBottom,
    hide: () => away('zoom'),
    isOpen: () => how !== null,
    destroy() {
      redock = false;
      close();
      removeCommands();
      removeExtension();
      watchSize?.disconnect();
      cancelAnimationFrame(sizing);
      container.style.removeProperty('--rl-toolbar-room');
      view.contentDOM.removeEventListener('keydown', onWriting);
      view.contentDOM.removeEventListener('contextmenu', onContextMenu);
      view.dom.removeEventListener(OBJECT_MENU_EVENT, onObjectMenu);
      view.contentDOM.removeEventListener('mousedown', notePress, true);
      panel.remove();
      tip.remove();
      removeStyle();
    },
  };
}

export const plugin: Plugin = {
  manifest: {
    id: 'redlines.toolbar',
    name: 'Toolbar',
    version: '0.0.0',
    needs: ['document:read', 'document:edit', 'clipboard'],
    contributes: {
      commands: [{ id: 'toolbar.show', title: 'Show Toolbar', shortcut: 'Mod-Shift-p' }],
    },
  },
  activate: (context) => {
    const editor = context.editor as Editor;
    const read = context.host.clipboard;
    const toolbar = createToolbar(editor, {
      notice: (message) => context.notice(message),
      ...(read
        ? {
            clipboard: pageClipboard(editor, async () => (await read.read())['text/plain'] ?? ''),
          }
        : {}),
    });
    return () => toolbar.destroy();
  },
};
