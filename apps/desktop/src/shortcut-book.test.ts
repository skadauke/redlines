import type { EditorCommand } from '@redlines/editor';
import { describe, expect, it, vi } from 'vitest';
import type { ActionRow, MenuModel } from './menu-model.ts';
import { createShortcutBook, shortcutEntries } from './shortcut-book.ts';

const row = (id: string, accelerator?: string): ActionRow => ({
  id,
  text: id.split('/').pop() ?? id,
  action: () => {},
  ...(accelerator ? { accelerator } : {}),
});

const model: MenuModel = {
  menus: [
    {
      title: 'File',
      rows: [row('File/Save', 'CmdOrCtrl+S'), row('File/Rename')],
    },
    {
      title: 'Redlines',
      rows: [row('Redlines/Quit Redlines', 'CmdOrCtrl+Q'), row('command:italic', 'CmdOrCtrl+I')],
    },
  ],
};

function bookOf(initial = {}) {
  const save = vi.fn();
  const book = createShortcutBook(initial, save);
  book.setEntries(shortcutEntries(model));
  return { book, save };
}

describe('shortcutEntries', () => {
  it('lists the commands with a key and no menu row after the menus, a picture’s under Image (#1884)', () => {
    const command = (id: string, title: string, shortcut?: string): EditorCommand => ({
      id,
      title,
      ...(shortcut ? { shortcut } : {}),
      run: () => true,
    });
    const commands = [
      command('italic', 'Italic', 'Mod-i'),
      command('image.align.center', 'Align Image Center', 'Mod-e'),
      command('image.size.bigger', 'Bigger Image', 'Mod-Shift-.'),
      command('image.altText', 'Edit Image Alt Text…', 'Ctrl-Meta-a'),
      command('image.size.original', 'Original Image Size'),
      // A key the person changed: the pane's default is the one it came with.
      { ...command('image.crop', 'Crop Image…', 'Mod-Alt-k'), defaultShortcut: 'Mod-k' },
    ];
    const entries = shortcutEntries(model, commands);
    // italic has its row in the menus already: it is listed once, there.
    expect(entries.filter(({ id }) => id === 'command:italic')).toHaveLength(1);
    expect(entries.slice(4)).toEqual([
      {
        id: 'command:image.align.center',
        menu: 'Image',
        title: 'Align Image Center',
        default: 'Mod-e',
      },
      {
        id: 'command:image.size.bigger',
        menu: 'Image',
        title: 'Bigger Image',
        default: 'Shift-Mod-.',
      },
      {
        id: 'command:image.altText',
        menu: 'Image',
        title: 'Edit Image Alt Text…',
        default: 'Ctrl-Mod-a',
      },
      { id: 'command:image.crop', menu: 'Image', title: 'Crop Image…', default: 'Mod-k' },
    ]);
  });

  it('gives a listed picture command the key the person chose, for the editor', () => {
    const save = vi.fn();
    const book = createShortcutBook({}, save);
    book.setEntries(
      shortcutEntries(model, [
        {
          id: 'image.align.center',
          title: 'Align Image Center',
          shortcut: 'Mod-e',
          run: () => true,
        },
      ]),
    );
    expect(book.keyOf('command:image.align.center')).toBe('Mod-e');
    book.assign('command:image.align.center', 'Mod-Alt-e');
    expect(book.commandKeys.keyOf('image.align.center', 'Mod-e')).toBe('Alt-Mod-e');
    expect(save).toHaveBeenCalled();
  });

  it('lists every row of the menus, with its default key', () => {
    expect(shortcutEntries(model).map(({ id, default: key }) => [id, key])).toEqual([
      ['File/Save', 'Mod-s'],
      ['File/Rename', null],
      ['Redlines/Quit Redlines', 'Mod-q'],
      ['command:italic', 'Mod-i'],
    ]);
  });

  it('locks Quit', () => {
    expect(shortcutEntries(model).find(({ id }) => id.includes('Quit'))?.locked).toBe(true);
  });
});

