// What you can do to your own comment or reply once it is posted (#1375): a ⋯ in its first line
// opens a small menu of Edit and Delete. Nobody else's comment has one (format §4: edits are only
// its author's). Deleting a thread that others have replied to asks first, in the note.

import type { Time } from '@redlines/format';
import { type ContextMenuItem, offerContextMenu } from '@redlines/plugin-api/context-menu';
import { icon } from './icons.ts';
import { formatTime } from './people.ts';
import { button, element } from './shared.ts';

/** "(edited)", after an entry's text, with when as its hint: in a note, and in the toolbar's card. */
export function editedMark(at: Time): HTMLElement {
  const mark = element('span', 'rl-note-edited', '(edited)');
  const when = formatTime(at);
  if (when) mark.title = `Edited ${when}`;
  return mark;
}

export interface EntryMenuActions {
  edit(): void;
  delete(): void;
}

/**
 * The ⋯ of a comment or a reply, and the menu it opens under itself: Edit, Delete. The menu goes on
 * a choice, on Escape (the keyboard back on the ⋯), on a press anywhere else, and when the ⋯ leaves
 * the page.
 */
export class EntryMenu {
  readonly dom: HTMLElement;
  readonly trigger: HTMLButtonElement;
  private readonly menu: HTMLElement;
  private readonly items: HTMLButtonElement[];
  private readonly onOpen: (open: boolean) => void;
  private readonly actions: EntryMenuActions;

  constructor(actions: EntryMenuActions, onOpen: (open: boolean) => void = () => {}) {
    this.actions = actions;
    this.onOpen = onOpen;
    this.dom = element('span', 'rl-note-more');
    this.trigger = button(
      'rl-note-icon rl-note-more-button',
      'More',
      () => this.toggle(),
      icon('more', 14),
    );
    const hint = element('span', 'rl-hint', 'More');
    hint.setAttribute('aria-hidden', 'true');
    this.trigger.append(hint);
    this.trigger.setAttribute('aria-haspopup', 'menu');
    this.trigger.setAttribute('aria-expanded', 'false');
    this.menu = element('div', 'rl-note-menu');
    this.menu.setAttribute('role', 'menu');
    this.menu.setAttribute('aria-label', 'Comment');
    this.menu.hidden = true;
    const item = (label: string, run: () => void) => {
      const el = button('rl-note-menu-item', label, () => {
        this.close(false);
        run();
      });
      el.setAttribute('role', 'menuitem');
      el.tabIndex = -1;
      return el;
    };
    this.items = this.entries().map((row) => item(row.label, row.run));
    this.menu.append(...this.items);
    this.menu.addEventListener('keydown', (event) => this.key(event));
    this.dom.append(this.trigger, this.menu);
  }

  get open(): boolean {
    return !this.menu.hidden;
  }

  /** The menu's rows, which the ⋯ shows and a right-click on the entry offers (`offerEntryMenu`). */
  entries(): ContextMenuItem[] {
    return [
      { label: 'Edit', run: () => this.actions.edit() },
      { label: 'Delete', run: () => this.actions.delete() },
    ];
  }

  private toggle(): void {
    if (this.open) this.close(true);
    else this.show();
  }

  private readonly onPress = (event: Event) => {
    if (event.target instanceof Node && this.dom.contains(event.target)) return;
    this.close(false);
  };

  private show(): void {
    this.menu.hidden = false;
    this.trigger.setAttribute('aria-expanded', 'true');
    this.dom.ownerDocument.addEventListener('mousedown', this.onPress, true);
    this.items[0]?.focus({ preventScroll: true });
    this.onOpen(true);
  }

  /** Puts the menu away; with `refocus`, the keyboard goes back to the ⋯. */
  close(refocus: boolean): void {
    if (!this.open) return;
    this.menu.hidden = true;
    this.trigger.setAttribute('aria-expanded', 'false');
    this.dom.ownerDocument.removeEventListener('mousedown', this.onPress, true);
    if (refocus) this.trigger.focus({ preventScroll: true });
    this.onOpen(false);
  }

  private key(event: KeyboardEvent): void {
    const at = this.items.findIndex((item) => item === this.dom.ownerDocument.activeElement);
    const step = (by: number) =>
      this.items[(at + by + this.items.length) % this.items.length]?.focus({ preventScroll: true });
    if (event.key === 'Escape') this.close(true);
    else if (event.key === 'ArrowDown') step(1);
    else if (event.key === 'ArrowUp') step(-1);
    else if (event.key === 'Tab') this.close(false);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
}

/**
 * A right-click on your own comment or reply offers its ⋯'s rows where the pointer is (#1575), to
 * the app, which draws them; the system's menu (Reload) showed there. `menu` is the entry's, and
 * undefined for somebody else's, which has none: nothing is offered, and the app answers the
 * right-click with no menu. A text box in the card is the field's, with its own menu.
 */
export function offerEntryMenu(event: MouseEvent, menu: EntryMenu | undefined): void {
  if (!menu) return;
  if (event.target instanceof Element && event.target.closest('textarea, input')) return;
  offerContextMenu(event, menu.entries());
}

/**
 * The question before a thread that others replied to is deleted, in the note under its replies:
 * what goes, and Cancel and Delete. Delete has the keyboard, as a sheet's default button does.
 */
export function deleteQuestion(replies: number, answer: (yes: boolean) => void): HTMLElement {
  const box = element('div', 'rl-note-question');
  box.setAttribute('role', 'alertdialog');
  const words = element(
    'div',
    'rl-note-question-text',
    `Delete this comment and its ${replies === 1 ? 'reply' : `${replies} replies`}?`,
  );
  words.id = `rl-question-${Math.random().toString(36).slice(2, 8)}`;
  box.setAttribute('aria-labelledby', words.id);
  const yes = button('rl-note-button rl-note-delete', 'Delete', () => answer(true));
  const row = element('div', 'rl-note-box-row');
  row.append(
    button('rl-note-button', 'Cancel', () => answer(false)),
    yes,
  );
  box.append(words, row);
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    answer(false);
  });
  return box;
}
