// @vitest-environment happy-dom
import { forceParsing, syntaxTree } from '@codemirror/language';
import { Prec } from '@codemirror/state';
import { keymap, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEditor,
  type Editor,
  type EditorCommand,
  type EditorOptions,
  type EditorUiState,
} from './index.ts';

const mac = /Mac/.test(navigator.platform);

const mounted: { destroy(): void }[] = [];

function mount(options: Partial<EditorOptions> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: 'One two.\n',
    author: { handle: 'ada', name: 'Ada Lovelace' },
    ...options,
  });
  mounted.push(editor, { destroy: () => parent.remove() });
  return editor;
}

/** Adds an element to the page, and takes it out again after the test. */
function added<T extends HTMLElement>(element: T): T {
  document.body.append(element);
  mounted.push({ destroy: () => element.remove() });
  return element;
}

const command = (overrides: Partial<EditorCommand> = {}): EditorCommand => ({
  id: 'format.bold',
  title: 'Bold',
  run: () => true,
  ...overrides,
});

/** Presses a key in the editor, as the browser does. `Mod` is Cmd on a Mac and Ctrl elsewhere. */
function press(editor: Editor, key: string): KeyboardEvent {
  const parts = key.split('-');
  const event = new KeyboardEvent('keydown', {
    key: parts.pop(),
    ctrlKey: parts.includes('Mod') && !mac,
    metaKey: parts.includes('Mod') && mac,
    bubbles: true,
    cancelable: true,
  });
  editor.view.contentDOM.dispatchEvent(event);
  return event;
}

const caretAt = (editor: Editor, anchor: number) => editor.view.dispatch({ selection: { anchor } });

afterEach(() => {
  for (const item of mounted.splice(0)) item.destroy();
});

