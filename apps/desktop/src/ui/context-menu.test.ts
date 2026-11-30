// @vitest-environment happy-dom
import { offerContextMenu, type ContextMenuEntry } from '@redlines/plugin-api/context-menu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyRightClick, installContextMenus, type ContextMenuHost } from './context-menu.ts';

let uninstall: () => void = () => {};
/** The page's editing commands, which happy-dom has none of: a stub that every command answers. */
let execCommand = vi.fn<(command: string, ...rest: unknown[]) => boolean>(() => true);

beforeEach(() => {
  execCommand = vi.fn<(command: string, ...rest: unknown[]) => boolean>(() => true);
  Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
});

afterEach(() => {
  uninstall();
  uninstall = () => {};
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'execCommand');
  vi.restoreAllMocks();
});

const install = (host?: ContextMenuHost) => {
  uninstall = installContextMenus(document, host);
};

const add = <T extends HTMLElement>(element: T, parent: Element = document.body): T => {
  parent.append(element);
  return element;
};

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  parent?: Element,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  return add(element, parent);
}

const input = (value = 'hello world', type = 'text'): HTMLInputElement => {
  const field = make('input');
  field.type = type;
  field.value = value;
  return field;
};

const textarea = (value = 'hello world'): HTMLTextAreaElement => {
  const field = make('textarea');
  field.value = value;
  return field;
};