describe('the shortcut book', () => {
  it('gives a menu row the person’s key over its own, and a cleared key none', () => {
    const { book, save } = bookOf();
    const save1 = model.menus[0]?.rows[0] as ActionRow;
    expect(book.acceleratorOf(save1)).toBe('CmdOrCtrl+S');
    book.assign('File/Save', 'Mod-Alt-s');
    expect(book.acceleratorOf(save1)).toBe('Alt+CmdOrCtrl+S');
    expect(save).toHaveBeenLastCalledWith({ 'File/Save': 'Alt-Mod-s' });
    book.assign('File/Save', null);
    expect(book.acceleratorOf(save1)).toBeUndefined();
  });

  it('gives a registered command the person’s key, and tells the registry', () => {
    const { book } = bookOf();
    const heard = vi.fn();
    book.commandKeys.subscribe(heard);
    expect(book.commandKeys.keyOf('italic', 'Mod-i')).toBe('Mod-i');
    book.assign('command:italic', 'Mod-Alt-j');
    expect(book.commandKeys.keyOf('italic', 'Mod-i')).toBe('Alt-Mod-j');
    expect(heard).toHaveBeenCalledOnce();
    book.assign('command:italic', null);
    expect(book.commandKeys.keyOf('italic', 'Mod-i')).toBeUndefined();
  });

  it('Replace takes a key from its owner, and Reset All gives every key back', () => {
    const { book } = bookOf();
    book.assign('File/Rename', 'Mod-s');
    expect(book.keyOf('File/Save')).toBeNull();
    expect(book.keyOf('File/Rename')).toBe('Mod-s');
    book.resetAll();
    expect(book.keyOf('File/Save')).toBe('Mod-s');
    expect(book.keyOf('File/Rename')).toBeNull();
  });

  it('keeps nothing for a refused key, and says nothing changed', () => {
    const { book, save } = bookOf();
    const heard = vi.fn();
    book.subscribe(heard);
    book.assign('File/Save', 'Mod-q');
    book.assign('Redlines/Quit Redlines', 'Mod-Alt-q');
    expect(save).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
  });

  it('follows what another window kept, without keeping it again', () => {
    const { book, save } = bookOf();
    const heard = vi.fn();
    book.subscribe(heard);
    book.load({ 'File/Rename': 'Mod-Alt-r' });
    expect(book.keyOf('File/Rename')).toBe('Alt-Mod-r');
    expect(heard).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });
});

describe('Ask’s key, ⌥⌘K since #1864', () => {
  // Ask comes with ⌥⌘K: the menu row and the registry both say so.
  const askModel: MenuModel = {
    menus: [
      {
        title: 'Review',
        rows: [row('command:ask.start', 'Alt+CmdOrCtrl+K'), row('Review/Show Comments')],
      },
    ],
  };
  const ask = askModel.menus[0]?.rows[0] as ActionRow;
  function askBook(initial = {}) {
    const book = createShortcutBook(initial, vi.fn());
    book.setEntries(shortcutEntries(askModel));
    return book;
  }

  it('is ⌥⌘K for a person who never changed it, and ⌥⌘A is no one’s', () => {
    const book = askBook();
    expect(book.keyOf('command:ask.start')).toBe('Alt-Mod-k');
    expect(book.acceleratorOf(ask)).toBe('Alt+CmdOrCtrl+K');
    expect(book.commandKeys.keyOf('ask.start', 'Mod-Alt-k')).toBe('Mod-Alt-k');
    expect(book.assess('Review/Show Comments', 'Mod-Alt-a')).toEqual({ kind: 'free' });
  });

  it('stays the person’s own key when they changed it, ⌥⌘A among them', () => {
    for (const own of ['Alt-Mod-a', 'Ctrl-Mod-j', '']) {
      const book = askBook({ 'command:ask.start': own });
      expect(book.keyOf('command:ask.start')).toBe(own || null);
      expect(book.commandKeys.keyOf('ask.start', 'Mod-Alt-k')).toBe(own || undefined);
    }
  });

  it('gives way to a ⌥⌘K the person gave another command, until they give Ask a key', () => {
    const book = askBook({ 'Review/Show Comments': 'Alt-Mod-k' });
    expect(book.keyOf('Review/Show Comments')).toBe('Alt-Mod-k');
    expect(book.keyOf('command:ask.start')).toBeNull();
    expect(book.acceleratorOf(ask)).toBeUndefined();
    expect(book.commandKeys.keyOf('ask.start', 'Mod-Alt-k')).toBeUndefined();
    // Given ⌥⌘K again in Preferences, Ask takes it, as Replace does.
    book.assign('command:ask.start', 'Mod-Alt-k');
    expect(book.keyOf('command:ask.start')).toBe('Alt-Mod-k');
    expect(book.keyOf('Review/Show Comments')).toBeNull();
  });
});
