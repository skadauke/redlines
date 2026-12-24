// @vitest-environment happy-dom
// Plain is the file's own text (#2356): no command runs there but the few that read it or leave it.
// Every command the app registers (the formatting, tables, emoji, review and the desktop plugins, and
// the editor's own picture commands, as main.ts sets them up) is walked in Plain, Track Changes on
// and off, at a caret in each kind of block, by the registry, by its key and as the menus and the
// palette read it. A command that isn't in the list below and is lit, or changes the document, fails.
// So do Accept All Changes and Stop Tracking, and the review bar left open from Redlines.

import { runScopeHandlers } from '@codemirror/view';
import { createEditor, type Author, type Editor, IN_PLAIN } from '@redlines/editor';
import { createEmoji } from '@redlines/emoji';
import { createFormatting } from '@redlines/formatting';
import { createReview, type ReviewController } from '@redlines/review';
import { createTables } from '@redlines/tables';
import { afterEach, describe, expect, it } from 'vitest';
import { activatePlugins, DESKTOP_PLUGINS } from './plugins.ts';

const author: Author = { handle: 'ada', name: 'Ada Lovelace' };

/** The commands that may run in Plain: they read the text, or leave Plain. Nothing else. */
const ALLOWED = [
  'find.next',
  'find.open',
  'find.previous',
  'find.replace',
  'find.useSelection',
  'outline.focus',
  'review.next',
  'review.previous',
  'review.start',
];

const DOC = [
  '# The lantern keeper',
  '',
  'Cotton wicks <!--ins k3x9-->and oil<!--/k3x9--> for the harbor office.',
  '',
  '- one item',
  '- two items',
  '',
  '> A quote.',
  '',
  '| Item | Count |',
  '| ---- | ----- |',
  '| Cotton wicks | 40 |',
  '| Lamp oil | 12 |',
  '',
  '![the harbor](harbor.png){width=200}',
  '',
  '<h2>An HTML heading</h2>',
  '',
  '<ul>',
  '<li>an HTML item</li>',
  '</ul>',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-10-31T09:30Z}',
  '-->',
  '',
].join('\n');

/** Where the caret is put: in each kind of block the commands act on. */
const PLACES = [
  'lantern',
  'harbor office',
  'and oil',
  'one item',
  'A quote',
  'Cotton wicks |',
  'Lamp oil',
  'the harbor]',
  'An HTML heading',
  'an HTML item',
];

interface App {
  editor: Editor;
  review: ReviewController;
  stop: () => void;
}
const apps: App[] = [];

/** The editor with the plugins main.ts gives it, in its order, and the picture commands it has. */
function mount(tracking: boolean): App {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: DOC,
    author,
    tracking,
    openImage: () => {},
    cropImage: (src) => Promise.resolve(src),
  });
  const offs = [
    createFormatting(editor, { author, notice: () => {} }),
    createTables(editor),
    createEmoji(editor),
  ];
  const review = createReview(editor, { author });
  const removePlugins = activatePlugins(editor, {}, DESKTOP_PLUGINS, { author });
  const app = {
    editor,
    review,
    stop: () => {
      removePlugins();
      review.destroy();
      for (const off of offs) off();
      editor.destroy();
    },
  };
  apps.push(app);
  return app;
}

afterEach(() => {
  for (const app of apps.splice(0)) app.stop();
  document.body.replaceChildren();
});

function caretIn(editor: Editor, text: string): void {
  const at = editor.getDoc().indexOf(text);
  expect(at, text).toBeGreaterThanOrEqual(0);
  editor.view.dispatch({ selection: { anchor: at + 1, head: at + text.length - 1 } });
}

/** The platform's ⌘: CodeMirror's Mod. */
const MOD = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

/** A key pressed through the editor's keymaps, as a keyboard would. */
function press(editor: Editor, key: string, mods: KeyboardEventInit = {}): void {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods });
  runScopeHandlers(editor.view, event, 'editor');
}