describe('shortcuts', () => {
  it('binds a shortcut and runs once', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ shortcut: 'Mod-b', run })]);

    const event = press(editor, 'Mod-b');
    expect(run).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith(editor);
    expect(event.defaultPrevented).toBe(true);
  });

  it('stays registered when another document opens', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ shortcut: 'Mod-b', run })]);

    editor.setDoc('Another document.\n');
    press(editor, 'Mod-b');
    expect(run).toHaveBeenCalledOnce();
    expect(editor.commands.list().map(({ id }) => id)).toEqual(['format.bold']);
  });

  it('keeps the key from the browser and the menu bar when the command did nothing', () => {
    // WebKit would make the text bold itself, and a key the page leaves alone goes on to the menu
    // bar, whose item would run the command a second time.
    const editor = mount();
    const run = vi.fn(() => false);
    editor.commands.register([command({ shortcut: 'Mod-b', run })]);

    expect(press(editor, 'Mod-b').defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledOnce();
  });

  it('leaves other keys alone, and a command without a shortcut has no key', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ run })]);
    expect(press(editor, 'Mod-b').defaultPrevented).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('does not run a disabled command', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([
      command({ shortcut: 'Mod-b', run, disabledReason: () => 'Not here.' }),
    ]);
    press(editor, 'Mod-b');
    expect(run).not.toHaveBeenCalled();
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('the person’s own keys', () => {
  /** Keys that start from `own` and can be changed, as the app's shortcut book does. */
  function keysOf(own: Record<string, string | undefined>) {
    const listeners = new Set<() => void>();
    return {
      keys: {
        keyOf: (id: string, fallback: string | undefined) => (id in own ? own[id] : fallback),
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => void listeners.delete(listener);
        },
      },
      change(next: Record<string, string | undefined>) {
        for (const id of Object.keys(own)) delete own[id];
        Object.assign(own, next);
        for (const listener of listeners) listener();
      },
    };
  }

  it('runs a command by the key it was given, not the one it came with, at once', () => {
    const own = keysOf({});
    const editor = mount({ commandKeys: own.keys });
    const run = vi.fn(() => true);
    editor.commands.register([command({ shortcut: 'Mod-b', run })]);

    own.change({ 'format.bold': 'Mod-j' });
    expect(press(editor, 'Mod-b').defaultPrevented).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(press(editor, 'Mod-j').defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledOnce();
  });

  it('gives a command with no key one, and takes a cleared key away', () => {
    const own = keysOf({});
    const editor = mount({ commandKeys: own.keys });
    const run = vi.fn(() => true);
    editor.commands.register([command({ run }), command({ id: 'other', shortcut: 'Mod-k' })]);

    own.change({ 'format.bold': 'Mod-j', other: undefined });
    press(editor, 'Mod-j');
    expect(run).toHaveBeenCalledOnce();
    expect(press(editor, 'Mod-k').defaultPrevented).toBe(false);
  });

  it('lists a command with the key it has now, and the one it came with', () => {
    const own = keysOf({ 'format.bold': 'Mod-j' });
    const editor = mount({ commandKeys: own.keys });
    editor.commands.register([command({ shortcut: 'Mod-b' })]);
    expect(editor.commands.list()[0]).toMatchObject({
      shortcut: 'Mod-j',
      defaultShortcut: 'Mod-b',
    });
    own.change({});
    expect(editor.commands.list()[0]?.shortcut).toBe('Mod-b');
    expect(editor.commands.list()[0]?.defaultShortcut).toBeUndefined();
  });
});

describe('keys the core binds too', () => {
  // CodeMirror's default keymap has these, and the formatting commands need them.
  const doc = '  One two.\n\nThree.\n';
  const outcomes: Partial<EditorCommand>[] = [
    { run: () => true },
    { run: () => false },
    { run: () => true, disabledReason: () => 'Not here.' },
  ];

  it.each(['Mod-i', 'Mod-]', 'Mod-['])('%s belongs to the command, whatever it does', (key) => {
    for (const outcome of outcomes) {
      const editor = mount({ doc });
      const run = vi.fn(outcome.run);
      editor.commands.register([command({ ...outcome, shortcut: key, run })]);
      caretAt(editor, 5);

      expect(press(editor, key).defaultPrevented).toBe(true);
      expect(run).toHaveBeenCalledTimes(outcome.disabledReason ? 0 : 1);
      expect(editor.getDoc()).toBe(doc);
      expect(editor.view.state.selection.main).toMatchObject({ anchor: 5, head: 5 });
    }
  });

  it('gives the key back when the command is taken out', () => {
    const editor = mount({ doc });
    const remove = editor.commands.register([command({ shortcut: 'Mod-]' })]);
    remove();
    press(editor, 'Mod-]');
    expect(editor.getDoc()).not.toBe(doc);
  });
});

describe('registering', () => {
  it('lists commands in the order they were registered', () => {
    const editor = mount();
    editor.commands.register([command({ id: 'a' }), command({ id: 'b' })]);
    editor.commands.register([command({ id: 'c' })]);
    expect(editor.commands.list().map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('takes commands and their keys out again', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    const remove = editor.commands.register([
      command({ shortcut: 'Mod-b', run, isActive: () => true }),
    ]);
    const stays = command({ id: 'stays' });
    editor.commands.register([stays]);

    remove();
    expect(editor.commands.list()).toEqual([stays]);
    expect(editor.getUiState().activeCommands).toEqual([]);
    expect(editor.getUiState().enabledCommands).toEqual(['stays']);
    expect(press(editor, 'Mod-b').defaultPrevented).toBe(false);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(run).not.toHaveBeenCalled();

    // Taking them out again does nothing, also once the id is in use again.
    editor.commands.register([command({ shortcut: 'Mod-b', run })]);
    remove();
    press(editor, 'Mod-b');
    expect(run).toHaveBeenCalledOnce();
  });

  it('refuses an id that is taken, and registers none of that batch', () => {
    const editor = mount();
    editor.commands.register([command()]);
    expect(() => editor.commands.register([command({ id: 'new' }), command()])).toThrow(
      'format.bold',
    );
    expect(() => editor.commands.register([command({ id: 'x' }), command({ id: 'x' })])).toThrow(
      'x',
    );
    expect(editor.commands.list().map(({ id }) => id)).toEqual(['format.bold']);
  });
});

describe('shortcuts CodeMirror can’t read', () => {
  it('refuses a mistyped modifier, and registers none of that batch', () => {
    const editor = mount();
    expect(() =>
      editor.commands.register([command({ id: 'new' }), command({ shortcut: 'Cmnd-b' })]),
    ).toThrow('Cmnd');
    expect(editor.commands.list()).toEqual([]);
  });

  it('keeps the keyboard working after refusing one', () => {
    const editor = mount();
    expect(() => editor.commands.register([command({ shortcut: 'Cmnd-b' })])).toThrow();
    caretAt(editor, 0);
    expect(press(editor, 'ArrowRight').defaultPrevented).toBe(true);
    expect(editor.view.state.selection.main.head).toBe(1);
  });

  it('takes every notation CodeMirror reads', () => {
    const editor = mount();
    const shortcuts = [
      'Mod-b',
      'Ctrl-`',
      'Ctrl-Shift-`',
      'Mod-\\',
      'Mod-0',
      'Mod-Alt-q',
      'Mod-]',
      'Mod-[',
      'Mod-Shift-g',
      'Mod--',
      'Mod-=',
      'Cmd-Enter',
      'Meta-ArrowUp',
      'Control-Alt-x',
      'c-a-s-m-k',
      'SHIFT-mod-F1',
    ];
    editor.commands.register(
      shortcuts.map((shortcut) => command({ id: shortcut, shortcut, run: () => true })),
    );
    // CodeMirror builds its keymaps at the first key press, and throws there on what it can't read.
    expect(press(editor, 'ArrowRight').defaultPrevented).toBe(true);
    expect(press(editor, 'Mod-b').defaultPrevented).toBe(true);
  });
});

describe('the ui state', () => {
  it('reports active commands on a selection change', () => {
    const reports: EditorUiState[] = [];
    const editor = mount({ onUiState: (state) => reports.push(state) });
    editor.commands.register([
      command({ isActive: (state) => state.selection.main.head >= 4 }),
      command({ id: 'never', isActive: () => false }),
      command({ id: 'no-check' }),
    ]);
    expect(editor.getUiState().activeCommands).toEqual([]);

    caretAt(editor, 5);
    expect(reports.at(-1)?.activeCommands).toEqual(['format.bold']);
    expect(editor.getUiState().activeCommands).toEqual(['format.bold']);

    // Nothing to tell: the same command is still active.
    const told = reports.length;
    caretAt(editor, 6);
    expect(reports.length).toBe(told);

    caretAt(editor, 1);
    expect(reports.at(-1)?.activeCommands).toEqual([]);
  });

  it('reports enabled commands on a document change', () => {
    const reports: EditorUiState[] = [];
    const editor = mount({ onUiState: (state) => reports.push(state) });
    editor.commands.register([
      command({
        disabledReason: (state) => (state.doc.length > 20 ? undefined : 'Too short.'),
      }),
      command({ id: 'always' }),
    ]);
    expect(editor.getUiState().enabledCommands).toEqual(['always']);

    editor.view.dispatch({ changes: { from: 0, insert: 'A longer document. ' } });
    expect(reports.at(-1)?.enabledCommands).toEqual(['format.bold', 'always']);
  });

  it('reports what a background parse changes', () => {
    // A check mark reads the syntax tree, and a long document is parsed a little at a time, in
    // transactions that change neither the document nor the selection.
    const reports: EditorUiState[] = [];
    const editor = mount({
      doc: 'A paragraph of text.\n\n'.repeat(5000),
      onUiState: (state) => reports.push(state),
    });
    editor.commands.register([
      command({ isActive: (state) => syntaxTree(state).length === state.doc.length }),
    ]);
    expect(editor.getUiState().activeCommands).toEqual([]);

    expect(forceParsing(editor.view, editor.view.state.doc.length, 5000)).toBe(true);
    expect(reports.at(-1)?.activeCommands).toEqual(['format.bold']);
  });

  it('reports when commands come and go, and when another document opens', () => {
    const reports: EditorUiState[] = [];
    const editor = mount({ onUiState: (state) => reports.push(state) });
    const remove = editor.commands.register([
      command({ isActive: (state) => state.doc.toString().startsWith('Bold') }),
    ]);
    expect(reports.at(-1)?.enabledCommands).toEqual(['format.bold']);

    editor.setDoc('Bold document.\n');
    expect(reports.at(-1)?.activeCommands).toEqual(['format.bold']);

    remove();
    expect(reports.at(-1)).toMatchObject({ activeCommands: [], enabledCommands: [] });
  });
});

describe('running by id', () => {
  it('runs a command and says whether it did anything', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ run }), command({ id: 'nothing', run: () => false })]);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(run).toHaveBeenCalledWith(editor);
    expect(editor.commands.run('nothing')).toBe(false);
    expect(editor.commands.run('no.such.command')).toBe(false);
  });

  it('does not run from a menu while focus is in another field', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ run })]);

    const fields = [
      added(document.createElement('textarea')),
      added(document.createElement('input')),
      added(Object.assign(document.createElement('div'), { contentEditable: 'true' })),
    ];
    for (const field of fields) {
      field.focus();
      expect(document.activeElement).toBe(field);
      expect(editor.commands.run('format.bold')).toBe(false);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('counts a text field in the editor’s frame as another field, such as a comment box', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ run })]);

    const box = document.createElement('textarea');
    editor.view.dom.append(box);
    box.focus();
    expect(document.activeElement).toBe(box);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs from a menu while focus is in another field when the command says it can', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ run, runsInFields: true }), command({ id: 'other' })]);

    const field = added(document.createElement('input'));
    field.focus();
    expect(document.activeElement).toBe(field);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(editor.commands.run('other')).toBe(false);
  });

  it('runs from a menu with focus in the editor, on a button or nowhere', () => {
    const editor = mount();
    const run = vi.fn(() => true);
    editor.commands.register([command({ run })]);

    editor.focus();
    expect(editor.commands.run('format.bold')).toBe(true);

    const button = added(document.createElement('button'));
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(editor.commands.run('format.bold')).toBe(true);

    const checkbox = added(Object.assign(document.createElement('input'), { type: 'checkbox' }));
    checkbox.focus();
    expect(document.activeElement).toBe(checkbox);
    expect(editor.commands.run('format.bold')).toBe(true);

    checkbox.blur();
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(run).toHaveBeenCalledTimes(4);
  });
});

