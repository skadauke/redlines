// The app's right-click (#1575). WebKit's own menu never shows in a window of Redlines: over a
// control it has no use for it offers Reload, Look Up, Translate and Speech, and it showed over a
// table's handle, a comment's card, the find field, a close button and the outline. One place
// decides what a right-click shows, for every window (`installContextMenus`, called by each):
//
//  1. The document's text is the toolbar's, which answers the right-click itself, before this
//     does. ⇧ with the right-click there shows the system's own menu, which has Look Up, Services
//     and Writing Tools: the one place where it stays.
//  2. A control with actions of its own offers them (`offerContextMenu`, from `@redlines/plugin-api`):
//     a comment's Edit and Delete, an outline entry's Go to. They are drawn here, at the pointer,
//     in the look the app's menus have. (A table's row and column handles draw their own.)
//  3. A text field has Cut, Copy, Paste and Select All.
//  4. Anything else has none: the right-click is answered, and nothing shows.
//
// What answers a right-click first (a plugin's own listener on its element) is left alone: this
// listens last, at the document. The keys and presses that an open menu takes are listened to from
// the first, so that the toolbar and the cards, which put themselves away on an Escape or a press
// elsewhere, don't see those that were for the menu.

import {
  CONTEXT_MENU_EVENT,
  type ContextMenuEntry,
  type ContextMenuItem,
  type ContextMenuOffer,
} from '@redlines/plugin-api/context-menu';
import { currentSystem } from '../system.ts';

/** What a window gives the menus that it has no way to make for itself. */
export interface ContextMenuHost {
  /**
   * Pastes as the system's Paste does, into the field that has the keys, so that what a web page
   * or Word put on the clipboard is converted as ⌘V does it. Whether something took it.
   */
  paste?: () => Promise<boolean>;
  /** The clipboard's text, for a Paste the host's own doesn't make. */
  readText?: () => Promise<string>;
  /** Says what could not be done, without interrupting. */
  notice?: (message: string) => void;
  /** The document's spell checker, for a misspelled word in a text field (#1627). */
  spelling?: FieldSpelling;
}

/**
 * What the app's spell checker, the one the document uses, tells a text field's menu about a word
 * (#1627): WebKit's own menu had the guesses of its checker for a comment's box, and is gone.
 */