describe('Plain is the file’s own text (#2356)', () => {
  for (const tracking of [false, true]) {
    const named = `Track Changes ${tracking ? 'on' : 'off'}`;

    it(`grays every command but the few that read the text, ${named}`, () => {
      const { editor } = mount(tracking);
      editor.setViewMode('raw');
      const ids = editor.commands.list().map(({ id }) => id);
      // The walk sees the commands of every menu: a door that is missing here is missing below.
      for (const prefix of ['format.', 'block.', 'table.', 'image.', 'change.', 'comment.']) {
        expect(
          ids.some((id) => id.startsWith(prefix)),
          prefix,
        ).toBe(true);
      }
      for (const place of PLACES) {
        caretIn(editor, place);
        const ui = editor.getUiState();
        const lit = ui.enabledCommands.filter((id) => !ALLOWED.includes(id));
        expect([place, lit]).toEqual([place, []]);
        for (const id of ids) {
          if (ALLOWED.includes(id)) continue;
          expect([place, id, ui.disabledReasons[id]]).toEqual([place, id, IN_PLAIN]);
        }
        // What Accept All Changes and Stop Tracking reads, and what it does.
        expect(ui.canAcceptAll, place).toBe(false);
      }
    });

    it(`goes to the next and the previous change, in the menu and the palette, ${named}`, () => {
      const { editor } = mount(tracking);
      editor.setViewMode('raw');
      for (const place of PLACES) {
        caretIn(editor, place);
        const ui = editor.getUiState();
        // The menu bar's rows read `enabledCommands`; the palette's, the reason a command is off.
        for (const id of ['review.next', 'review.previous', 'review.start']) {
          expect([place, id, ui.enabledCommands.includes(id)]).toEqual([place, id, true]);
          expect([place, id, ui.disabledReasons[id]]).toEqual([place, id, undefined]);
        }
      }
    });

    it(`runs none of them, by the registry or by its key, ${named}`, () => {
      const { editor } = mount(tracking);
      editor.setViewMode('raw');
      for (const place of PLACES) {
        for (const command of editor.commands.list()) {
          if (ALLOWED.includes(command.id)) continue;
          caretIn(editor, place);
          expect([place, command.id, editor.commands.run(command.id)]).toEqual([
            place,
            command.id,
            false,
          ]);
          expect([place, command.id, editor.getDoc() === DOC]).toEqual([place, command.id, true]);
        }
      }
      expect(editor.acceptAllAndStopTracking()).toBe(false);
      expect(editor.getDoc()).toBe(DOC);
      // The keys: formatting, blocks, and a table's moves, in a cell and in text.
      for (const place of PLACES) {
        for (const [key, mods] of [
          ['b', { mod: true }],
          ['i', { mod: true }],
          ['2', { mod: true, altKey: true }],
          [']', { mod: true }],
          ['[', { mod: true }],
          ['ArrowUp', { mod: true, altKey: true }],
          ['ArrowDown', { mod: true, altKey: true }],
          ['ArrowLeft', { mod: true, altKey: true }],
          ['ArrowRight', { mod: true, altKey: true }],
          ['Backspace', { mod: true, shiftKey: true }],
        ] as const) {
          caretIn(editor, place);
          const { mod, ...rest } = mods;
          press(editor, key, { ...rest, ...(mod ? MOD : {}) });
          expect([place, key, mods, editor.getDoc() === DOC]).toEqual([place, key, mods, true]);
        }
      }
    });
  }

  it('closes the review bar that was open in Redlines, whose keys then decide nothing', () => {
    const { editor, review } = mount(false);
    editor.setViewMode('redlines');
    review.startReview();
    expect(review.isBarOpen()).toBe(true);
    const panel = document.querySelector<HTMLElement>('.rl-review-panel');
    editor.setViewMode('raw');
    expect(review.isBarOpen()).toBe(false);
    expect(document.querySelector('.rl-review-panel')).toBeNull();
    // A key that reaches the old panel all the same decides nothing.
    for (const key of ['a', 'r']) {
      panel?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
    expect(editor.getDoc()).toBe(DOC);
    // Back in Redlines the review starts again, and decides.
    editor.setViewMode('redlines');
    review.startReview();
    expect(review.isBarOpen()).toBe(true);
  });

  it('⌘↩ in an item writes a line into the file and holds nothing open (#2431)', () => {
    const { editor } = mount(false);
    editor.setViewMode('raw');
    const line = '- one item';
    editor.view.dispatch({ selection: { anchor: editor.getDoc().indexOf(line) + 4 } });
    press(editor, 'Enter', MOD);
    const at = DOC.indexOf(line) + line.length;
    // CodeMirror's own line below: what is on the screen is the file.
    expect(editor.getDoc()).toBe(`${DOC.slice(0, at)}\n${DOC.slice(at)}`);
    expect(editor.view.state.doc.toString()).toBe(editor.getDoc());
  });

  it('runs them again in Redlines', () => {
    const { editor } = mount(false);
    editor.setViewMode('raw');
    editor.setViewMode('redlines');
    caretIn(editor, 'Lamp oil');
    expect(editor.getUiState().enabledCommands).toContain('table.insertRowBelow');
    // The same keys reach their commands outside Plain: a row in Plain that changes nothing tells.
    press(editor, 'ArrowDown', { ...MOD, altKey: true });
    expect(editor.getDoc()).not.toBe(DOC);
    // With only a caret, Accept All takes every change of the document.
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(editor.getUiState().canAcceptAll).toBe(true);
  });
});