describe('the commands’ keymap', () => {
  it('comes before a keymap that a plugin added earlier, at the highest precedence too', () => {
    const editor = mount();
    const seen: string[] = [];
    editor.addExtension(
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-j',
            run: () => {
              seen.push('plugin');
              return true;
            },
          },
        ]),
      ),
    );
    editor.commands.register([
      {
        id: 'x.mine',
        title: 'Mine',
        shortcut: 'Mod-j',
        run: () => {
          seen.push('command');
          return true;
        },
      },
    ]);
    press(editor, 'Mod-j');
    expect(seen).toEqual(['command']);
  });
});

describe('a key that falls through', () => {
  it('goes on to the next binding when the command is disabled, and is the command’s when it runs', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc: 'One.', author: { handle: 'ada', name: 'Ada' } });
    let enabled = false;
    let ran = 0;
    const seen: string[] = [];
    editor.addExtension(
      keymap.of([
        {
          key: 'Mod-j',
          run: () => {
            seen.push('core');
            return true;
          },
        },
      ]),
    );
    editor.commands.register([
      {
        id: 'x.fall',
        title: 'Fall',
        shortcut: 'Mod-j',
        keyFallsThrough: true,
        disabledReason: () => (enabled ? undefined : 'Not now.'),
        run: () => {
          ran++;
          return true;
        },
      },
    ]);
    const press = () =>
      runScopeHandlers(
        editor.view,
        new KeyboardEvent('keydown', { key: 'j', ctrlKey: !mac, metaKey: mac, bubbles: true }),
        'editor',
      );
    press();
    expect(seen).toEqual(['core']);
    expect(ran).toBe(0);
    enabled = true;
    press();
    expect(ran).toBe(1);
    expect(seen).toEqual(['core']);
    editor.destroy();
    parent.remove();
  });
});