/** A right-click, as WebKit sends it to the element under the pointer. */
function rightClick(target: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 40,
    clientY: 30,
    button: 2,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

const menu = () => document.querySelector<HTMLElement>('.rl-context-menu');
const rows = () => [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
const labels = () => rows().map((row) => row.textContent);
const row = (label: string): HTMLElement => {
  const found = rows().find((each) => each.textContent === label);
  if (!found) throw new Error(`no "${label}" row in ${JSON.stringify(labels())}`);
  return found;
};
const disabled = (label: string) => row(label).getAttribute('aria-disabled') === 'true';
const key = (name: string, target: Element = document.body, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};
const exec = () => execCommand;

describe('the right-click of the app (#1575): the system’s menu never shows', () => {
  it.each([
    ['a button', () => make('button', '×')],
    ['an icon', () => add(document.createElementNS('http://www.w3.org/2000/svg', 'svg') as never)],
    ['a paragraph of text', () => make('p', 'Some words in a window')],
    ['a link', () => make('a', 'Preferences')],
    ['a list entry', () => make('li', 'Roadmap')],
    ['a select', () => make('select')],
    ['a checkbox', () => input('', 'checkbox')],
    ['a slider', () => input('50', 'range')],
    ['a button made of an input', () => input('Save', 'button')],
    ['the page itself', () => document.body],
  ])('%s: the right-click is answered, and no menu is drawn', (_, build) => {
    install();
    const target = build();
    expect(rightClick(target).defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
  });

  it('answers a right-click made with ⇧ over a control too: only the document’s text has the system’s', () => {
    install();
    expect(rightClick(make('button', '×'), { shiftKey: true }).defaultPrevented).toBe(true);
  });

  it('leaves a right-click that its owner answered to the owner: no menu is added', () => {
    install();
    const owner = make('div');
    const field = input('a field in the owner’s box', 'text');
    owner.append(field);
    owner.addEventListener('contextmenu', (event) => event.preventDefault());
    expect(rightClick(field).defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
  });
});

describe('a text field’s menu: Cut, Copy, Paste and Select All', () => {
  it.each([
    ['an input', () => input()],
    ['an input for a search', () => input('', 'search')],
    ['a text area', () => textarea()],
    [
      'a box of text that can be edited',
      () => {
        const box = make('div', 'A comment');
        box.contentEditable = 'true';
        return box;
      },
    ],
  ])('%s has them, in that order', (_, build) => {
    install();
    const event = rightClick(build());
    expect(event.defaultPrevented).toBe(true);
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
    expect(menu()?.getAttribute('role')).toBe('menu');
  });

  it('keeps a password’s words from the clipboard: it can neither be cut nor copied', () => {
    install();
    const field = input('secret', 'password');
    field.setSelectionRange(0, 6);
    rightClick(field);
    expect(disabled('Cut')).toBe(true);
    expect(disabled('Copy')).toBe(true);
    expect(disabled('Paste')).toBe(false);
  });

  it('grays Cut and Copy while nothing is selected, and has them when something is', () => {
    install();
    const field = input('hello world');
    field.focus();
    field.setSelectionRange(3, 3);
    rightClick(field);
    expect([disabled('Cut'), disabled('Copy'), disabled('Paste'), disabled('Select All')]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    field.setSelectionRange(0, 5);
    rightClick(field);
    expect([disabled('Cut'), disabled('Copy')]).toEqual([false, false]);
  });

  it('grays Cut and Paste in a field that cannot be written in, and keeps Copy', () => {
    install();
    const field = input('read only');
    field.readOnly = true;
    field.setSelectionRange(0, 4);
    rightClick(field);
    expect([disabled('Cut'), disabled('Copy'), disabled('Paste')]).toEqual([true, false, true]);
  });

  it('Copy and Cut are the page’s editing commands, run with the keyboard in the field', () => {
    install();
    const field = textarea('hello world');
    field.setSelectionRange(0, 5);
    const where: unknown[] = [];
    exec().mockImplementation((command: string) => {
      where.push([command, document.activeElement]);
      return true;
    });
    rightClick(field);
    row('Copy').click();
    expect(menu()).toBeNull();
    rightClick(field);
    row('Cut').click();
    expect(where).toEqual([
      ['copy', field],
      ['cut', field],
    ]);
  });

  it('Select All selects the field’s text', () => {
    install();
    const field = input('hello world');
    field.setSelectionRange(2, 2);
    rightClick(field);
    row('Select All').click();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 11]);
    expect(document.activeElement).toBe(field);
    expect(menu()).toBeNull();
  });

  it('Select All in a box of text that can be edited is the page’s own command', () => {
    install();
    const box = make('div', 'A comment');
    box.contentEditable = 'true';
    rightClick(box);
    row('Select All').click();
    expect(exec()).toHaveBeenCalledWith('selectAll');
  });

  it('Paste is the host’s own where it has one, so that what a web page put there is converted', async () => {
    const paste = vi.fn(() => Promise.resolve(true));
    const readText = vi.fn(() => Promise.resolve('from the clipboard'));
    install({ paste, readText });
    const field = input('');
    rightClick(field);
    row('Paste').click();
    await vi.waitFor(() => expect(paste).toHaveBeenCalledTimes(1));
    expect(readText).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  it('Paste is the clipboard’s text where the host has no paste, or nothing took it', async () => {
    const paste = vi.fn(() => Promise.resolve(false));
    install({ paste, readText: () => Promise.resolve('from the clipboard') });
    rightClick(input(''));
    row('Paste').click();
    await vi.waitFor(() =>
      expect(exec()).toHaveBeenCalledWith('insertText', false, 'from the clipboard'),
    );
  });

  it('Paste says so, without interrupting, when the clipboard has no text', async () => {
    const notice = vi.fn();
    install({ readText: () => Promise.resolve(''), notice });
    rightClick(input(''));
    row('Paste').click();
    await vi.waitFor(() =>
      expect(notice).toHaveBeenCalledWith('The clipboard has no text to paste.'),
    );
  });

  it('puts the text in an input when the page will not insert it', async () => {
    install({ readText: () => Promise.resolve('abc') });
    exec().mockReturnValue(false);
    const field = input('xy');
    field.setSelectionRange(1, 1);
    rightClick(field);
    row('Paste').click();
    await vi.waitFor(() => expect(field.value).toBe('xabcy'));
  });

  it('a right-click made from the keyboard, which has no place of its own, still shows it', () => {
    install();
    rightClick(input(), { clientX: 0, clientY: 0, button: 0 });
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
  });
});

describe('the document’s text', () => {
  /** A stand-in for the editor's text, as CodeMirror draws it. */
  const documentText = () => {
    const content = make('div');
    content.className = 'cm-content';
    content.contentEditable = 'true';
    return make('p', 'A line of the document', content);
  };

  it('is the toolbar’s: a right-click the toolbar answered gets nothing more', () => {
    install();
    const line = documentText();
    line.closest('.cm-content')?.addEventListener('contextmenu', (event) => event.preventDefault());
    expect(rightClick(line).defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
  });

  it('keeps the system’s own menu for ⇧ with the right-click, which has Look Up and Services', () => {
    install();
    expect(rightClick(documentText(), { shiftKey: true }).defaultPrevented).toBe(false);
  });

  it('is no text field of the app’s: without the toolbar it has no menu of the field’s', () => {
    install();
    expect(rightClick(documentText()).defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
  });
});

describe('what a right-click decides, in one place', () => {
  const kind = (target: Element, shiftKey = false) => classifyRightClick(target, shiftKey).kind;

  it('names the document’s text, a field, and everything else', () => {
    const content = make('div');
    content.className = 'cm-content';
    expect(kind(make('p', 'text', content))).toBe('text');
    expect(kind(make('p', 'text', content), true)).toBe('system');
    expect(kind(input())).toBe('field');
    expect(kind(textarea())).toBe('field');
    expect(kind(make('button', '×'))).toBe('none');
    expect(kind(make('button', '×'), true)).toBe('none');
    expect(kind(input('', 'checkbox'))).toBe('none');
  });
});

describe('a menu a control offers', () => {
  const offering = (entries: ContextMenuEntry[], target = make('button', 'Roadmap')) => {
    target.addEventListener('contextmenu', (event) => offerContextMenu(event, entries));
    return target;
  };

  it('is drawn at the pointer with its rows, and no menu of the field’s with them', () => {
    install();
    const edit = vi.fn();
    const target = offering([
      { label: 'Edit', run: edit },
      'divider',
      { label: 'Delete', run: vi.fn() },
    ]);
    const event = rightClick(target, { clientX: 120, clientY: 90 });
    expect(event.defaultPrevented).toBe(true);
    expect(labels()).toEqual(['Edit', 'Delete']);
    expect(menu()?.style.left).toBe('120px');
    expect(menu()?.style.top).toBe('90px');
    expect(menu()?.querySelectorAll('[role="separator"]')).toHaveLength(1);
  });

  it('runs the row that is chosen, and puts the menu away', () => {
    install();
    const go = vi.fn();
    rightClick(offering([{ label: 'Go to', run: go }]));
    row('Go to').click();
    expect(go).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
  });

  it('keeps the keyboard where it was when it is used with the mouse', () => {
    install();
    const field = input();
    field.focus();
    rightClick(offering([{ label: 'Go to', run: vi.fn() }]));
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    row('Go to').dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field);
  });

  it('keeps a row that is disabled in the menu, says why, and does nothing when it is chosen', () => {
    install();
    const run = vi.fn();
    rightClick(offering([{ label: 'Delete', run, disabled: true, why: 'Others replied.' }]));
    expect(disabled('Delete')).toBe(true);
    expect(row('Delete').title).toBe('Others replied.');
    row('Delete').click();
    expect(run).not.toHaveBeenCalled();
    expect(menu()).not.toBeNull();
  });

  it('takes the place of the menu that is open', () => {
    install();
    const first = offering([{ label: 'One', run: vi.fn() }]);
    const second = offering([{ label: 'Two', run: vi.fn() }]);
    rightClick(first);
    rightClick(second);
    expect(document.querySelectorAll('.rl-context-menu')).toHaveLength(1);
    expect(labels()).toEqual(['Two']);
  });

  it('is not drawn with no rows: the offer is left, and the right-click gets no menu', () => {
    install();
    const target = offering([]);
    const event = rightClick(target);
    expect(menu()).toBeNull();
    // Not taken, so that the right-click is the app's to answer: with no menu at all.
    expect(event.defaultPrevented).toBe(true);
    expect(document.querySelectorAll('.rl-context-menu')).toHaveLength(0);
  });

  it('stays inside the window', () => {
    install();
    rightClick(offering([{ label: 'Go to', run: vi.fn() }]), { clientX: 5000, clientY: 5000 });
    expect(parseFloat(menu()?.style.left ?? '0')).toBeLessThanOrEqual(window.innerWidth);
    expect(parseFloat(menu()?.style.top ?? '0')).toBeLessThanOrEqual(window.innerHeight);
  });
});

describe('an open menu', () => {
  const open = () => {
    install();
    const target = make('button', 'Roadmap');
    // The keyboard is on the control, as a right-click leaves it (the press of the right button
    // doesn't take it away), and goes back there.
    target.focus();
    const runs = { first: vi.fn(), second: vi.fn(), third: vi.fn() };
    target.addEventListener('contextmenu', (event) =>
      offerContextMenu(event, [
        { label: 'First', run: runs.first },
        { label: 'Second', run: runs.second, disabled: true },
        { label: 'Third', run: runs.third },
      ]),
    );
    rightClick(target);
    return { target, runs };
  };

  it('goes on Escape, which no other listener on the page then sees', () => {
    open();
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    const event = key('Escape');
    document.removeEventListener('keydown', seen);
    expect(menu()).toBeNull();
    expect(event.defaultPrevented).toBe(true);
    expect(seen).not.toHaveBeenCalled();
  });

  it('goes on a press elsewhere, but not on one in itself', () => {
    open();
    row('First').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(menu()).not.toBeNull();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(menu()).toBeNull();
  });

  it('goes when the window loses the keys, when the page scrolls and when it is resized', () => {
    for (const away of [
      () => window.dispatchEvent(new Event('blur')),
      () => make('div').dispatchEvent(new Event('scroll')),
      () => window.dispatchEvent(new Event('resize')),
    ]) {
      open();
      expect(menu()).not.toBeNull();
      away();
      expect(menu()).toBeNull();
      uninstall();
    }
  });

  it('stays when what scrolls is the menu’s own', () => {
    open();
    row('First').dispatchEvent(new Event('scroll'));
    expect(menu()).not.toBeNull();
  });

  it('is moved among with the arrows, past the rows that are gray, and wraps', () => {
    const { target } = open();
    target.focus();
    key('ArrowDown');
    expect(document.activeElement).toBe(row('First'));
    key('ArrowDown');
    expect(document.activeElement).toBe(row('Third'));
    key('ArrowDown');
    expect(document.activeElement).toBe(row('First'));
    key('ArrowUp');
    expect(document.activeElement).toBe(row('Third'));
    key('Home');
    expect(document.activeElement).toBe(row('First'));
    key('End');
    expect(document.activeElement).toBe(row('Third'));
  });

  it('runs the row the keys chose on Return, and the keyboard goes back where it was', () => {
    const { target, runs } = open();
    target.focus();
    key('ArrowDown');
    key('Enter');
    expect(runs.first).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(target);
  });

  it('goes on Tab', () => {
    open();
    key('Tab');
    expect(menu()).toBeNull();
  });

  it('is gone when the app takes its listeners away', () => {
    const { target } = open();
    uninstall();
    expect(menu()).toBeNull();
    expect(rightClick(target).defaultPrevented).toBe(false);
  });
});

describe('the press of the right button', () => {
  const press = (target: Element, init: MouseEventInit = {}) => {
    const event = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button: 2,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  };

  it('on a control selects nothing: WebKit selects the word under it otherwise, as in the outline', () => {
    install();
    const entry = make('button', 'Roadmap');
    expect(press(entry).defaultPrevented).toBe(true);
  });

  it('is a Control-click’s too, on a Mac, where a click with Control is a press and a right-click', () => {
    install();
    const entry = make('button', 'Roadmap');
    const platform = vi.spyOn(navigator, 'platform', 'get');
    platform.mockReturnValue('MacIntel');
    expect(press(entry, { button: 0, ctrlKey: true }).defaultPrevented).toBe(true);
    // Elsewhere it is a click with a key held: the press is the control's own.
    platform.mockReturnValue('Win32');
    expect(press(entry, { button: 0, ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it('is left to a field, and to the document’s text, which place the caret as always', () => {
    install();
    const content = make('div');
    content.className = 'cm-content';
    expect(press(input()).defaultPrevented).toBe(false);
    expect(press(make('p', 'A line', content)).defaultPrevented).toBe(false);
  });

  it('is left alone when it is the left button’s', () => {
    install();
    expect(press(make('button', 'Roadmap'), { button: 0 }).defaultPrevented).toBe(false);
  });
});

describe('the selection through a right-click on a control', () => {
  /** What WebKit does between the press of the right button and the right-click: it selects a word. */
  const selectWordOf = (text: Node, from: number, to: number) =>
    window.getSelection()?.setBaseAndExtent(text, from, text, to);
  const selected = () => window.getSelection()?.toString();

  const press = (target: Element, init: MouseEventInit = {}) =>
    target.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, ...init }),
    );

  it('is put back where it was: the word WebKit selects under the pointer is not left selected', () => {
    install();
    const paragraph = make('p', 'Some words in a paragraph');
    const entry = make('button', 'Roadmap');
    selectWordOf(paragraph.firstChild!, 5, 10);
    expect(selected()).toBe('words');
    press(entry);
    // WebKit selects the word under the pointer, and then sends the right-click.
    selectWordOf(entry.firstChild!, 0, 7);
    expect(selected()).toBe('Roadmap');
    rightClick(entry);
    expect(selected()).toBe('words');
  });

  it('leaves no selection where there was none', () => {
    install();
    const entry = make('button', 'Roadmap');
    window.getSelection()?.removeAllRanges();
    press(entry);
    selectWordOf(entry.firstChild!, 0, 7);
    rightClick(entry);
    expect(selected()).toBe('');
  });

  it('is put back for a control that offers a menu, as for one that has none', () => {
    install();
    const paragraph = make('p', 'Some words in a paragraph');
    const entry = make('button', 'Roadmap');
    entry.addEventListener('contextmenu', (event) =>
      offerContextMenu(event, [{ label: 'Go to', run: vi.fn() }]),
    );
    selectWordOf(paragraph.firstChild!, 5, 10);
    press(entry);
    selectWordOf(entry.firstChild!, 0, 7);
    rightClick(entry);
    expect(menu()).not.toBeNull();
    expect(selected()).toBe('words');
  });

  it('is the field’s own to change, which WebKit may select a word in', () => {
    install();
    const field = input('hello world');
    field.focus();
    press(field);
    field.setSelectionRange(0, 5);
    rightClick(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 5]);
  });

  it('is not put back by a right-click that no press came before, as the context-menu key sends', () => {
    install();
    const paragraph = make('p', 'Some words in a paragraph');
    const entry = make('button', 'Roadmap');
    selectWordOf(paragraph.firstChild!, 5, 10);
    press(entry);
    // The press was long ago: this is another right-click, from the keyboard, with its own selection.
    vi.useFakeTimers();
    vi.advanceTimersByTime(5000);
    selectWordOf(paragraph.firstChild!, 0, 4);
    rightClick(entry, { timeStamp: performance.now() + 5000 } as MouseEventInit);
    vi.useRealTimers();
    expect(selected()).toBe('Some');
  });
});

describe('a misspelled word in a text field (#1627)', () => {
  /** A checker that finds `wrold` misspelled, with guesses, and the rest right. */
  const checker = (
    over: Partial<NonNullable<ContextMenuHost['spelling']>> = {},
  ): NonNullable<ContextMenuHost['spelling']> => ({
    on: () => true,
    check: vi.fn((word: string) =>
      Promise.resolve(
        word === 'wrold' ? { suggestions: ['world', 'wold', 'wild'], learnable: true } : null,
      ),
    ),
    ignore: vi.fn(),
    learn: vi.fn(),
    ...over,
  });
  /** A comment box with `text`, in which `word` is the selection, as WebKit makes it on a right-click. */
  const box = (text = 'Hello wrold there', word = 'wrold') => {
    const field = textarea(text);
    const from = text.indexOf(word);
    field.setSelectionRange(from, from + word.length);
    return field;
  };
  const shown = () => vi.waitFor(() => expect(menu()).not.toBeNull());

  it('offers the checker’s guesses, then Ignore and Learn Spelling, above the field’s own rows', async () => {
    install({ spelling: checker() });
    rightClick(box());
    await shown();
    expect(labels()).toEqual([
      'world',
      'wold',
      'wild',
      'Ignore Spelling',
      'Learn Spelling',
      'Cut',
      'Copy',
      'Paste',
      'Select All',
    ]);
  });

  it('asks the checker about the word alone, and shows the menu only once it has answered', async () => {
    const spelling = checker();
    install({ spelling });
    rightClick(box());
    expect(spelling.check).toHaveBeenCalledWith('wrold');
    expect(menu(), 'not before the answer').toBeNull();
    await shown();
  });

  it('puts the guess chosen in place of the word, in the box, which keeps the keyboard', async () => {
    install({ spelling: checker() });
    const field = box();
    rightClick(field);
    await shown();
    exec().mockReturnValue(false);
    row('world').click();
    expect(field.value).toBe('Hello world there');
    expect(document.activeElement).toBe(field);
    expect(menu()).toBeNull();
  });

  it('inserts the guess with the page’s own command where it has one, which Undo takes back', async () => {
    install({ spelling: checker() });
    const field = box();
    rightClick(field);
    await shown();
    row('wold').click();
    expect(exec()).toHaveBeenCalledWith('insertText', false, 'wold');
  });

  it('takes a guess back with Undo, even where the page has no command to insert it with', async () => {
    install({ spelling: checker() });
    const field = box();
    rightClick(field);
    await shown();
    exec().mockReturnValue(false);
    row('world').click();
    expect(field.value).toBe('Hello world there');
    const undo = new InputEvent('beforeinput', { inputType: 'historyUndo', cancelable: true });
    field.dispatchEvent(undo);
    expect(undo.defaultPrevented).toBe(true);
    expect(field.value).toBe('Hello wrold there');
    // Once only: the next Undo is the page's.
    const again = new InputEvent('beforeinput', { inputType: 'historyUndo', cancelable: true });
    field.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it('leaves Undo to the page once something else was typed after the guess', async () => {
    install({ spelling: checker() });
    const field = box();
    rightClick(field);
    await shown();
    exec().mockReturnValue(false);
    row('world').click();
    field.value += '!';
    const undo = new InputEvent('beforeinput', { inputType: 'historyUndo', cancelable: true });
    field.dispatchEvent(undo);
    expect(undo.defaultPrevented).toBe(false);
    expect(field.value).toBe('Hello world there!');
  });

  it('asks about the word without the apostrophes and hyphens at its edges', async () => {
    const spelling = checker();
    install({ spelling });
    const field = textarea("Hello wrold' there");
    field.setSelectionRange(6, 6);
    rightClick(field);
    await shown();
    expect(spelling.check).toHaveBeenCalledWith('wrold');
    expect(labels()[0]).toBe('world');
  });

  it('ignores the word, or learns it, as the document’s own menu does', async () => {
    const spelling = checker();
    install({ spelling });
    rightClick(box());
    await shown();
    row('Ignore Spelling').click();
    expect(spelling.ignore).toHaveBeenCalledWith('wrold');
    rightClick(box());
    await shown();
    row('Learn Spelling').click();
    expect(spelling.learn).toHaveBeenCalledWith('wrold');
  });

  it('offers no Learn Spelling where the checker cannot learn a word', async () => {
    install({
      spelling: checker({
        check: () => Promise.resolve({ suggestions: ['world'], learnable: false }),
      }),
    });
    rightClick(box());
    await shown();
    expect(labels()).toEqual(['world', 'Ignore Spelling', 'Cut', 'Copy', 'Paste', 'Select All']);
  });

  it('says there are no guesses, in gray, where the checker has none', async () => {
    install({
      spelling: checker({
        check: () => Promise.resolve({ suggestions: [], learnable: true }),
      }),
    });
    rightClick(box());
    await shown();
    // As the document's own menu says it.
    expect(labels().slice(0, 3)).toEqual(['No Guesses Found', 'Ignore Spelling', 'Learn Spelling']);
    expect(disabled('No Guesses Found')).toBe(true);
  });

  it('has only the field’s rows for a word that is right, or a selection of more than a word', async () => {
    const spelling = checker();
    install({ spelling });
    rightClick(box('Hello world there', 'world'));
    await shown();
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
    document.body.replaceChildren();
    rightClick(box('Hello wrold there', 'Hello wrold'));
    await shown();
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
    expect(spelling.check).not.toHaveBeenCalledWith('Hello wrold');
  });

  it('asks nothing of a field that does not spell-check, or while the preference is off', async () => {
    const spelling = checker();
    install({ spelling });
    const plain = box();
    plain.spellcheck = false;
    rightClick(plain);
    await shown();
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
    expect(spelling.check).not.toHaveBeenCalled();
    uninstall();
    document.body.replaceChildren();
    const off = checker({ on: () => false });
    install({ spelling: off });
    rightClick(box());
    await shown();
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
    expect(off.check).not.toHaveBeenCalled();
  });

  it('shows the menu without guesses when the checker is slow or fails, and never waits long', async () => {
    vi.useFakeTimers();
    install({ spelling: checker({ check: () => new Promise(() => {}) }) });
    rightClick(box());
    expect(menu()).toBeNull();
    await vi.advanceTimersByTimeAsync(600);
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
    vi.useRealTimers();
  });

  it('shows the menu of the latest right-click only, whichever answer comes last', async () => {
    let answer: (verdict: { suggestions: string[]; learnable: boolean }) => void = () => {};
    install({
      spelling: checker({
        check: () => new Promise((resolve) => (answer = resolve)),
      }),
    });
    rightClick(box());
    // Another right-click, on a word that is right, shows at once; the first answer then comes.
    uninstall();
    document.body.replaceChildren();
    install({ spelling: checker() });
    rightClick(box('Fine words here', 'words'));
    await shown();
    answer({ suggestions: ['world'], learnable: true });
    await Promise.resolve();
    expect(labels()).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
  });
});