export interface FieldSpelling {
  /** Whether spell checking is on (Preferences), asked at each right-click. */
  on: () => boolean;
  /** The checker's verdict on a word: its guesses (maybe none) where it is misspelled, else null. */
  check: (word: string) => Promise<{ suggestions: readonly string[]; learnable: boolean } | null>;
  /** Ignore Spelling: the word is underlined no more in this document. */
  ignore: (word: string) => void;
  /** Learn Spelling: the checker adds the word to the person's dictionary. */
  learn: (word: string) => void;
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

/** What a right-click is about. */
export type RightClick = { kind: 'text' | 'system' | 'none' } | { kind: 'field'; field: Field };

/** The document's own text, as CodeMirror draws it: its right-click is the toolbar's. */
const DOCUMENT_TEXT = '.cm-content';

/** The kinds of `input` that hold text, which Cut, Copy and Paste work on. */
const TEXT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']);

const NO_TEXT = 'The clipboard has no text to paste.';

/** The window's edge, and the space a menu keeps from it. */
const MARGIN = 8;

/** The longest a field's menu waits for the checker's verdict on a word, which it shows without. */
const SPELLING_MS = 400;

/** The most guesses a menu shows. */
const MOST_GUESSES = 8;

/** A word of letters, which may hold apostrophes and hyphens: what the checker is asked about. */
const WORD = /^[\p{L}\p{M}][\p{L}\p{M}'’-]*$/u;

/** How soon a right-click comes after the press that made it: later, it is from the keyboard. */
const PRESS_MS = 1000;

const MENU = 'rl-context-menu';
const STYLE_ID = 'rl-context-menu-style';

/**
 * What a right-click on `target` is about, which decides what shows: the document's text (`text`,
 * and with ⇧ `system`, which keeps the system's menu), a text field, or nothing the app has a menu
 * for. The one decision; the rest of this file draws it.
 */
export function classifyRightClick(target: EventTarget | null, shiftKey: boolean): RightClick {
  const element = target instanceof Element ? target : null;
  if (element?.closest(DOCUMENT_TEXT)) return { kind: shiftKey ? 'system' : 'text' };
  const field = element ? fieldOf(element) : null;
  return field ? { kind: 'field', field } : { kind: 'none' };
}

/** The text field that holds `element`, if there is one. */
function fieldOf(element: Element): Field | null {
  const found = element.closest('input, textarea, [contenteditable]');
  if (found instanceof HTMLInputElement) return TEXT_TYPES.has(found.type) ? found : null;
  if (found instanceof HTMLTextAreaElement) return found;
  if (!(found instanceof HTMLElement)) return null;
  const editable = found.getAttribute('contenteditable');
  return editable === '' || editable === 'true' || editable === 'plaintext-only' ? found : null;
}

/** Whether `field` has text selected: what Cut and Copy have to work on. */
function hasSelection(field: Field): boolean {
  const selection = field.ownerDocument.getSelection();
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    try {
      // A type with no selection of its own (an email, a number) answers null.
      if (field.selectionStart !== null && field.selectionEnd !== null) {
        return field.selectionStart !== field.selectionEnd;
      }
    } catch {
      // Older engines throw for those types: the page's selection says.
    }
    return (selection?.toString() ?? '') !== '';
  }
  return (
    !!selection &&
    selection.rangeCount > 0 &&
    !selection.isCollapsed &&
    field.contains(selection.anchorNode)
  );
}

/** Cut, Copy, Paste and Select All, as `field` allows them. */
function fieldMenu(field: Field, host: ContextMenuHost): ContextMenuEntry[] {
  const doc = field.ownerDocument;
  const text = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  const writable = !text || (!field.readOnly && !field.disabled);
  // A password's words go nowhere: not to the clipboard.
  const secret = field instanceof HTMLInputElement && field.type === 'password';
  const selected = hasSelection(field);
  /** The keyboard is in the field, as the menu left it, and its own selection is the one worked on. */
  const focus = () => field.focus({ preventScroll: true });
  const edit = (command: 'cut' | 'copy') => () => {
    focus();
    if (!doc.execCommand(command)) host.notice?.(`Couldn’t ${command}.`);
  };
  const paste = async () => {
    focus();
    if (host.paste) {
      const taken = await host.paste().catch((error: unknown) => {
        // Not for the person: the clipboard's text is pasted instead.
        console.error('The host could not paste', error);
        return false;
      });
      if (taken) return;
    }
    const read = host.readText ?? (() => doc.defaultView?.navigator.clipboard.readText());
    const pasted = await Promise.resolve(read?.()).catch(() => '');
    if (!pasted) {
      host.notice?.(NO_TEXT);
      return;
    }
    focus();
    if (doc.execCommand('insertText', false, pasted) || !text) return;
    // The page would not insert it: put it where the selection is.
    const from = field.selectionStart ?? field.value.length;
    field.setRangeText(pasted, from, field.selectionEnd ?? from, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const selectAll = () => {
    focus();
    if (text) field.select();
    else doc.execCommand('selectAll');
  };
  return [
    { label: 'Cut', run: edit('cut'), disabled: !selected || !writable || secret },
    { label: 'Copy', run: edit('copy'), disabled: !selected || secret },
    { label: 'Paste', run: () => void paste(), disabled: !writable },
    'divider',
    { label: 'Select All', run: selectAll },
  ];
}

/**
 * The word a right-click in a text field is on, if the checker is to be asked about it: the
 * selection when it is a word (WebKit selects the word under a right-click in a field), else the word
 * around the caret; none where the field does not spell-check, the preference is off, or what is
 * selected is more than a word.
 */
function wordIn(
  field: Field,
  host: ContextMenuHost,
): { word: string; from: number; to: number } | null {
  if (!host.spelling?.on()) return null;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return null;
  if (field.spellcheck === false || field.getAttribute('spellcheck') === 'false') return null;
  if (field.type === 'password') return null;
  const value = field.value;
  let from: number;
  let to: number;
  try {
    from = field.selectionStart ?? 0;
    to = field.selectionEnd ?? from;
  } catch {
    return null;
  }
  if (from === to) {
    // A caret: the word around it.
    const letter = /[\p{L}\p{M}'’-]/u;
    while (from > 0 && letter.test(value[from - 1] ?? '')) from -= 1;
    while (to < value.length && letter.test(value[to] ?? '')) to += 1;
  }
  // An apostrophe or a hyphen at an edge is punctuation around the word (`teh'`, `-teh`), not in it.
  while (from < to && /['’-]/.test(value[from] ?? '')) from += 1;
  while (to > from && /['’-]/.test(value[to - 1] ?? '')) to -= 1;
  const word = value.slice(from, to);
  return WORD.test(word) ? { word, from, to } : null;
}

/** Puts `guess` in place of the word at `[from, to]` of the field, as typing does, which Undo takes back. */
function replaceWord(field: Field, from: number, to: number, word: string, guess: string): void {
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  field.focus({ preventScroll: true });
  // The field changed while the menu was open: the word is no longer there.
  if (field.value.slice(from, to) !== word) return;
  field.setSelectionRange(from, to);
  if (field.ownerDocument.execCommand('insertText', false, guess)) return;
  // The page would not insert it, so its own Undo knows nothing of the edit: the field's next Undo,
  // if nothing was typed in between, puts the word back instead.
  field.setRangeText(guess, from, to, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  const after = field.value;
  const forget = () => {
    field.removeEventListener('beforeinput', onInput);
    field.removeEventListener('blur', forget);
  };
  const onInput = (event: Event) => {
    if ((event as InputEvent).inputType !== 'historyUndo' || field.value !== after) return forget();
    event.preventDefault();
    forget();
    field.setRangeText(word, from, from + guess.length, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  field.addEventListener('beforeinput', onInput);
  field.addEventListener('blur', forget);
}

/** The guesses for a misspelled word, then Ignore Spelling and Learn Spelling where it can. */
function spellingRows(
  verdict: { suggestions: readonly string[]; learnable: boolean },
  at: { word: string; from: number; to: number },
  field: Field,
  spelling: FieldSpelling,
): ContextMenuEntry[] {
  const guesses: ContextMenuEntry[] = verdict.suggestions.slice(0, MOST_GUESSES).map((guess) => ({
    label: guess,
    strong: true,
    run: () => replaceWord(field, at.from, at.to, at.word, guess),
  }));
  if (guesses.length === 0)
    guesses.push({ label: 'No Guesses Found', run: () => {}, disabled: true });
  return [
    ...guesses,
    { label: 'Ignore Spelling', run: () => spelling.ignore(at.word) },
    ...(verdict.learnable ? [{ label: 'Learn Spelling', run: () => spelling.learn(at.word) }] : []),
  ];
}

/** The look of the menu: the table handles' menu, which it stands beside, in the theme's tokens. */
const STYLE = `
.rl-context-menu {
  position: fixed; z-index: 2000; box-sizing: border-box; min-width: 180px; padding: 6px;
  border-radius: 12px; border: 1px solid var(--rl-rule); background: var(--rl-card); color: var(--rl-ink);
  box-shadow: var(--rl-shadow); font-family: var(--rl-font-ui); font-size: var(--rl-size-ui);
  -webkit-user-select: none; user-select: none;
}
.rl-context-item {
  display: flex; align-items: center; height: 32px; padding: 0 10px 0 28px; border-radius: 7px;
  cursor: default; white-space: nowrap;
}
.rl-context-item:hover, .rl-context-item:focus-visible { background: color-mix(in srgb, var(--rl-pressed) 55%, transparent); }
.rl-context-item:focus { outline: none; }
.rl-context-item[aria-disabled="true"] { color: var(--rl-ink-3); }
.rl-context-item[aria-disabled="true"]:hover { background: none; }
.rl-context-item[data-strong] { font-weight: 700; }
.rl-context-divider { height: 1px; margin: 4px 6px; background: var(--rl-rule); }
`;

function installStyle(doc: Document): () => void {
  if (doc.getElementById(STYLE_ID)) return () => {};
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  doc.head.append(style);
  return () => style.remove();
}

/** An open menu. */
interface Open {
  element: HTMLElement;
  /** Where the keyboard was, and goes back to when the menu had taken it. */
  before: Element | null;
}

/**
 * Takes the right-click of a window: what shows for it, above. Returns a function that gives the
 * window's right-click back to the system's.
 */
export function installContextMenus(doc: Document, host: ContextMenuHost = {}): () => void {
  const win = doc.defaultView ?? window;
  const removeStyle = installStyle(doc);
  let open: Open | null = null;
  /** The right-clicks so far: a menu that waited for a verdict is shown only by the last. */
  let pending = 0;
  let alive = true;

  const close = (restore = false): void => {
    if (!open) return;
    const { element, before } = open;
    open = null;
    const hadKeys = element.contains(doc.activeElement);
    element.remove();
    if ((restore || hadKeys) && before instanceof HTMLElement)
      before.focus({ preventScroll: true });
  };

  const rowsOf = (): HTMLElement[] =>
    open
      ? [...open.element.querySelectorAll<HTMLElement>('.rl-context-item')].filter(
          (row) => row.getAttribute('aria-disabled') !== 'true',
        )
      : [];

  /** Chooses a row: the menu goes first, and the keyboard with it, so that the row works in the field. */
  const choose = (row: ContextMenuItem): void => {
    if (row.disabled) return;
    close(true);
    row.run();
  };

  const place = (menu: HTMLElement, x: number, y: number): void => {
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const clamp = (value: number, size: number, limit: number) =>
      Math.max(MARGIN, Math.min(value, limit - size - MARGIN));
    // At the pointer, or above it when the window ends first, as a menu does.
    const top = y + height + MARGIN > win.innerHeight ? y - height : y;
    menu.style.left = `${clamp(x, width, win.innerWidth)}px`;
    menu.style.top = `${clamp(top, height, win.innerHeight)}px`;
  };

  const show = (entries: readonly ContextMenuEntry[], x: number, y: number): void => {
    const before = doc.activeElement;
    close();
    const element = doc.createElement('div');
    element.className = MENU;
    element.setAttribute('role', 'menu');
    for (const entry of entries) {
      if (entry === 'divider') {
        const divider = doc.createElement('div');
        divider.className = 'rl-context-divider';
        divider.setAttribute('role', 'separator');
        element.append(divider);
        continue;
      }
      const row = doc.createElement('div');
      row.className = 'rl-context-item';
      row.setAttribute('role', 'menuitem');
      // Reached with the keys, not with Tab from the page.
      row.tabIndex = -1;
      row.textContent = entry.label;
      if (entry.strong) row.dataset['strong'] = '';
      if (entry.disabled) {
        // Disabled: it stays in the menu, says why, and a click leaves the menu open.
        row.setAttribute('aria-disabled', 'true');
        if (entry.why) row.title = entry.why;
      }
      row.addEventListener('click', () => choose(entry));
      element.append(row);
    }
    doc.body.append(element);
    place(element, x, y);
    open = { element, before };
  };

  // The document's own text, and whatever the toolbar answered, is left to it; the rest is decided here.
  const onContextMenu = (event: MouseEvent): void => {
    // Answered: by the toolbar in the document's text, a table's handles, a card's menu.
    if (event.defaultPrevented) return;
    pending += 1;
    const decided = classifyRightClick(event.target, event.shiftKey);
    // ⇧ with the right-click in the text is the system's own menu.
    if (decided.kind === 'system') return;
    event.preventDefault();
    if (decided.kind !== 'field') return;
    // The context-menu key asks from the keyboard: WebKit sends no place, and the field's is used.
    let { clientX: x, clientY: y } = event;
    if (x === 0 && y === 0) {
      const box = decided.field.getBoundingClientRect();
      x = box.left;
      y = box.bottom;
    }
    const rows = fieldMenu(decided.field, host);
    const at = wordIn(decided.field, host);
    const { spelling } = host;
    if (!at || !spelling) {
      show(rows, x, y);
      return;
    }
    // A word the checker may flag: its guesses come first, and the menu waits for the verdict (a
    // moment at most, and the right-click that comes last is the one shown).
    const mine = (pending += 1);
    let done = false;
    const finish = (verdict: Awaited<ReturnType<FieldSpelling['check']>>) => {
      if (done || !alive || mine !== pending) return;
      done = true;
      clearTimeout(timer);
      show(
        verdict
          ? [...spellingRows(verdict, at, decided.field, spelling), 'divider', ...rows]
          : rows,
        x,
        y,
      );
    };
    const timer = setTimeout(() => finish(null), SPELLING_MS);
    spelling.check(at.word).then(finish, () => finish(null));
  };

  const onOffer = (event: Event): void => {
    const { detail } = event as CustomEvent<ContextMenuOffer>;
    // No rows, no menu: the offer is left, and the right-click is answered with none (`onContextMenu`).
    if (!detail.entries.some((entry) => entry !== 'divider')) return;
    // Taken: the right-click that offered it is answered.
    event.preventDefault();
    show(detail.entries, detail.x, detail.y);
  };

  // A right-click on a control would select the word under the pointer, as WebKit does for the
  // menu it shows (the outline's entry was shown selected, #1575): it does so after the press, as it
  // sends the right-click, where no `preventDefault` reaches it. The press is kept from taking the
  // keyboard, and the selection is as it was when the right-click arrives (`onRightClickFirst`). A
  // Control-click on a Mac is that press too. The document's text and the fields are the person's to
  // select in, as always.
  let held: {
    anchor: Node | null;
    anchorOffset: number;
    focus: Node | null;
    focusOffset: number;
    at: number;
  } | null = null;
  const onRightPress = (event: MouseEvent): void => {
    const right =
      event.button === 2 || (event.button === 0 && event.ctrlKey && currentSystem() === 'mac');
    held = null;
    if (!right || classifyRightClick(event.target, false).kind !== 'none') return;
    event.preventDefault();
    const selection = doc.getSelection();
    if (!selection) return;
    held = {
      anchor: selection.anchorNode,
      anchorOffset: selection.anchorOffset,
      focus: selection.focusNode,
      focusOffset: selection.focusOffset,
      at: event.timeStamp,
    };
  };
  /** The first to hear the right-click, before the page's own listeners: the selection goes back. */
  const onRightClickFirst = (event: MouseEvent): void => {
    const was = held;
    held = null;
    // A right-click with no press just before it is the keyboard's, with a selection of its own.
    if (!was || event.timeStamp - was.at > PRESS_MS) return;
    const selection = doc.getSelection();
    if (!selection) return;
    if (was.anchor && was.focus) {
      selection.setBaseAndExtent(was.anchor, was.anchorOffset, was.focus, was.focusOffset);
    } else {
      selection.removeAllRanges();
    }
  };

  /** A press in the menu is the menu's: it keeps the keyboard where it is, and nothing else hears it. */
  const onPress = (event: MouseEvent): void => {
    if (!open) return;
    if (event.target instanceof Node && open.element.contains(event.target)) {
      // The click that follows chooses the row.
      if (event.type === 'mousedown') event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    // A press elsewhere puts it away, and is heard as it always was.
    if (event.type === 'pointerdown') close();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (!open) return;
    const rows = rowsOf();
    const at = rows.findIndex((row) => row === doc.activeElement);
    const go = (index: number): void =>
      rows.at(index % rows.length)?.focus({ preventScroll: true });
    switch (event.key) {
      case 'Escape':
        close(true);
        break;
      case 'Tab':
        // The keyboard goes on as Tab says.
        close();
        return;
      case 'ArrowDown':
        go(at + 1);
        break;
      case 'ArrowUp':
        go(at < 0 ? -1 : at - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(-1);
        break;
      case 'Enter':
      case ' ':
        // On the row the keys are on: with none, the key is the field's.
        if (at < 0) return;
        rows[at]?.click();
        break;
      default:
        return;
    }
    // Only the menu hears the keys it took, not the toolbar or a card that Escape puts away.
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onScroll = (event: Event): void => {
    if (open && !(event.target instanceof Node && open.element.contains(event.target))) close();
  };
  const onAway = (): void => close();

  // The first listeners the window has, so that those which come later (the toolbar's) are after.
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', onPress, true);
  doc.addEventListener('mousedown', onPress, true);
  doc.addEventListener('mousedown', onRightPress, true);
  doc.addEventListener('contextmenu', onRightClickFirst, true);
  doc.addEventListener('scroll', onScroll, true);
  doc.addEventListener('contextmenu', onContextMenu);
  doc.addEventListener(CONTEXT_MENU_EVENT, onOffer);
  win.addEventListener('blur', onAway);
  win.addEventListener('resize', onAway);

  return () => {
    alive = false;
    close();
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', onPress, true);
    doc.removeEventListener('mousedown', onPress, true);
    doc.removeEventListener('mousedown', onRightPress, true);
    doc.removeEventListener('contextmenu', onRightClickFirst, true);
    doc.removeEventListener('scroll', onScroll, true);
    doc.removeEventListener('contextmenu', onContextMenu);
    doc.removeEventListener(CONTEXT_MENU_EVENT, onOffer);
    win.removeEventListener('blur', onAway);
    win.removeEventListener('resize', onAway);
    removeStyle();
  };
}