describe('a command whose title reads the state', () => {
  it('is reported in the UI state when it changes, and a plain title is not', () => {
    const seen: EditorUiState[] = [];
    const editor = mount({ doc: 'One two.\n', onUiState: (ui) => seen.push(ui) });
    editor.commands.register([
      command({
        id: 'x.count',
        title: (state) => `Count ${state.selection.main.to - state.selection.main.from}`,
      }),
      command({ id: 'x.plain', title: 'Plain' }),
    ]);
    expect(editor.getUiState().commandTitles).toEqual({ 'x.count': 'Count 0' });
    editor.view.dispatch({ selection: { anchor: 0, head: 3 } });
    expect(editor.getUiState().commandTitles).toEqual({ 'x.count': 'Count 3' });
    expect(seen.at(-1)?.commandTitles).toEqual({ 'x.count': 'Count 3' });
  });
});

describe('baseTitle', () => {
  it('works for the row commands, on a state with none of the editor’s fields', async () => {
    const { baseTitle, rowTitles } = await import('./index.ts');
    for (const [title, expected] of [
      [rowTitles.insertAbove, 'Insert Row Above'],
      [rowTitles.delete, 'Delete Row'],
      [rowTitles.moveDown, 'Move Row Down'],
    ] as const) {
      expect(baseTitle({ id: 'x', title, run: () => true })).toBe(expected);
    }
  });
});

describe('a command that can say why it is disabled', () => {
  const unlessLong = (state: { doc: { length: number } }) =>
    state.doc.length > 4 ? 'The document is too long.' : undefined;

  it('is in disabledReasons while it is disabled, and in enabledCommands when it is not', () => {
    const seen: EditorUiState[] = [];
    const editor = mount({ doc: 'One.', onUiState: (ui) => seen.push(ui) });
    editor.commands.register([
      command({ id: 'x.long', disabledReason: unlessLong }),
      command({ id: 'x.always' }),
    ]);
    expect(editor.getUiState().disabledReasons).toEqual({});
    expect(editor.getUiState().enabledCommands).toEqual(['x.long', 'x.always']);
    editor.view.dispatch({ changes: { from: 4, insert: ' Two three.' } });
    expect(editor.getUiState().disabledReasons).toEqual({ 'x.long': 'The document is too long.' });
    expect(editor.getUiState().enabledCommands).toEqual(['x.always']);
    // The host is told when only a reason changed.
    expect(seen.at(-1)?.disabledReasons).toEqual({ 'x.long': 'The document is too long.' });
  });

  it('says its reason from its key, and never runs', () => {
    const notices: string[] = [];
    const run = vi.fn(() => true);
    const editor = mount({ doc: 'One two three.', onNotice: (m) => notices.push(m) });
    editor.commands.register([command({ shortcut: 'Mod-b', run, disabledReason: unlessLong })]);
    expect(press(editor, 'Mod-b').defaultPrevented).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(notices).toEqual(['The document is too long.']);
    // And from a menu or a toolbar button that runs it by id.
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(notices).toEqual(['The document is too long.', 'The document is too long.']);
  });

  it('says nothing from a key that goes on to the core when the command is disabled', () => {
    const notices: string[] = [];
    const editor = mount({ doc: 'One two three.', onNotice: (m) => notices.push(m) });
    editor.commands.register([
      command({ shortcut: 'Mod-b', keyFallsThrough: true, disabledReason: unlessLong }),
    ]);
    press(editor, 'Mod-b');
    expect(notices).toEqual([]);
  });

  it('leaves a key to the next binding, in silence, where it is not the command’s (#1884)', () => {
    const notices: string[] = [];
    const editor = mount({ doc: 'One two.', onNotice: (m) => notices.push(m) });
    const picture = vi.fn(() => true);
    const link = vi.fn(() => true);
    editor.commands.register([
      command({
        id: 'image.crop',
        shortcut: 'Mod-k',
        keyWhere: (state) => !state.selection.main.empty,
        disabledReason: () => 'No picture.',
        run: picture,
      }),
      command({ id: 'format.link', shortcut: 'Mod-k', run: link }),
    ]);
    caretAt(editor, 2);
    press(editor, 'Mod-k');
    expect([picture.mock.calls.length, link.mock.calls.length]).toEqual([0, 1]);
    expect(notices).toEqual([]);
    // Where the key is the command's, it is the command's, disabled or not.
    editor.view.dispatch({ selection: { anchor: 0, head: 3 } });
    press(editor, 'Mod-k');
    expect([picture.mock.calls.length, link.mock.calls.length]).toEqual([0, 1]);
    expect(notices).toEqual(['No picture.']);
  });

  it('runs a command that has no reason', () => {
    const notices: string[] = [];
    const run = vi.fn(() => true);
    const editor = mount({ doc: 'One.', onNotice: (m) => notices.push(m) });
    editor.commands.register([command({ shortcut: 'Mod-b', run, disabledReason: unlessLong })]);
    press(editor, 'Mod-b');
    expect(run).toHaveBeenCalledTimes(1);
    expect(notices).toEqual([]);
  });
});
