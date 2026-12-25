// @vitest-environment happy-dom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deleteCharBackward,
  deleteCharForward,
  insertNewlineAndIndent,
  selectAll,
} from '@codemirror/commands';
import { deleteMarkupBackward, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { Annotation, EditorState, Transaction } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import {
  EditError,
  accept,
  acceptAll,
  applyChanges,
  newestView,
  originalView,
  parse,
  reject,
  rejectAll,
  trackedFormat,
  type FormatOp,
} from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEditor,
  type Editor,
  type EditorOptions,
  type EditorUiState,
  redo,
  undo,
} from '../index.ts';
import { list, visibleText, withoutBlankLines } from './test-helpers.ts';

import { widenedNotice } from './intent.ts';
import { UNDO_IN_PLAIN } from '../history/index.ts';
import { contextFor, editSourceFacet, NEEDS_AUTHOR, RAW_READ_ONLY } from './typing.ts';
import { parsed } from '../test-editors.ts';

// A path rather than a URL: under happy-dom, `URL` is the DOM's class, which node:fs rejects.
const fixture = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../format/src/fixtures/launch-plan.md'),
  'utf8',
);

const ada = { handle: 'ada', name: 'Ada Lovelace' };
/** The time of every tracked edit in these tests, and how the ledger writes it. */
const NOW = new Date('2026-11-01T10:00:30Z');
const AT = '2026-11-01T10:00Z';
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const FIRST = 'bcdfghjkmnpqrstvwxz';
const REST = 'bcdfghjkmnpqrstvwxz23456789';

/** Random bytes that spell out the given ids, one after the other, for new marks. */
function randomIds(...ids: string[]): (n: number) => Uint8Array {
  const bytes = ids.flatMap((id) => [...id].map((c, i) => (i === 0 ? FIRST : REST).indexOf(c)));
  let at = 0;
  return (n) => {
    if (at + n > bytes.length) throw new Error('The test ran out of random ids');
    const chunk = Uint8Array.from(bytes.slice(at, at + n));
    at += n;
    return chunk;
  };
}

/** An editor for Ada with Track Changes on, whose new marks take `ids` in order. */
function load(doc: string, options: Partial<EditorOptions> & { ids?: string[] } = {}): Editor {
  const { ids = [], extensions = [], ...rest } = options;
  const parent = document.createElement('div');
  document.body.append(parent);
  const source = editSourceFacet.of({ now: () => NOW, random: randomIds(...ids) });
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking: true,
    ...rest,
    extensions: [source, ...extensions],
  });
  parsed(editor);
  open.push(editor);
  return editor;
}

/** A document with a ledger that gives each mark's author. */
function withLedger(body: string, marks: Record<string, string>): string {
  const entries = Object.entries(marks).map(
    ([id, by]) => `  ${id}: {by: ${by}, at: 2026-10-31T09:30Z}\n`,
  );
  return `${body}\n\n<!-- redlines\nversion: 1\nmarks:\n${entries.join('')}-->\n`;
}

/** A document with a ledger that holds Bo's thread `c3c3`. */
function withThread(body: string): string {
  const thread = '  c3c3:\n    by: bo\n    at: 2026-10-31T09:30Z\n    text: |-\n      Why?\n';
  return `${body}\n\n<!-- redlines\nversion: 1\ncomments:\n${thread}-->\n`;
}

/** The document without its ledger. */
function body(editor: Editor): string {
  const { text, ledgerRange } = editor.getParsed();
  return ledgerRange ? text.slice(0, ledgerRange.from) : text;
}

const docText = (editor: Editor) => editor.view.state.doc.toString();
const head = (editor: Editor) => editor.view.state.selection.main.head;

function caret(editor: Editor, at: number): void {
  editor.view.dispatch({ selection: { anchor: at }, userEvent: 'select' });
}

/** Types text over the selection, as the keyboard does. */
function type(editor: Editor, text: string): void {
  parsed(editor);
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });
}

const mac = /Mac/.test(navigator.platform);

/**
 * Presses a key through the editor's keymaps. `Mod` is Cmd on a Mac and Ctrl elsewhere. Enter is
 * CodeMirror's, the one line break (or the continued markup) that these tests of the tracked
 * layer are about, which Plain and the blocks the block keys leave alone still get; Return as block
 * editing makes it is the block suite's (`blocks/*-keys.test.ts`).
 */
function press(editor: Editor, key: string): boolean {
  parsed(editor);
  if (key === 'Enter') {
    return insertNewlineContinueMarkup(editor.view) || insertNewlineAndIndent(editor.view);
  }
  // Backspace and Delete after that Enter are CodeMirror's too, one character (or a line's markup)
  // at a time, as the tracked layer records them inside a block's text. At a block's edge the block
  // keys take them over: `Block-Backspace` and `Block-Delete` press those, through the keymap.
  if (key === 'Backspace')
    return deleteMarkupBackward(editor.view) || deleteCharBackward(editor.view);
  if (key === 'Delete') return deleteCharForward(editor.view);
  if (key.startsWith('Block-')) key = key.slice('Block-'.length);
  const parts = key.split('-');
  const name = parts.pop()!;
  const has = (modifier: string) => parts.includes(modifier);
  const event = new KeyboardEvent('keydown', {
    key: name,
    shiftKey: has('Shift'),
    altKey: has('Alt'),
    ctrlKey: has('Ctrl') || (has('Mod') && !mac),
    metaKey: has('Mod') && mac,
    bubbles: true,
    cancelable: true,
  });
  return runScopeHandlers(editor.view, event, 'editor');
}

describe('tracked typing', () => {
  it('typing at the end of own insertion extends it', () => {
    const doc = withLedger('One <!--ins b2b2-->two<!--/b2b2--> three.', { b2b2: 'ada' });
    const editor = load(doc);
    // After "two", inside the insertion.
    caret(editor, doc.indexOf('<!--/b2b2-->'));
    type(editor, 's');
    expect(body(editor)).toBe('One <!--ins b2b2-->twos<!--/b2b2--> three.');
    // The caret stays in the insertion, so typing on extends it.
    type(editor, '!');
    expect(body(editor)).toBe('One <!--ins b2b2-->twos!<!--/b2b2--> three.');
    // Right after the closer, the same spot to the eye.
    caret(editor, docText(editor).indexOf(' three'));
    type(editor, '?');
    expect(body(editor)).toBe('One <!--ins b2b2-->twos!?<!--/b2b2--> three.');
    expect(Object.keys(editor.getParsed().ledger.marks)).toEqual(['b2b2']);
  });

  it("typing inside another's insertion splits it", () => {
    const doc = withLedger('One <!--ins b2b2-->two words<!--/b2b2--> here.', { b2b2: 'bo' });
    const editor = load(doc, { ids: ['q4gt'] });
    caret(editor, doc.indexOf(' words'));
    type(editor, 'x');
    expect(body(editor)).toBe(
      'One <!--ins b2b2-->two<!--/b2b2--><!--ins q4gt-->x<!--/q4gt--><!--ins b2b2--> words' +
        '<!--/b2b2--> here.',
    );
    const { ledger } = editor.getParsed();
    expect(ledger.marks['q4gt']).toEqual({ by: 'ada', at: AT });
    expect(ledger.people).toEqual([ada]);
    // The caret is in the new insertion, so typing on extends it.
    type(editor, 'y');
    expect(body(editor)).toContain('<!--ins q4gt-->xy<!--/q4gt--><!--ins b2b2-->');
  });

  it('Backspace at a hidden marker deletes the visible character before it, not the marker', () => {
    const doc = withLedger('One <!--ins b2b2-->two<!--/b2b2--> three.', { b2b2: 'bo' });
    const editor = load(doc, { ids: ['q4gt'] });
    // Right after the opener: between "One " and "two" to the eye.
    caret(editor, doc.indexOf('two'));
    expect(press(editor, 'Backspace')).toBe(true);
    expect(body(editor)).toBe('One<!--del q4gt  --><!--ins b2b2-->two<!--/b2b2--> three.');
    // The caret is before the deleted space, so Backspace goes on to the left.
    expect(head(editor)).toBe(3);
    press(editor, 'Backspace');
    expect(body(editor)).toBe('On<!--del q4gt e --><!--ins b2b2-->two<!--/b2b2--> three.');
  });

  it('Delete at a hidden marker deletes the visible character after it, not the marker', () => {
    const doc = withLedger('One <!--ins b2b2-->two<!--/b2b2--> three.', { b2b2: 'bo' });
    const editor = load(doc, { ids: ['q4gt'] });
    // Before the closer: right after "two".
    caret(editor, doc.indexOf('<!--/b2b2-->'));
    press(editor, 'Delete');
    expect(body(editor)).toBe('One <!--ins b2b2-->two<!--/b2b2--><!--del q4gt  -->three.');
    // The caret is after the deleted space, so Delete goes on to the right.
    expect(head(editor)).toBe(docText(editor).indexOf('three'));
    press(editor, 'Delete');
    expect(body(editor)).toBe('One <!--ins b2b2-->two<!--/b2b2--><!--del q4gt  t-->hree.');
  });

  it('deleting plain text makes a del', () => {
    const editor = load('One two three.\n', { ids: ['q4gt', 'r5tw'] });
    caret(editor, 'One two'.length);
    press(editor, 'Backspace');
    press(editor, 'Backspace');
    press(editor, 'Backspace');
    expect(body(editor)).toBe('One <!--del q4gt two--> three.');
    expect(head(editor)).toBe('One '.length);
    expect(editor.getParsed().ledger.marks['q4gt']).toEqual({ by: 'ada', at: AT });

    // Deleting the text of your own insertion removes it, and its ledger entry.
    type(editor, 'new');
    expect(body(editor)).toBe('One <!--ins r5tw-->new<!--/r5tw--><!--del q4gt two--> three.');
    for (let i = 0; i < 3; i++) press(editor, 'Backspace');
    expect(body(editor)).toBe('One <!--del q4gt two--> three.');
    expect(Object.keys(editor.getParsed().ledger.marks)).toEqual(['q4gt']);
  });

  it('replacing selected text makes a sub', () => {
    const editor = load('One two three.\n', { ids: ['q4gt'] });
    editor.view.dispatch({ selection: { anchor: 4, head: 7 } });
    type(editor, '2');
    expect(body(editor)).toBe('One <!--sub q4gt two-->2<!--/q4gt--> three.');
    // The caret follows the new text.
    type(editor, '!');
    expect(body(editor)).toBe('One <!--sub q4gt two-->2!<!--/q4gt--> three.');
  });

  it('undo restores the exact previous doc', () => {
    // No ledger before the first tracked edit, and CRLF line endings.
    const file = 'One two three.\r\n\r\nFour five.\r\n';
    const editor = load(file, { ids: ['q4gt', 'r5tw'] });
    caret(editor, 'One two'.length);
    type(editor, 'x');
    expect(editor.getDoc()).toContain('<!--ins q4gt-->x<!--/q4gt-->');
    expect(editor.getDoc()).toContain('\r\n<!-- redlines\r\n');
    expect(undo(editor.view)).toBe(true);
    expect(editor.getDoc()).toBe(file);

    caret(editor, 'One two'.length);
    press(editor, 'Backspace');
    expect(body(editor)).toContain('<!--del r5tw o-->');
    expect(press(editor, 'Mod-z')).toBe(true);
    expect(editor.getDoc()).toBe(file);
  });

  it('redoes a tracked edit exactly', () => {
    const doc = 'One two three.\n';
    const editor = load(doc, { ids: ['q4gt'] });
    caret(editor, 'One two'.length);
    type(editor, 'x');
    const tracked = editor.getDoc();
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
    expect(redo(editor.view)).toBe(true);
    expect(editor.getDoc()).toBe(tracked);
  });

  it('keeps the annotations of the edit it tracks', () => {
    const seen: (string | undefined)[] = [];
    const mine = Annotation.define<string>();
    const editor = load('One two three.\n', {
      ids: ['q4gt'],
      extensions: [
        EditorView.updateListener.of((update) => {
          for (const tr of update.transactions) if (tr.docChanged) seen.push(tr.annotation(mine));
        }),
      ],
    });
    caret(editor, 'One two'.length);
    editor.view.dispatch(editor.view.state.replaceSelection('x'), {
      userEvent: 'input.type',
      annotations: [mine.of('from an extension'), Transaction.addToHistory.of(false)],
    });
    expect(body(editor)).toBe('One two<!--ins q4gt-->x<!--/q4gt--> three.');
    expect(seen).toEqual(['from an extension']);
    // Not added to the history, as the edit asked.
    expect(undo(editor.view)).toBe(false);
  });

  it('undoes a word typed as one insertion with its ledger entry', () => {
    const doc = withLedger('One <!--ins b2b2-->two<!--/b2b2--> three.', { b2b2: 'bo' });
    const editor = load(doc, { ids: ['q4gt'] });
    caret(editor, doc.indexOf(' three'));
    for (const char of ' four') type(editor, char);
    expect(body(editor)).toBe(
      'One <!--ins b2b2-->two<!--/b2b2--><!--ins q4gt--> four<!--/q4gt--> three.',
    );
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
  });

  it('a tracked edit in Clean switches to Redlines', () => {
    const reports: EditorUiState[] = [];
    const editor = load(fixture, {
      view: 'clean',
      ids: ['q4gt'],
      onUiState: (ui) => reports.push(ui),
    });
    expect(editor.getUiState().view).toBe('clean');
    caret(editor, fixture.indexOf(' in <!--sub'));
    type(editor, 'x');
    expect(editor.getUiState().view).toBe('redlines');
    expect(reports.at(-1)).toMatchObject({ view: 'redlines', tracking: true });
  });

  it.each(['simple', 'redlines'] as const)(
    'a tracked edit in Clean switches to the markup view, %s',
    (markupView) => {
      const editor = load(fixture, { view: 'clean', ids: ['q4gt'], markupView });
      caret(editor, fixture.indexOf(' in <!--sub'));
      type(editor, 'x');
      expect(editor.getUiState().view).toBe(markupView);
    },
  );

  it('a tracked edit in Simple stays in Simple', () => {
    const editor = load(fixture, { view: 'simple', ids: ['q4gt'] });
    caret(editor, fixture.indexOf(' in <!--sub'));
    type(editor, 'x');
    expect(body(editor)).toContain('<!--ins q4gt-->x<!--/q4gt-->');
    expect(editor.getUiState().view).toBe('simple');
  });

  it('accept removes the markers', () => {
    const reports: EditorUiState[] = [];
    const editor = load(fixture, { onUiState: (ui) => reports.push(ui) });
    editor.accept('k3x9');
    expect(editor.getDoc()).not.toContain('k3x9');
    expect(editor.getDoc()).toContain('We will ship the new importer in <!--sub p7qd March-->');
    expect(reports.at(-1)?.changes.map((mark) => mark.id)).toEqual(['p7qd', 'w2rf']);

    editor.reject('p7qd');
    expect(body(editor)).toContain('the new importer in March, after');
    expect(editor.getParsed().ledger.marks['p7qd']).toBeUndefined();

    // Each decision is one step to undo.
    undo(editor.view);
    expect(body(editor)).toContain('<!--sub p7qd March-->April<!--/p7qd-->');
    undo(editor.view);
    expect(editor.getDoc()).toBe(fixture);
  });

  it('keeps a decision apart from the typing after it in the undo history', () => {
    const editor = load(fixture, { tracking: false });
    // Right after the closer, so that the typing touches what the decision changed.
    caret(editor, fixture.indexOf('importer'));
    editor.accept('k3x9');
    const accepted = editor.getDoc();
    type(editor, 'x');
    undo(editor.view);
    expect(editor.getDoc()).toBe(accepted);
  });

  it('accept and reject throw for a change they cannot decide', () => {
    const editor = load(fixture);
    expect(() => editor.accept('zzzz')).toThrow(EditError);
    expect(() => editor.reject('c8d2')).toThrow(EditError);
    expect(editor.getDoc()).toBe(fixture);
  });

  it('with tracking off, typing is a plain edit', () => {
    const editor = load(fixture, { tracking: false });
    const at = fixture.indexOf(' in <!--sub');
    caret(editor, at);
    type(editor, 'x');
    expect(editor.getDoc()).toBe(fixture.slice(0, at) + 'x' + fixture.slice(at));
    expect(editor.getUiState()).toMatchObject({ tracking: false, view: 'redlines' });

    editor.setTracking(true);
    expect(editor.getUiState().tracking).toBe(true);
    editor.setTracking(false);
    type(editor, 'y');
    expect(editor.getDoc()).toBe(fixture.slice(0, at) + 'xy' + fixture.slice(at));
  });

  it('with tracking off, Backspace and Delete next to hidden markers keep them', () => {
    const doc = withLedger('One <!--ins b2b2-->two<!--/b2b2--> three.', { b2b2: 'bo' });
    const editor = load(doc, { tracking: false });
    caret(editor, doc.indexOf('two'));
    press(editor, 'Backspace');
    expect(body(editor)).toBe('One<!--ins b2b2-->two<!--/b2b2--> three.');
    caret(editor, docText(editor).indexOf('<!--/b2b2-->'));
    press(editor, 'Delete');
    expect(body(editor)).toBe('One<!--ins b2b2-->two<!--/b2b2-->three.');

    // A selection across a marker loses its text, and the marker stays.
    const text = docText(editor);
    editor.view.dispatch({ selection: { anchor: text.indexOf('wo'), head: text.indexOf('hree') } });
    press(editor, 'Backspace');
    expect(body(editor)).toBe('One<!--ins b2b2-->t<!--/b2b2-->hree.');
  });

  it('with tracking off, the caret never rests inside hidden markers after an edit', () => {
    const doc = withLedger(
      'One <!--ins b2b2-->two<!--/b2b2--> <!--ins c3c3-->three<!--/c3c3--> four.',
      { b2b2: 'bo', c3c3: 'bo' },
    );
    const editor = load(doc, { tracking: false });
    caret(editor, doc.indexOf('<!--ins c3c3-->'));
    press(editor, 'Backspace');
    expect(body(editor)).toBe(
      'One <!--ins b2b2-->two<!--/b2b2--><!--ins c3c3-->three<!--/c3c3--> four.',
    );
    // The closer and the opener now touch: the caret is at an end of the run, not inside it.
    expect(head(editor)).toBe(body(editor).indexOf('<!--/b2b2-->'));
  });

  it('with tracking on, a reload from disk and changes made by code are not tracked', () => {
    const editor = load('One two three.\n');
    editor.reloadDoc('One two three.\n\nFour.\n');
    expect(editor.getDoc()).toBe('One two three.\n\nFour.\n');
    editor.view.dispatch({ changes: { from: 0, insert: 'Zero. ' } });
    expect(editor.getDoc()).toBe('Zero. One two three.\n\nFour.\n');
  });

  it('writes a tracked edit inside inline code as a substitution of the paragraph', () => {
    const notices: string[] = [];
    const doc = 'Run `make all` now.\n';
    // The edit is tried as marks, then as a replacement: each draws ids.
    const editor = load(doc, {
      ids: ['q4gt', 'w8nn', 'p3qz'],
      onNotice: (message) => notices.push(message),
    });
    caret(editor, doc.indexOf('all'));
    type(editor, 'x');
    expect(editor.getDoc()).toContain('<!--sub ');
    expect(editor.getDoc()).toContain('Run `make xall` now.<!--/');
    // Said once, quietly (#1188).
    expect(notices).toEqual([widenedNotice(['block'])]);
  });

  it('makes typing, Enter and Backspace inside code a substitution of the block, in indented code of an item too (#153, lane R5)', () => {
    for (const [doc, refused] of [
      ['Steps:\n\n    make all\n    make test\n\nDone.\n', false],
      ['- Steps:\n\n      make all\n      make test\n\n  Done.\n', false],
      ['Steps:\n\n```\nmake all\nmake test\n```\n\nDone.\n', false],
    ] as const) {
      const notices: string[] = [];
      // Each refused edit draws ids for the marks it would have made.
      const ids = [
        'q4gt',
        'w8nn',
        'p3qz',
        'k3x9',
        'm2bd',
        'c9qf',
        'b953',
        'g3rp',
        'h4jk',
        'n5pq',
        'r6st',
        't7vw',
      ];
      const editor = load(doc, { ids, onNotice: (message) => notices.push(message) });
      caret(editor, doc.indexOf('test'));
      type(editor, 'x');
      caret(editor, doc.indexOf('test'));
      press(editor, 'Enter');
      caret(editor, doc.indexOf('make test'));
      press(editor, 'Backspace');
      if (refused) {
        // A reader would show a marker there as code, so no marker goes in.
        expect(editor.getDoc(), doc).toBe(doc);
        expect(notices, doc).toEqual(
          Array(3).fill("A change in indented code inside a list or a quote can't be tracked."),
        );
      } else {
        // The first edit replaces the block whole (format §3.5); the others edit its newest code. Code
        // is written so by rule, which says nothing; a block widened from beyond it says so once
        // (#1188).
        expect(notices.length, doc).toBeLessThanOrEqual(1);
        for (const notice of notices) expect(notice, doc).toBe(widenedNotice(['code']));
        expect(editor.getDoc().match(/<!--sub /g), doc).toHaveLength(1);
        expect(editor.getDoc(), doc).toContain('<!--/');
      }
    }
  });

  it('judges each key on the whole tree, however slowly the machine runs (#2113)', () => {
    // A runner that stalls during each key: its clock jumps past the parse's budgets. The keys of
    // the test below still meet a tree parsed to the end, through `press`.
    const doc = '- one\n    - two\n        - three\n';
    const notices: string[] = [];
    const ids = ['q4gt', 'w8nn', 'p3qz', 'k3x9', 'm2bd', 'c9qf', 'b953', 'g3rp', 'h4jk', 'n5pq'];
    const editor = load(doc, { ids, onNotice: (m) => notices.push(m) });
    caret(editor, doc.indexOf('    - two') + '    - two'.length);
    let clock = Date.now();
    const stalled = (key: string) => {
      const slow = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 100));
      try {
        press(editor, key);
      } finally {
        slow.mockRestore();
      }
    };
    stalled('Enter');
    stalled('Backspace');
    expect(notices).toEqual([
      "This edit would turn the empty list item into code, so it can't be tracked.",
    ]);
  });

  it('says what to do when Backspace after Enter would make indented code of a nested item (#153)', () => {
    // Backspace puts spaces for the new item's bullet, which the bullet keeps in front of it: the
    // item's text would start with code there.
    for (const [doc, line] of [
      ['- one\n    - two\n        - three\n', '    - two'],
      ['- one\n\t- two\n', '\t- two'],
    ] as const) {
      const notices: string[] = [];
      const ids = ['q4gt', 'w8nn', 'p3qz', 'k3x9', 'm2bd', 'c9qf', 'b953', 'g3rp', 'h4jk', 'n5pq'];
      const editor = load(doc, { ids, onNotice: (m) => notices.push(m) });
      caret(editor, doc.indexOf(line) + line.length);
      press(editor, 'Enter');
      const entered = editor.getDoc();
      press(editor, 'Backspace');
      expect(editor.getDoc(), doc).toBe(entered);
      expect(notices, doc).toEqual([
        "This edit would turn the empty list item into code, so it can't be tracked.",
      ]);
    }
  });

  it('types, breaks and joins the text of an item after one that ends with code (#153)', () => {
    // micromark and CommonMark read `npm install` as code here, and nothing else.
    const doc =
      '1. Install:\n\n        npm install\n\n2. Configure the server:\n\n    Set the port in the config file.\n\n3. Run it.\n';
    const said: string[] = [];
    for (const [where, at] of [
      ['start', doc.indexOf('Set')],
      ['middle', doc.indexOf('port')],
      ['end', doc.indexOf(' file.') + ' file.'.length],
    ] as const) {
      for (const key of ['x', 'Enter', 'Backspace', 'Delete']) {
        const notices: string[] = [];
        const ids = ['q4gt', 'w8nn', 'p3qz', 'k3x9', 'm2bd', 'c9qf', 'b953', 'g3rp'];
        const editor = load(doc, { ids, onNotice: (message) => notices.push(message) });
        caret(editor, at);
        if (key === 'x') type(editor, key);
        else press(editor, key);
        const changed = editor.getDoc() === doc ? 'unchanged' : 'changed';
        said.push(`${key} at the ${where}: ${notices.join(' ') || changed}`);
      }
    }
    // Backspace in front of the text would take a space of the line's indentation: written as a
    // replacement of the item (format §3.12). Enter at the end of the item's last paragraph would
    // start a line with a marker: composed of several edits, which stay refused (#808).
    expect(said).toEqual([
      'x at the start: changed',
      'Enter at the start: changed',
      `Backspace at the start: ${widenedNotice(['block'])}`,
      'Delete at the start: changed',
      'x at the middle: changed',
      'Enter at the middle: changed',
      'Backspace at the middle: changed',
      'Delete at the middle: changed',
      'x at the end: changed',
      "Enter at the end: A change at the start of this line can't be tracked.",
      'Backspace at the end: changed',
      // CodeMirror's Delete at the end of the text would step over the hidden blank line into the
      // next item: the backstop drops it (design: block editing), as the block keys' Delete there
      // is a join.
      'Delete at the end: unchanged',
    ]);
  });

  it('pastes as an insertion', () => {
    const editor = load('One two.\n', { ids: ['q4gt'] });
    caret(editor, 'One'.length);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ' and a half');
    editor.view.contentDOM.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
    expect(body(editor)).toBe('One<!--ins q4gt--> and a half<!--/q4gt--> two.');
  });

  it('tracks a line break as a change to review, and undoes it exactly', () => {
    const doc = 'One two three.\n';
    const editor = load(doc, { ids: ['q4gt'] });
    caret(editor, 'One tw'.length);
    expect(press(editor, 'Enter')).toBe(true);
    expect(newestView(editor.getDoc()).text).toBe('One tw\no three.\n');
    expect(Object.values(editor.getParsed().ledger.marks)).toEqual([{ by: 'ada', at: AT }]);
    expect(editor.getUiState()).toMatchObject({ view: 'redlines', hasRedlines: true });
    expect(editor.getUiState().changes.map((mark) => mark.kind)).toEqual(['split']);
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
  });

  it('puts the caret after text typed at the start of a paragraph', () => {
    // The opener goes on a line of its own above the paragraph (format §3.3).
    const editor = load('One.\n\nTwo three.\n', { ids: ['q4gt'] });
    caret(editor, 'One.\n\n'.length);
    type(editor, 'A');
    expect(body(editor)).toBe('One.\n\n<!--ins q4gt-->\n\nA<!--/q4gt-->Two three.');
    expect(head(editor)).toBe(docText(editor).indexOf('<!--/q4gt-->'));
    type(editor, 'n');
    expect(body(editor)).toBe('One.\n\n<!--ins q4gt-->\n\nAn<!--/q4gt-->Two three.');
  });

  it('tracks typing at the start of the line right under front matter (#141)', () => {
    // The opener goes on a line of its own between the closing line and the paragraph, which is
    // the first block of the body (format §3.8): the closing line stays as it is.
    for (const close of ['---', '...']) {
      const front = `---\ntitle: Notes\n${close}\n`;
      const doc = `${front}First words.\n`;
      const notices: string[] = [];
      const editor = load(doc, { ids: ['q4gt'], onNotice: (message) => notices.push(message) });
      caret(editor, front.length);
      type(editor, 'A');
      expect(body(editor), close).toBe(`${front}<!--ins q4gt-->\n\nA<!--/q4gt-->First words.`);
      expect(head(editor), close).toBe(docText(editor).indexOf('<!--/q4gt-->'));
      type(editor, 'n ');
      expect(body(editor), close).toBe(`${front}<!--ins q4gt-->\n\nAn <!--/q4gt-->First words.`);
      expect(newestView(editor.getDoc()).text.replace(/\n+$/, ''), close).toBe(
        `${front}An First words.`,
      );
      expect(notices, close).toEqual([]);
      editor.reject('q4gt');
      expect(editor.getDoc(), close).toBe(doc);
    }
  });

  it('makes Plain read-only while Track Changes is on', () => {
    const editor = load(fixture, { view: 'raw' });
    expect(editor.view.state.readOnly).toBe(true);
    caret(editor, fixture.indexOf('new '));
    press(editor, 'Backspace');
    expect(editor.getDoc()).toBe(fixture);

    // With tracking off, Plain edits the source as written.
    editor.setTracking(false);
    expect(editor.view.state.readOnly).toBe(false);
    press(editor, 'Backspace');
    expect(editor.getDoc()).toBe(fixture.replace('k3x9-->new', 'k3x9--new'));
  });

  it('says why Plain takes no edits while Track Changes is on', () => {
    const notices: string[] = [];
    const doc = '- one\n- two\n';
    const editor = load(doc, { view: 'raw', onNotice: (message) => notices.push(message) });
    const said = () => notices.splice(0);
    const dispatch = (event: Event) => editor.view.contentDOM.dispatchEvent(event);
    caret(editor, '- one'.length);
    // A letter typed, which the page would put in and the editor takes back.
    dispatch(new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true }));
    expect(said()).toEqual([RAW_READ_ONLY]);
    // Markdown's Enter and Backspace in a list item, which don't look at the read-only setting.
    press(editor, 'Enter');
    expect(said()).toEqual([RAW_READ_ONLY]);
    caret(editor, '- one\n- '.length);
    press(editor, 'Backspace');
    expect(said()).toEqual([RAW_READ_ONLY]);
    // A paste, a cut, and Undo.
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'pasted');
    dispatch(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    expect(said()).toEqual([RAW_READ_ONLY]);
    press(editor, 'Mod-z');
    expect(said()).toEqual([UNDO_IN_PLAIN]);
    expect(editor.getDoc()).toBe(doc);

    // With tracking off, Plain takes edits, and says nothing.
    editor.setTracking(false);
    press(editor, 'Backspace');
    expect(editor.getDoc()).not.toBe(doc);
    expect(said()).toEqual([]);
  });
});

describe('typing at the edges of a comment (format §4)', () => {
  const doc = [
    'A <!--cmt c3c3-->note<!--/c3c3--> here.',
    '',
    '<!-- redlines',
    'version: 1',
    'comments:',
    '  c3c3:',
    '    by: bo',
    '    at: 2026-10-31T09:30Z',
    '    text: |-',
    '      Why?',
    '-->',
    '',
  ].join('\n');
  const opener = doc.indexOf('<!--cmt');
  const closer = doc.indexOf('<!--/c3c3-->');

  it.each([
    ['in front of its opener', opener],
    ['after its opener', opener + '<!--cmt c3c3-->'.length],
  ])('does not extend the range at its start, with the caret %s', (_, at) => {
    const tracked = load(doc, { ids: ['q4gt'] });
    caret(tracked, at);
    type(tracked, 'X');
    expect(body(tracked)).toBe(
      'A <!--ins q4gt-->X<!--/q4gt--><!--cmt c3c3-->note<!--/c3c3--> here.',
    );
    const plain = load(doc, { tracking: false });
    caret(plain, at);
    type(plain, 'X');
    expect(body(plain)).toBe('A X<!--cmt c3c3-->note<!--/c3c3--> here.');
  });

  it.each([
    ['in front of its closer', closer],
    ['after its closer', closer + '<!--/c3c3-->'.length],
  ])('extends the range at its end, with the caret %s', (_, at) => {
    const tracked = load(doc, { ids: ['q4gt'] });
    caret(tracked, at);
    type(tracked, 's');
    expect(body(tracked)).toBe(
      'A <!--cmt c3c3-->note<!--ins q4gt-->s<!--/q4gt--><!--/c3c3--> here.',
    );
    const plain = load(doc, { tracking: false });
    caret(plain, at);
    type(plain, 's');
    expect(body(plain)).toBe('A <!--cmt c3c3-->notes<!--/c3c3--> here.');
  });

  it('types in front of a comment on a whole block at its start, which no longer starts it', () => {
    const blocks = doc.replace(
      'A <!--cmt c3c3-->note<!--/c3c3--> here.',
      'Prev.\n\n<!--cmt c3c3-->\n\nA note.<!--/c3c3-->',
    );
    const tracked = load(blocks, { ids: ['q4gt'] });
    caret(tracked, blocks.indexOf('A note'));
    type(tracked, 'X');
    expect(body(tracked)).toBe(
      'Prev.\n\n<!--ins q4gt-->\n\nX<!--/q4gt--><!--cmt c3c3-->A note.<!--/c3c3-->',
    );
    const plain = load(blocks, { tracking: false });
    caret(plain, blocks.indexOf('A note'));
    type(plain, 'X');
    expect(body(plain)).toBe('Prev.\n\nX<!--cmt c3c3-->A note.<!--/c3c3-->');
  });
});

describe('Enter at the edge of a comment or a highlight, with Track Changes off', () => {
  /** The file of `body`, with the comment `c3c3` or, for `hl`, the highlight `c3c3`. */
  const make = (body: string, kind: 'cmt' | 'hl') =>
    kind === 'cmt'
      ? withThread(body)
      : withLedger(body.replace('cmt c3c3', 'hl c3c3'), { c3c3: 'bo' });

  // A paragraph with another after it, the last line of the file, a heading, and a list item,
  // where Enter writes the next item's bullet: the line break, the caret and what is typed next
  // all go after the closer, which stays at the end of its line.
  it.each([
    ['a paragraph', 'A <!--cmt c3c3-->note<!--/c3c3-->\n\nNext.', '\nM\n\nNext.'],
    ['the last line', 'A <!--cmt c3c3-->note<!--/c3c3-->', '\nM'],
    ['a heading', '## A <!--cmt c3c3-->note<!--/c3c3-->\n\nNext.', '\nM\n\nNext.'],
    ['a list item', '- one <!--cmt c3c3-->note<!--/c3c3-->\n- two', '\n- M\n- two'],
  ])('breaks the line after the closer at the end of %s', (_, text, after) => {
    for (const kind of ['cmt', 'hl'] as const) {
      const doc = make(text, kind);
      const closer = doc.indexOf('<!--/c3c3-->');
      for (const at of [closer, closer + '<!--/c3c3-->'.length]) {
        const notices: string[] = [];
        const editor = load(doc, { tracking: false, onNotice: (m) => notices.push(m) });
        caret(editor, at);
        expect(press(editor, 'Enter')).toBe(true);
        type(editor, 'M');
        const end = body(editor).indexOf('<!--/c3c3-->') + '<!--/c3c3-->'.length;
        expect(body(editor).slice(end), `${kind} at ${at}`).toBe(after);
        expect(body(editor)).toContain(`<!--${kind} c3c3-->note<!--/c3c3-->`);
        expect(notices).toEqual([]);
      }
    }
  });

  it('breaks the line after the opener in front of a comment or a highlight', () => {
    for (const kind of ['cmt', 'hl'] as const) {
      const doc = make('One <!--cmt c3c3-->two<!--/c3c3--> three.', kind);
      const opener = doc.indexOf(`<!--${kind} c3c3-->`);
      for (const at of [opener, opener + `<!--${kind} c3c3-->`.length]) {
        const notices: string[] = [];
        const editor = load(doc, { tracking: false, onNotice: (m) => notices.push(m) });
        caret(editor, at);
        press(editor, 'Enter');
        expect(body(editor)).toBe(`One <!--${kind} c3c3-->\ntwo<!--/c3c3--> three.`);
        expect(notices).toEqual([]);
        type(editor, 'X');
        expect(body(editor)).toBe(`One <!--${kind} c3c3-->\nXtwo<!--/c3c3--> three.`);
      }
    }
  });
});

describe('editing with Track Changes off (format §3.10)', () => {
  const doc = withLedger('One <!--ins b2b2-->two<!--/b2b2--> three.', { b2b2: 'bo' });
  /** The time these tests' ledgers give each mark. */
  const OLD = '2026-10-31T09:30Z';

  it('types after an insertion, where the caret rests at its end, and not into it', () => {
    const editor = load(doc, { tracking: false });
    // After "two" the caret is in front of the hidden closer, where the plain edit used to go.
    caret(editor, doc.indexOf('<!--/b2b2-->'));
    type(editor, 's');
    expect(body(editor)).toBe('One <!--ins b2b2-->two<!--/b2b2-->s three.');
    // The caret is right after the typed text, so typing goes on there.
    type(editor, '!');
    expect(body(editor)).toBe('One <!--ins b2b2-->two<!--/b2b2-->s! three.');
    press(editor, 'Mod-z');
    expect(editor.getDoc()).toBe(doc);
  });

  it('types before an insertion at its start', () => {
    const editor = load(doc, { tracking: false });
    caret(editor, doc.indexOf('two'));
    type(editor, 'X');
    expect(body(editor)).toBe('One X<!--ins b2b2-->two<!--/b2b2--> three.');
  });

  it('splits an insertion around text typed in its middle, and Undo gives back the bytes', () => {
    const editor = load(doc, { tracking: false, ids: ['q4gt'] });
    caret(editor, doc.indexOf('wo'));
    type(editor, 'X');
    expect(body(editor)).toBe(
      'One <!--ins b2b2-->t<!--/b2b2-->X<!--ins q4gt-->wo<!--/q4gt--> three.',
    );
    // The second part is Bo's, as the first is.
    expect(editor.getParsed().ledger.marks).toEqual({
      b2b2: { by: 'bo', at: OLD },
      q4gt: { by: 'bo', at: OLD },
    });
    expect(head(editor)).toBe(docText(editor).indexOf('<!--ins q4gt-->'));
    expect(editor.getUiState().tracking).toBe(false);
    press(editor, 'Mod-z');
    expect(editor.getDoc()).toBe(doc);
  });

  it('pastes at the end of an insertion after it', () => {
    const editor = load(doc, { tracking: false });
    caret(editor, doc.indexOf('<!--/b2b2-->'));
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ' and a half');
    editor.view.contentDOM.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
    expect(body(editor)).toBe('One <!--ins b2b2-->two<!--/b2b2--> and a half three.');
  });

  it('removes an insertion whose text Backspace deletes, with its ledger entry', () => {
    const editor = load(doc, { tracking: false });
    caret(editor, doc.indexOf('<!--/b2b2-->'));
    for (let i = 0; i < 3; i++) expect(press(editor, 'Backspace')).toBe(true);
    // No empty insertion is left, and the ledger, with nothing left in it, goes.
    expect(editor.getDoc()).toBe('One  three.\n');
    press(editor, 'Mod-z');
    press(editor, 'Mod-z');
    press(editor, 'Mod-z');
    expect(editor.getDoc()).toBe(doc);
  });

  it('deletes a selection with the marks in it, and keeps a comment as a point', () => {
    const editor = load(fixture, { tracking: false });
    const from = fixture.indexOf('the <!--ins');
    editor.view.dispatch({ selection: { anchor: from, head: fixture.indexOf('.<!--del') } });
    press(editor, 'Delete');
    expect(body(editor)).toBe(
      '# Launch plan\n\nWe will ship <!--cmt c8d2-->.<!--del w2rf  The old exporter stays as it is.-->',
    );
    expect(Object.keys(editor.getParsed().ledger.marks)).toEqual(['w2rf']);
    expect(editor.getParsed().ledger.comments.map((thread) => thread.id)).toEqual(['c8d2']);
  });

  it('replaces all of the text, selected with the keymap: the marks go and the comment stays', () => {
    const editor = load(fixture, { tracking: false });
    expect(press(editor, 'Mod-a')).toBe(true);
    type(editor, 'New text.');
    expect(body(editor)).toBe('New text.<!--cmt c8d2-->');
    expect(editor.getParsed().ledger.marks).toEqual({});
    expect(newestView(editor.getDoc()).text).toBe('New text.\n');
    expect(originalView(editor.getDoc()).text).toBe('New text.\n');
    press(editor, 'Mod-z');
    expect(editor.getDoc()).toBe(fixture);
  });

  it('refuses a line break in front of an insertion, and says why', () => {
    const notices: string[] = [];
    const editor = load(doc, { tracking: false, onNotice: (m) => notices.push(m) });
    caret(editor, doc.indexOf('<!--ins'));
    press(editor, 'Enter');
    expect(editor.getDoc()).toBe(doc);
    expect(notices).toEqual([expect.stringContaining('start of a line')]);
  });
});

describe('line breaks and blocks (format §3.4)', () => {
  const doc = 'Para one.\n\nPara two.\n';
  /** The markers that start a line, which a renderer would read as raw HTML (format §3.2). */
  const lineStarts = (editor: Editor) =>
    editor.getParsed().warnings.filter((w) => w.code === 'line-start-marker');
  /** The visible text before the caret. */
  const beforeCaret = (editor: Editor) => visibleText(editor, head(editor));

  it.each([
    ['a bullet', '- one two\n', '- one'.length],
    ['a numbered item', '1. one two\n2. three\n3. four\n', '1. one t'.length],
    ['a quote', '> Quote one two\n', '> Quote one'.length],
  ])('keeps both breaks of Enter twice in %s, as the keymap types them', (_, text, at) => {
    const plain = load(text, { tracking: false });
    caret(plain, at);
    press(plain, 'Enter');
    press(plain, 'Enter');
    const editor = load(text, { ids: ['k3x9', 'q4gt', 'w8nn', 'b2b2', 'm9tp', 'pf3n'] });
    caret(editor, at);
    press(editor, 'Enter');
    press(editor, 'Enter');
    // With tracking on, Enter keeps the spaces around the break, so only spaces may differ.
    const lines = (doc: string) =>
      doc.split('\n').map((line) => line.replace(/ +/g, ' ').trimEnd());
    expect(lines(newestView(editor.getDoc()).text)).toEqual(lines(plain.getDoc()));
    expect(originalView(editor.getDoc()).text).toBe(text);
    expect(lineStarts(editor)).toEqual([]);
  });

  it.each([
    ['a paragraph', doc, 'Para one.'.length],
    ['a heading', '# Title\n\nPara.\n', '# Title'.length],
    ['a blank line', doc, 'Para one.\n'.length],
  ])('writes Enter at the end of %s as a plain line break', (_, text, at) => {
    const editor = load(text);
    caret(editor, at);
    press(editor, 'Enter');
    expect(editor.getDoc()).toBe(`${text.slice(0, at)}\n${text.slice(at)}`);
    expect(editor.getParsed().marks).toEqual([]);
    // The new line is drawn, with the caret on it; blank lines between blocks are hidden.
    expect(beforeCaret(editor)).toBe(`${withoutBlankLines(text.slice(0, at))}\n`);
    // It suggests nothing, so the view stays Clean.
    expect(editor.getUiState()).toMatchObject({ view: 'clean', hasRedlines: false });
  });

  it('continues a list at the end of an item with a new item, in a split', () => {
    const editor = load('- one\n- two\n\nPara.\n', { ids: ['q4gt', 'r5tw', 's6vx'] });
    caret(editor, '- one'.length);
    press(editor, 'Enter');
    expect(body(editor)).toBe('- one<!--split q4gt-->\n- \n- two\n\nPara.');
    expect(beforeCaret(editor)).toBe('- one\n- ');
    type(editor, 'x');
    expect(newestView(editor.getDoc()).text).toBe('- one\n- x\n- two\n\nPara.\n');
    expect(beforeCaret(editor)).toBe('- one\n- x');
  });

  it('keeps the spaces after the caret on Enter, so that no deletion appears', () => {
    const editor = load('One two three.\n', { ids: ['q4gt', 'r5tw', 's6vx'] });
    caret(editor, 'One two'.length);
    press(editor, 'Enter');
    expect(newestView(editor.getDoc()).text).toBe('One two \nthree.\n');
    expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['split']);
    // At the start of the new line.
    expect(beforeCaret(editor)).toBe('One two \n');
    type(editor, 'x');
    expect(newestView(editor.getDoc()).text).toBe('One two \nxthree.\n');
  });

  it('replaces two selected spaces on Enter, as any key does (#1030)', () => {
    const editor = load('One  two.\n', { ids: ['q4gt', 'r5tw', 's6vx'] });
    editor.view.dispatch({ selection: { anchor: 3, head: 5 } });
    press(editor, 'Enter');
    // The spaces are struck, or replaced: they are no longer in the newest text, the break is.
    const text = newestView(editor.getDoc()).text;
    expect(text).toBe('One\ntwo.\n');
    expect(editor.getParsed().marks.length).toBeGreaterThan(0);
  });

  it('replaces only the selected spaces on Enter, when more spaces follow (#1030)', () => {
    const editor = load('One   two.\n', { ids: ['q4gt', 'r5tw', 's6vx'] });
    editor.view.dispatch({ selection: { anchor: 3, head: 5 } });
    press(editor, 'Enter');
    expect(newestView(editor.getDoc()).text).toBe('One\n two.\n');
  });

  it('keeps the spaces before the caret when Enter continues a list', () => {
    const editor = load('- one \n- two\n', { ids: ['q4gt', 'r5tw'] });
    caret(editor, '- one '.length);
    press(editor, 'Enter');
    expect(newestView(editor.getDoc()).text).toBe('- one \n- \n- two\n');
    expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['split']);
    expect(beforeCaret(editor)).toBe('- one \n- ');
  });

  it('writes Enter right before an opener after the markers, with the caret on the new line', () => {
    const editor = load(fixture, { ids: ['q4gt'] });
    caret(editor, fixture.indexOf('<!--ins k3x9-->'));
    press(editor, 'Enter');
    expect(body(editor)).toContain('the <!--ins k3x9--><!--split q4gt-->\nnew <!--/k3x9-->');
    expect(lineStarts(editor)).toEqual([]);
    expect(beforeCaret(editor)).toBe('# Launch plan\nWe will ship the \n');
  });

  it('makes text typed after Enter twice a block of its own', () => {
    const editor = load(doc, { ids: ['q4gt', 'k3x9'] });
    caret(editor, 'Para one.'.length);
    press(editor, 'Enter');
    press(editor, 'Enter');
    for (const char of 'New') type(editor, char);
    // The Return's break is in the insertion, as the author's split (#1826).
    expect(body(editor)).toBe(
      'Para one.<!--ins q4gt--><!--split k3x9-->\n\nNew<!--/q4gt-->\n\nPara two.',
    );
    expect(beforeCaret(editor)).toBe('Para one.\nNew');
    expect(head(editor)).toBe(docText(editor).indexOf('<!--/q4gt-->'));
    // The opener's line and the blank lines don't show.
    expect(editor.getUiState().view).toBe('redlines');
    expect(visibleText(editor)).toBe('Para one.\nNew\nPara two.');
  });

  it('keeps a typed `>` on a new line in view, with its caret', () => {
    const editor = load(doc, { ids: ['q4gt', 'k3x9'] });
    caret(editor, 'Para one.'.length);
    press(editor, 'Enter');
    press(editor, 'Enter');
    type(editor, '>');
    // The blank line above is hidden; the line of the `>` the caret is on is not (#167).
    expect(visibleText(editor)).toContain('Para one.\n>');
    expect(beforeCaret(editor)).toBe('Para one.\n>');
  });

  it('makes text typed after one Enter the next line of the paragraph', () => {
    const editor = load(doc, { ids: ['q4gt'], showLineBreakMarks: true });
    caret(editor, 'Para one.'.length);
    press(editor, 'Enter');
    for (const char of 'New') type(editor, char);
    expect(body(editor)).toBe('Para one.<!--sub q4gt \\n-->\nNew<!--/q4gt-->\n\nPara two.');
    expect(newestView(editor.getDoc()).text).toBe('Para one.\nNew\n\nPara two.\n');
    expect(head(editor)).toBe(docText(editor).indexOf('<!--/q4gt-->'));
    // The old line break, struck, then the new one.
    expect(visibleText(editor)).toBe('Para one.¶\nNew\nPara two.');
  });

  it.each([
    ['a paragraph', 'One two.\n', 'One '.length, 'One \nNew\ntwo.\n'],
    ['a quote', '> One two.\n', '> One '.length, '> One \n> New\n> two.\n'],
  ])(
    'types on the blank line that Enter twice leaves in %s, where the caret is (#111)',
    (_, file, at, typed) => {
      const editor = load(file, { ids: ['q4gt', 'r5tw', 's6vx', 'w8nn'] });
      caret(editor, at);
      press(editor, 'Enter');
      press(editor, 'Enter');
      const blank = newestView(editor.getDoc()).text;
      // Up to the blank line, as a click on it or the arrow keys put the caret there.
      const line = editor.view.state.doc.lineAt(head(editor)).number - 1;
      caret(editor, editor.view.state.doc.line(line).to);
      for (const char of 'New') type(editor, char);
      expect(newestView(editor.getDoc()).text).toBe(typed);
      expect(beforeCaret(editor)).toBe(typed.slice(0, typed.indexOf('New') + 3));
      expect(originalView(editor.getDoc()).text).toBe(file);
      expect(lineStarts(editor)).toEqual([]);
      // Backspace takes the word away again, and leaves the blank line.
      for (let i = 0; i < 3; i++) press(editor, 'Backspace');
      expect(newestView(editor.getDoc()).text).toBe(blank);
      expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['split']);
      expect(originalView(editor.getDoc()).text).toBe(file);
    },
  );

  it.each([
    [
      'a quote',
      '> One two.\n',
      '> One '.length,
      ['> One \n> two.\n', '> One \ntwo.\n', '> One two.\n'],
    ],
    [
      'a bullet item',
      '- One two.\n',
      '- One '.length,
      ['- One \n- two.\n', '- One \n  two.\n', '- One \ntwo.\n'],
    ],
    [
      'a numbered item',
      '1. One two.\n',
      '1. One '.length,
      ['1. One \n2. two.\n', '1. One \n   two.\n', '1. One \ntwo.\n'],
    ],
  ])(
    'takes the markup of the line Enter made with Backspace in %s, and then its line break',
    (_, file, at, views) => {
      // Enter in the middle of the line continues the quote or the list; Backspace right after it
      // takes the quote's marker away, or turns the bullet into the item's indentation, as with
      // Track Changes off, and the next Backspace the indentation, or the line break.
      const editor = load(file, { ids: ['q4gt', 'r5tw', 's6vx', 'w8nn'] });
      caret(editor, at);
      const shown: string[] = [];
      for (const key of ['Enter', 'Backspace', 'Backspace']) {
        press(editor, key);
        shown.push(newestView(editor.getDoc()).text);
        expect(originalView(editor.getDoc()).text, key).toBe(file);
        expect(lineStarts(editor), key).toEqual([]);
      }
      expect(shown).toEqual(views);
      const doc = editor.getDoc();
      expect(applyChanges(doc, acceptAll(doc))).toBe(newestView(doc).text);
      expect(applyChanges(doc, rejectAll(doc))).toBe(file);
    },
  );

  // Each key, or `up` for a click at the end of the line above the caret's.
  it.for<[string, string, number, string[], string[]]>([
    [
      'a paragraph, on the blank line',
      'One two.\n',
      'One '.length,
      ['Enter', 'Enter', 'up', 'Backspace'],
      ['One \ntwo.\n', 'One \n\ntwo.\n', 'One \n\ntwo.\n', 'One \ntwo.\n'],
    ],
    [
      'a quote, on the blank line',
      '> One two.\n',
      '> One '.length,
      ['Enter', 'Enter', 'up', 'Backspace', 'Backspace'],
      [
        '> One \n> two.\n',
        '> One \n> \n> two.\n',
        '> One \n> \n> two.\n',
        '> One \n\n> two.\n',
        '> One \n> two.\n',
      ],
    ],
  ])(
    'takes one line break of the blank line of your split with each Backspace in %s (#118)',
    ([, file, at, keys, views]) => {
      const editor = load(file, { ids: ['q4gt', 'r5tw', 's6vx', 'w8nn'] });
      caret(editor, at);
      const shown: string[] = [];
      for (const key of keys) {
        if (key === 'up') {
          const line = editor.view.state.doc.lineAt(head(editor)).number - 1;
          caret(editor, editor.view.state.doc.line(line).to);
        } else press(editor, key);
        shown.push(newestView(editor.getDoc()).text);
        expect(originalView(editor.getDoc()).text, key).toBe(file);
        expect(lineStarts(editor), key).toEqual([]);
      }
      expect(shown).toEqual(views);
    },
  );

  it.each<[string, string, number, string[], string[]]>([
    [
      'a paragraph',
      'One two.\n',
      'One '.length,
      ['Enter', 'Enter', 'Block-Backspace'],
      ['One \ntwo.\n', 'One \n\ntwo.\n', 'One two.\n'],
    ],
    [
      'a quote',
      '> One two.\n',
      '> One '.length,
      ['Enter', 'Enter', 'Block-Backspace'],
      ['> One \n> two.\n', '> One \n> \n> two.\n', '> One two.\n'],
    ],
    [
      // Enter continues the list with an item, Backspace takes its bullet, and Enter after the
      // indentation that Backspace left makes the blank line: a second paragraph of the item.
      'a list item',
      '- One two.\n',
      '- One '.length,
      ['Enter', 'Backspace', 'Enter', 'Block-Backspace'],
      ['- One \n- two.\n', '- One \n  two.\n', '- One \n  \n  two.\n', '- One two.\n'],
    ],
  ])(
    'joins the halves of your split with one Backspace at the start of the second half in %s, the blank line hidden (#118)',
    (_, file, at, keys, views) => {
      // The blank line between the halves is hidden: Backspace at the start of the second half's
      // text joins it to the first, as the block keys do (design: block editing), where it took
      // the blank line one line break at a time. Your split goes; the file is as it was.
      const editor = load(file, { ids: ['q4gt', 'r5tw', 's6vx', 'w8nn'] });
      caret(editor, at);
      const shown: string[] = [];
      for (const key of keys) {
        press(editor, key);
        shown.push(newestView(editor.getDoc()).text);
        expect(originalView(editor.getDoc()).text, key).toBe(file);
        expect(lineStarts(editor), key).toEqual([]);
      }
      expect(shown).toEqual(views);
      expect(editor.getDoc()).toBe(file);
    },
  );

  it.each([
    ['a quote', '> One two.\n\nNext.\n', '> One two.\n> ', 2],
    ['a quote that ends the file', '> One two.\n', '> One two.\n> ', 2],
    ['a quote in a quote', '> > One two.\n\nNext.\n', '> > One two.\n> > ', 3],
    ['a quote in a list item', '- > One two.\n\nNext.\n', '- > One two.\n  > ', 3],
  ])(
    'goes on with %s at the end of its last line, and takes the new line out again (#125)',
    (_, file, typed, backspaces) => {
      // Enter there types the quote's `> `, and Backspace takes the quote markers, the indentation
      // and the line break out again, one at a time.
      const at = file.indexOf('two.') + 'two.'.length;
      const editor = load(file, { ids: ['q4gt', 'r5tw'] });
      caret(editor, at);
      press(editor, 'Enter');
      expect(newestView(editor.getDoc()).text).toBe(typed + file.slice(at));
      expect(beforeCaret(editor)).toBe(typed);
      expect(lineStarts(editor)).toEqual([]);
      for (const char of 'New') type(editor, char);
      expect(newestView(editor.getDoc()).text).toBe(`${typed}New${file.slice(at)}`);
      // After the new text, on the new line; the old line break is drawn struck, before it.
      expect(beforeCaret(editor).endsWith(`${typed.slice(typed.lastIndexOf('\n'))}New`)).toBe(true);
      const doc = editor.getDoc();
      expect(applyChanges(doc, acceptAll(doc))).toBe(newestView(doc).text);
      expect(applyChanges(doc, rejectAll(doc))).toBe(originalView(doc).text);
      const again = load(file, { ids: ['q4gt', 'r5tw'] });
      caret(again, at);
      press(again, 'Enter');
      for (let i = 0; i < backspaces; i++) press(again, 'Backspace');
      expect(again.getDoc()).toBe(file);
    },
  );

  it.each([
    ['a quote', '> One two.\n\nNext.\n', '> One two.\n> ', 2],
    ['a quote that ends the file', '> One two.\n', '> One two.\n> ', 2],
    ['a quote in a quote', '> > One two.\n\nNext.\n', '> > One two.\n> > ', 3],
    ['a quote in a list item', '- > One two.\n\nNext.\n', '- > One two.\n  > ', 3],
    ['a paragraph', 'One two.\n\nNext.\n', 'One two.\n', 1],
  ])(
    'keeps text typed after a letter and Backspace on the new line at the end of %s (#125)',
    (_, file, typed, backspaces) => {
      // A typo on the new line and Backspace give the new line back, with no mark: the next text
      // goes on it, and the next Backspace takes the new line, not the text above it.
      const at = file.indexOf('two.') + 'two.'.length;
      const editor = load(file, { ids: ['q4gt', 'r5tw', 's6vx'] });
      caret(editor, at);
      press(editor, 'Enter');
      const entered = editor.getDoc();
      type(editor, 'x');
      press(editor, 'Backspace');
      expect(editor.getDoc()).toBe(entered);
      expect(editor.getParsed().marks).toEqual([]);
      type(editor, 'y');
      expect(newestView(editor.getDoc()).text).toBe(`${typed}y${file.slice(at)}`);
      expect(lineStarts(editor)).toEqual([]);
      const again = load(file, { ids: ['q4gt', 'r5tw', 's6vx'] });
      caret(again, at);
      press(again, 'Enter');
      type(again, 'x');
      for (let i = 0; i <= backspaces; i++) press(again, 'Backspace');
      expect(again.getDoc()).toBe(file);
    },
  );

  it.each([
    ['an HTML block', '<div>\n> x\n>\n\nNext.\n'],
    ['a custom element', '<custom-el>\n> x\n>\n\nNext.\n'],
  ])('tracks Backspace over a `>` line of %s, which is no quote (#125)', (_, file) => {
    // The `>` is text of the HTML block: taking it out changes what is rendered, and is tracked.
    const at = file.indexOf('>\n\n') + 1;
    const editor = load(file, { ids: ['q4gt'] });
    caret(editor, at);
    press(editor, 'Backspace');
    const doc = editor.getDoc();
    expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['del']);
    expect(originalView(doc).text).toBe(file);
    expect(applyChanges(doc, rejectAll(doc))).toBe(file);
  });

  it.each([
    ['a bullet item', '- One\n\nNext.\n', '- One\n- '],
    ['a numbered item', '1. One\n\nNext.\n', '1. One\n2. '],
  ])('goes on with %s at the end of its last line, before a paragraph (#125)', (_, file, typed) => {
    const at = file.indexOf('\n\n');
    const editor = load(file, { ids: ['q4gt'] });
    caret(editor, at);
    press(editor, 'Enter');
    expect(newestView(editor.getDoc()).text).toBe(typed + file.slice(at));
    expect(beforeCaret(editor)).toBe(typed);
    const doc = editor.getDoc();
    expect(applyChanges(doc, acceptAll(doc))).toBe(newestView(doc).text);
    expect(applyChanges(doc, rejectAll(doc))).toBe(file);
  });

  it('joins text typed right after your own line break into one insertion with it', () => {
    const editor = load('One two.\n', { ids: ['q4gt', 'r5tw', 's6vx'] });
    caret(editor, 'On'.length);
    press(editor, 'Enter');
    expect(body(editor)).toBe('On<!--split q4gt-->\ne two.');
    expect(beforeCaret(editor)).toBe('On\n');
    type(editor, 'X');
    expect(body(editor)).toBe('On<!--ins r5tw--><!--split s6vx-->\nX<!--/r5tw-->e two.');
    expect(beforeCaret(editor)).toBe('On\nX');
    expect(head(editor)).toBe(docText(editor).indexOf('<!--/r5tw-->'));
  });

  it('cancels your own line break with Backspace', () => {
    const file = 'One two.\n';
    const editor = load(file, { ids: ['q4gt'] });
    caret(editor, 'On'.length);
    press(editor, 'Enter');
    press(editor, 'Backspace');
    expect(editor.getDoc()).toBe(file);
    expect(head(editor)).toBe('On'.length);
  });

  it("deletes someone else's line break with Backspace, drawn as a deletion", () => {
    const file = withLedger('One<!--split b2b2-->\n\ntwo.', { b2b2: 'bo' });
    const editor = load(file, { ids: ['q4gt'], showLineBreakMarks: true });
    caret(editor, file.indexOf('two'));
    press(editor, 'Block-Backspace');
    expect(body(editor)).toBe('One<!--split b2b2--><!--del q4gt \\n\\n-->two.');
    const deletion = list(editor).find((d) => d.widget?.className.startsWith('rl-del'));
    expect(deletion?.widget).toEqual({ text: '¶¶', className: 'rl-del rl-author-1' });
    expect(visibleText(editor)).toBe('One¶¶two.');
    // Before the deleted break, so Backspace goes on to the left.
    expect(head(editor)).toBe('One'.length);
  });

  it.each([
    ['a plain file', '# Title\r\n\r\nFirst para.\r\n\r\nSecond para.\r\n'],
    ['the example', fixture],
  ])('replaces all of %s when everything is selected, and Undo gives it back', (_, file) => {
    const editor = load(file, { ids: ['q4gt', 'r5tw'] });
    selectAll(editor.view);
    for (const char of 'New text') type(editor, char);
    expect(newestView(editor.getParsed().text).text).toBe('# New text\n');
    expect(beforeCaret(editor).endsWith('New text')).toBe(true);
    expect(lineStarts(editor)).toEqual([]);
    undo(editor.view);
    expect(editor.getDoc()).toBe(file);
  });

  it.each([
    ['a plain file', '# Title\r\n\r\nFirst para.\r\n\r\nSecond para.\r\n'],
    ['the example', fixture],
  ])('deletes all of %s when everything is selected, and Undo gives it back', (_, file) => {
    const editor = load(file, { ids: ['q4gt'] });
    selectAll(editor.view);
    press(editor, 'Delete');
    expect(newestView(editor.getParsed().text).text).toBe('\n');
    expect(lineStarts(editor)).toEqual([]);
    // After the deleted text, at the end of the body.
    expect(head(editor)).toBe(editor.getParsed().ledgerRange!.from);
    undo(editor.view);
    expect(editor.getDoc()).toBe(file);
  });
});

describe('Enter and Backspace in list items, headings and quotes (#129)', () => {
  const lineStarts = (editor: Editor) =>
    editor.getParsed().warnings.filter((w) => w.code === 'line-start-marker');

  /** Every order of deciding every change gives the same text for the same decisions. */
  function expectAlike(doc: string, label: string): void {
    const outcomes = new Map<string, Set<string>>();
    const seen = new Set<string>();
    const walk = (text: string, decided: string[]) => {
      const key = `${text}|${decided.toSorted().join(' ')}`;
      if (seen.has(key)) return;
      seen.add(key);
      const ids = [
        ...new Set(
          parse(text)
            .marks.filter((m) => m.kind !== 'cmt')
            .map((m) => m.id),
        ),
      ];
      if (ids.length === 0) {
        const set = decided.toSorted().join(' ');
        outcomes.set(set, (outcomes.get(set) ?? new Set()).add(newestView(text).text));
        return;
      }
      for (const id of ids) {
        walk(applyChanges(text, accept(text, id)), [...decided, `a${id}`]);
        walk(applyChanges(text, reject(text, id)), [...decided, `r${id}`]);
      }
    };
    walk(doc, []);
    for (const [set, texts] of outcomes) expect(texts.size, `${label}: ${set}`).toBe(1);
  }

  /**
   * Presses each key, or types the text after `=`, in an editor for Ada on `file` with the caret at
   * `at`: the newest view after each. None is refused, no marker starts a line, and accepting or
   * rejecting every change gives the newest or the original view.
   */
  function run(
    file: string,
    at: number,
    keys: readonly string[],
  ): { editor: Editor; shown: string[] } {
    const notices: string[] = [];
    const ids = ['q4gt', 'r5tw', 's6vx', 'w8nn', 'b2b2', 'm9tp'];
    const editor = load(file, { ids, onNotice: (message) => notices.push(message) });
    caret(editor, at);
    const shown: string[] = [];
    for (const key of keys) {
      if (key.startsWith('=')) type(editor, key.slice(1));
      else press(editor, key);
      const doc = editor.getDoc();
      shown.push(newestView(doc).text);
      expect(notices, key).toEqual([]);
      expect(lineStarts(editor), key).toEqual([]);
      expect(applyChanges(doc, acceptAll(doc)), key).toBe(newestView(doc).text);
      expect(applyChanges(doc, rejectAll(doc)), key).toBe(originalView(doc).text);
    }
    return { editor, shown };
  }

  it.each([
    [
      'a heading',
      'Intro.\n\n## One two\n',
      ['Intro.\n\n## \nOne two\n', 'Intro.\n\n## One two\n', 'Intro.\n\n##One two\n'],
    ],
    [
      'a bullet item',
      'Intro.\n\n- one two\n',
      [
        'Intro.\n\n- \n- one two\n',
        'Intro.\n\n- \n  one two\n',
        'Intro.\n\n- \none two\n',
        'Intro.\n\n- one two\n',
        'Intro.\n\none two\n',
      ],
    ],
  ])(
    'undoes Enter in front of the first word of %s with Backspace, and then deletes what is in front of the caret (item 4)',
    (_, file, views) => {
      // The first half is an empty block. Backspace on its line break took the block, `#`s or
      // bullet and all, for an empty block deleted whole.
      const at = file.lastIndexOf(' ', file.indexOf('ne two')) + 1;
      const keys = views.map((_, i) => (i === 0 ? 'Enter' : 'Backspace'));
      const { editor, shown } = run(file, at, keys);
      expect(shown).toEqual(views);
      expect(originalView(editor.getDoc()).text).toBe(file);
    },
  );

  it.each([
    ['a heading', '## One two\n\nNext.\n', 2],
    ['a bullet item', '- one two\n', 4],
  ])(
    'gives the file back after Enter in front of the first word of %s at its top (item 4)',
    (_, file, backspaces) => {
      const at = file.indexOf(' ') + 1;
      const { editor } = run(file, at, [
        'Enter',
        ...Array<string>(backspaces - 1).fill('Backspace'),
      ]);
      expect(editor.getDoc()).toBe(file);
    },
  );

  it.each([
    ['a bullet item', 'Intro.\n\n- one two\n', ['- \n- one two', '- \n  one two', '- \none two']],
    ['a quote', 'Intro.\n\n> one two\n', ['> \n> one two', '> \none two', '> one two']],
  ])(
    'draws the line that Enter in front of the first word of %s leaves, and undoes it (item 4)',
    (_, file, lines) => {
      // The split's marker after the bullet or the quote marker has no carrier: its line break
      // shows. It was drawn hidden, the two lines as one, and Backspace stepped over it.
      const at = file.indexOf(' one') + 1;
      const notices: string[] = [];
      const editor = load(file, { ids: ['q4gt'], onNotice: (message) => notices.push(message) });
      caret(editor, at);
      for (const [i, key] of ['Enter', 'Backspace', 'Backspace'].entries()) {
        press(editor, key);
        const drawn = visibleText(editor, editor.getParsed().ledgerRange?.from);
        expect(drawn.replace(/\n+$/, ''), key).toBe(`Intro.\n${lines[i]}`);
      }
      expect(notices).toEqual([]);
    },
  );

  it.each([
    ['its first line', '- > One two.\n\nNext.\n', '- > One '],
    ['a later line', '- > Zero\n  > One two.\n\nNext.\n', '- > Zero\n  > One '],
  ])(
    'undoes Enter in a quote in a list item with Backspace, on %s, as in a quote on its own (item 1)',
    (_, file, before) => {
      // The editor's Backspace takes the new line's `> `, then the item's indentation, then the line
      // break. The break read the item's indentation in front of `> ` as text, and the first
      // Backspace did nothing, and said nothing.
      const { editor, shown } = run(file, before.length, [
        'Enter',
        'Backspace',
        'Backspace',
        'Backspace',
      ]);
      const rest = file.slice(before.length);
      expect(shown).toEqual([
        `${before}\n  > ${rest}`,
        `${before}\n  ${rest}`,
        `${before}\n${rest}`,
        file,
      ]);
      expect(editor.getDoc()).toBe(file);
    },
  );

  it.each([
    ['a bullet item', '- One two.\n\nNext.\n', '- One two.\n- ', '- One two.\n  '],
    ['a bullet item that ends the file', '- One two.\n', '- One two.\n- ', '- One two.\n  '],
    ['a numbered item', '1. One two.\n\nNext.\n', '1. One two.\n2. ', '1. One two.\n   '],
  ])(
    'keeps the new line after Enter at the end of the last item of a list, %s, when Backspace takes its bullet (item 2)',
    (_, file, entered, kept) => {
      // The editor's Backspace makes the bullet the item's indentation: a blank line, which the
      // file has as it is, and the next Backspaces take its white space and its line break.
      const at = file.indexOf('two.') + 'two.'.length;
      const rest = file.slice(at);
      const { editor, shown } = run(file, at, ['Enter', 'Backspace', 'Backspace', 'Backspace']);
      expect(shown).toEqual([entered + rest, kept + rest, `${file.slice(0, at)}\n${rest}`, file]);
      expect(editor.getDoc()).toBe(file);
    },
  );

  it.each([
    ['a quote', '> - One two.\n\nNext.\n'],
    ['a quote that ends the file', '> - One two.\n'],
    ['a quote in a quote', '> > - One two.\n\nNext.\n'],
    ['a quote in a list item', '- > - One two.\n\nNext.\n'],
  ])(
    'keeps the new line of the last item of a list in %s when Backspace takes its bullet, as Track Changes off does (item 2)',
    (_, file) => {
      // The bullet made indentation leaves a blank line of the quote at its end, written plain; the
      // next Backspaces take its white space, its quote markers and its line break. The item went
      // back and forth between its bullet and its indentation, and Backspace never left it.
      const at = file.indexOf('two.') + 'two.'.length;
      const notices: string[] = [];
      const editor = load(file, {
        ids: ['q4gt', 'r5tw', 's6vx'],
        onNotice: (m) => notices.push(m),
      });
      const plain = load(file, { tracking: false });
      caret(editor, at);
      caret(plain, at);
      let back = false;
      for (const key of ['Enter', ...Array<string>(7).fill('Backspace')]) {
        press(editor, key);
        press(plain, key);
        expect(notices, key).toEqual([]);
        expect(newestView(editor.getDoc()).text.replace(/\n+$/, ''), key).toBe(
          plain.getDoc().replace(/\n+$/, ''),
        );
        back ||= editor.getDoc() === file;
      }
      expect(back).toBe(true);
    },
  );

  /** Lists whose last item another block follows with no blank line between them. */
  const LISTS_BEFORE_A_BLOCK = [
    ['a heading', '- One two.\n# Head\n'],
    ['a quote', '- One two.\n> Quote.\n'],
    ['a thematic break', '- One two.\n***\n'],
    ['a fence', '- One two.\n```\ncode\n```\n'],
    ['an HTML block', '- One two.\n<div>\nx\n</div>\n'],
    ['an HTML comment', '- One two.\n<!-- c -->\n'],
    ['a heading, after a numbered item', '1. One two.\n# Head\n'],
  ] as const;

  it.each(LISTS_BEFORE_A_BLOCK)(
    'gives the file back after Enter at the end of the last item of a list that %s follows, and Backspaces (#129)',
    (_, file) => {
      // The next block keeps apart from the item with no blank line in front of it: the line that
      // Backspace leaves blank stays plain, and the Backspace on its line break takes it out plain.
      // It was a join of that block onto the item.
      const at = file.indexOf('two.') + 'two.'.length;
      const rest = file.slice(at);
      const bullet = file.startsWith('1.') ? '2. ' : '- ';
      const { editor, shown } = run(file, at, ['Enter', 'Backspace', 'Backspace', 'Backspace']);
      expect(shown).toEqual([
        `${file.slice(0, at)}\n${bullet}${rest}`,
        `${file.slice(0, at)}\n${' '.repeat(bullet.length)}${rest}`,
        `${file.slice(0, at)}\n${rest}`,
        file,
      ]);
      expect(editor.getDoc()).toBe(file);
    },
  );

  // A paragraph that an HTML block follows directly: Enter there is refused, as on main (the line
  // after a paragraph's is read as one of its lines unless it starts a block that this reading
  // knows of).
  it.each(
    LISTS_BEFORE_A_BLOCK.filter(([what]) => !what.startsWith('an HTML') && !what.includes(',')).map(
      ([what, file]) => [what, file.slice(2)],
    ),
  )(
    'gives the file back after Enter at the end of a paragraph that %s follows, and Backspace (#129)',
    (_, file) => {
      // Enter writes a plain line break; Backspace took it out as a join of the next block onto the
      // paragraph, which the blank line had not kept apart in the original either.
      const at = file.indexOf('two.') + 'two.'.length;
      const { editor, shown } = run(file, at, ['Enter', 'Backspace']);
      expect(shown).toEqual([`${file.slice(0, at)}\n${file.slice(at)}`, file]);
      expect(editor.getDoc()).toBe(file);
    },
  );

  it.each([
    ['a quote', '> A long quote that\nwraps lazily.\n\n> Another quote.\n'],
    ['a quote in a quote', '> > A long quote that\nwraps lazily.\n\n> Another quote.\n'],
    ['a list in a quote', '> - A long item that\nwraps lazily.\n\n> Another quote.\n'],
    ['a paragraph, a line that looks like a fence after it', 'One two.\n\n```a`b`\n'],
    ['a paragraph, a line that looks like an HTML block after it', 'One two.\n\n<!-x\n'],
  ])(
    'joins with Backspace on the blank line, or Delete at the end of the line above, after %s (#129)',
    (_, file) => {
      // Without the blank line, the next line goes on with the block above: a quote with a lazy
      // line of the quote, a paragraph with a line that starts no block. Taking the blank line out
      // changes what is rendered: it is a join, tracked, as on main. It was taken out plain.
      const blank = file.indexOf('\n\n') + 1;
      for (const [at, key] of [
        [blank, 'Backspace'],
        [blank - 1, 'Block-Delete'],
      ] as const) {
        const { editor, shown } = run(file, at, [key]);
        const doc = editor.getDoc();
        expect(parse(doc).marks.length, key).toBeGreaterThan(0);
        expect(shown[0], key).toBe(file.replace(/\n\n(?:> )?/, ''));
        expect(originalView(doc).text, key).toBe(file);
        expectAlike(doc, key);
      }
    },
  );

  it.each([
    [
      'a quote whose last line is a no-break space',
      '> A long quote that\n\u00a0\n\n> Another quote.\n',
    ],
    [
      'a paragraph whose last line is an ideographic space, `===` below',
      'One two.\n\u3000\n\n===\n',
    ],
    ['a paragraph whose last line is a form feed, `---` below', 'One two.\n\f\n\n---\n'],
    ['a paragraph whose last line is an em space, code below', 'One two.\n\u2003\n\n    code\n'],
  ])(
    'joins with Backspace on the blank line, or Delete at the end of the line above, after %s (#129)',
    (_, file) => {
      // Only spaces and tabs make a line blank: the line of other white space is text, which goes
      // on with the block below once the blank line is gone. It is a join, tracked, as on main. It
      // was taken out plain, and the quotes merged or the paragraph became a heading or took the
      // code.
      const blank = file.indexOf('\n\n') + 1;
      // Delete in front of code joins nothing (design: block editing).
      const keys: [number, string][] = [[blank, 'Backspace']];
      if (!file.includes('    code')) keys.push([blank - 1, 'Block-Delete']);
      for (const [at, key] of keys) {
        const { editor } = run(file, at, [key]);
        const doc = editor.getDoc();
        expect(parse(doc).marks.length, key).toBeGreaterThan(0);
        expect(originalView(doc).text, key).toBe(file);
        expectAlike(doc, key);
      }
    },
  );

  it.each([
    ['a heading', 'One two.\n\n# Head\n'],
    ['a quote', 'One two.\n\n> Quote.\n'],
    ['a heading, after a lazy line of a quote', '> A long quote that\nwraps lazily.\n\n# Head\n'],
  ])('takes the blank line out plain with Backspace or Delete in front of %s (#129)', (_, file) => {
    // The blocks read the same with the blank line as without it: nothing that is rendered
    // changes, and the line break goes plain.
    const blank = file.indexOf('\n\n') + 1;
    // Delete at the end of the line above no longer reaches the hidden blank line: it joins the
    // block below into the paragraph (the block suite, `backspace-delete.test.ts`).
    for (const [at, key] of [[blank, 'Backspace']] as const) {
      const { editor, shown } = run(file, at, [key]);
      expect(shown, key).toEqual([file.replace('\n\n', '\n')]);
      expect(editor.getDoc(), key).toBe(file.replace('\n\n', '\n'));
    }
  });

  it.each([
    ['a bullet item', '- One two.\n\nNext.\n', '- One two.\n- '],
    ['a bullet item that ends the file', '- One two.\n', '- One two.\n- '],
    ['a numbered item', '1. One two.\n\nNext.\n', '1. One two.\n2. '],
    ['an item in the middle of a list', '- One two.\n- Three.\n', '- One two.\n- '],
  ])(
    'leaves the new item after Enter at the end of %s, a letter and Backspace (#129)',
    (_, file, entered) => {
      // Deleting the letter deleted the new item, as deleting all of a block's text does, and the
      // next letter went on the line below.
      const at = file.indexOf('two.') + 'two.'.length;
      const rest = file.slice(at);
      const { editor, shown } = run(file, at, ['Enter', '=x', 'Backspace', '=y']);
      expect(shown).toEqual([
        entered + rest,
        `${entered}x${rest}`,
        entered + rest,
        `${entered}y${rest}`,
      ]);
      expect(originalView(editor.getDoc()).text).toBe(file);
    },
  );

  it.each([
    ['a heading', '## One two\n\nNext.\n', '## One two'.length, ['Enter']],
    ['a heading that ends the file', '## One two\n', '## One two'.length, ['Enter']],
    [
      'a paragraph, after Enter twice',
      'One two.\n\nNext.\n',
      'One two.'.length,
      ['Enter', 'Enter'],
    ],
  ])(
    'gives the line breaks back with no change after %s, a letter and Backspace (#129)',
    (_, file, at, enter) => {
      // The letter is a block of its own. Deleting it deleted a line break of the file too.
      const enteredEditor = run(file, at, enter).editor;
      const entered = enteredEditor.getDoc();
      const { editor, shown } = run(file, at, [...enter, '=x', 'Backspace', '=y']);
      const lines = enter.length;
      const view = (letter: string) =>
        `${file.slice(0, at)}${'\n'.repeat(lines)}${letter}${file.slice(at)}`;
      // After Enter twice, the line the letter left is an empty paragraph, which the file never
      // gets (blocks/open.ts).
      expect(shown.slice(lines)).toEqual([view('x'), lines === 2 ? file : view(''), view('y')]);
      // The letter is gone with Backspace, and the line breaks Enter wrote are as they were.
      const back = run(file, at, [...enter, '=x', 'Backspace']).editor;
      expect(back.getDoc()).toBe(entered);
      expect(back.getParsed().marks).toEqual([]);
      // Rejected, the new letter gives the file as it was: the Return's breaks were in the
      // insertion, not the file's (#1826).
      expect(originalView(editor.getDoc()).text).toBe(originalView(entered).text);
    },
  );

  it.each([
    ['a quote', '> One.\n>\n> Two.\n', '> One.\n> \n>\n> Two.\n'],
    ['a quote in a quote', '> > One.\n> >\n> > Two.\n', '> > One.\n> > \n> >\n> > Two.\n'],
    ['a quote in a list item', '- > One.\n  >\n  > Two.\n', '- > One.\n  > \n  >\n  > Two.\n'],
  ])(
    'goes on with the paragraph of %s that another paragraph of the quote follows (item 5)',
    (_, file, entered) => {
      // Enter at the end of `One.` types the quote's `> `: a blank line of the quote, next to the
      // one that parts the paragraphs, written plain. It was refused.
      const at = file.indexOf('One.') + 'One.'.length;
      const { editor, shown } = run(file, at, ['Enter', '=x']);
      expect(shown[0]).toBe(entered);
      const line = entered.indexOf('\n', at + 1);
      expect(shown[1]).toBe(`${entered.slice(0, line)}x${entered.slice(line)}`);
      expect(originalView(editor.getDoc()).text).toBe(entered);
    },
  );

  it('refuses a keystroke whole when a part of it would fall inside a change another part made (#129)', () => {
    // Two deletions in one link destination, as two carets make them: the later one is widened to a
    // substitution of the whole destination, which the earlier one then falls inside. It was
    // dropped, with no notice.
    const file = 'See [it](https://example.org/path) now.\n';
    const notices: string[] = [];
    const editor = load(file, { ids: ['q4gt', 'r5tw'], onNotice: (m) => notices.push(m) });
    const a = file.indexOf('example');
    const b = file.indexOf('path');
    editor.view.dispatch({
      changes: [
        { from: a, to: a + 1 },
        { from: b, to: b + 1 },
      ],
      userEvent: 'delete',
    });
    expect(editor.getDoc()).toBe(file);
    expect(notices).toHaveLength(1);
  });

  it.for<[string, string]>([
    ['a quote', '> One.\n>\n> Two.\n'],
    ['a quote in a quote', '> > One.\n> >\n> > Two.\n'],
    ['a quote in a list item', '- > One.\n  >\n  > Two.\n'],
  ])(
    'gives what Track Changes off gives for Enter three times at the end of a paragraph of %s that another follows, and Backspaces (item 5)',
    ([, file]) => {
      // The third Enter on an empty quote line leaves the quote: the editor deletes the markers of
      // both blank lines in one keystroke. Each keystroke is as Track Changes off makes it. The
      // second deletion fell inside the substitution that the first wrote, and was dropped, with no
      // notice.
      const at = file.indexOf('One.') + 'One.'.length;
      const keys = ['Enter', 'Enter', 'Enter', ...Array<string>(4).fill('Block-Backspace')];
      const notices: string[] = [];
      const ids = ['q4gt', 'r5tw', 's6vx', 'w8nn', 'b2b2', 'm9tp'];
      const editor = load(file, { ids, onNotice: (m) => notices.push(m) });
      const plain = load(file, { tracking: false });
      caret(editor, at);
      caret(plain, at);
      const lines = (text: string) =>
        text
          .replace(/\n+$/, '')
          .split('\n')
          .map((line) => line.trimEnd())
          .join('\n');
      for (const key of keys) {
        press(editor, key);
        const doc = editor.getDoc();
        expect(notices, key).toEqual([]);
        press(plain, key);
        expect(lines(newestView(doc).text), key).toBe(lines(plain.getDoc()));
        expect(applyChanges(doc, acceptAll(doc)), key).toBe(newestView(doc).text);
        expect(applyChanges(doc, rejectAll(doc)), key).toBe(originalView(doc).text);
        expectAlike(doc, key);
      }
    },
  );

  it.each([
    ['a quote', '> One.\n>\n> Two.\n', ['> One.\n\n>\n> Two.\n']],
    [
      'a quote in a quote',
      '> > One.\n> >\n> > Two.\n',
      ['> > One.\n> \n> >\n> > Two.\n', '> > One.\n\n> >\n> > Two.\n'],
    ],
    [
      'a quote in a list item',
      '- > One.\n  >\n  > Two.\n',
      ['- > One.\n  \n  >\n  > Two.\n', '- > One.\n\n  >\n  > Two.\n'],
    ],
  ])(
    'takes the new line of %s out again with Backspace, after a letter and its Backspace too (item 5)',
    (_, file, parted) => {
      // Backspace takes the quote markers, which parts the quote as a reader sees it (tracked), and
      // then the line break, which gives the file back.
      const at = file.indexOf('One.') + 'One.'.length;
      const keys = ['Enter', ...parted.map(() => 'Backspace'), 'Backspace'];
      const { editor, shown } = run(file, at, keys);
      expect(shown.slice(1)).toEqual([...parted, file]);
      expect(editor.getDoc()).toBe(file);
      const again = run(file, at, ['Enter', '=x', 'Backspace', ...keys.slice(1)]).editor;
      expect(again.getDoc()).toBe(file);
    },
  );
});

describe("typing at the start of a block's text under another person's block change (format §2.6)", () => {
  const bo = { handle: 'bo', name: 'Bo Chen' };
  const STACKED =
    "This change of a block's type can't be rejected while another change starts the block. Decide that one first.";
  /** Ada's change of the block that holds `Title here`, as the file has it. */
  function changed(base: string, op: FormatOp): string {
    const at = base.indexOf('Title here');
    const range = { from: at, to: at + 'Title here'.length };
    const ctx = { author: ada, time: '2026-10-31T09:30Z', random: randomIds('m2bd') };
    return applyChanges(base, trackedFormat(base, range, op, ctx).changes);
  }
  const decide = (text: string, id: string, how: typeof accept) =>
    applyChanges(text, how(text, id));

  // The arrow keys and Home leave the caret on the left of the hidden opener of an item's or a
  // quote's block change, or on its right; typing there goes behind it either way. Each row: the
  // file once `x` is typed, whether ArrowRight stops on the left of the opener, and whether Home
  // puts the caret where text can be typed: since #2309 it rests past an item's bullet and a
  // quote's marks, never in front of them, so x is written in every row.
  it.each([
    [
      'p to ul',
      'Intro\n\nTitle here\n\nEnd\n',
      { kind: 'block', to: 'ul' },
      'Intro\n\n- <!--fmt m2bd was=p-->\n  <!--ins k3x9-->\n  x<!--/k3x9-->Title here<!--/m2bd-->\n\nEnd',
      true,
      true,
    ],
    [
      'ul to ol',
      'Intro\n\n- Title here\n\nEnd\n',
      { kind: 'block', to: 'ol' },
      'Intro\n\n1. <!--fmt m2bd was=ul-->\n   <!--ins k3x9-->\n   x<!--/k3x9-->Title here<!--/m2bd-->\n\nEnd',
      true,
      true,
    ],
    [
      'ul to task',
      'Intro\n\n- first\n- Title here\n\nEnd\n',
      { kind: 'block', to: 'task' },
      'Intro\n\n- first\n- [ ] <!--fmt m2bd was=ul-->\n  <!--ins k3x9-->\n  x<!--/k3x9-->Title here<!--/m2bd-->\n\nEnd',
      true,
      true,
    ],
    [
      'p to quote',
      'Intro\n\nTitle here\n\nEnd\n',
      { kind: 'block', to: 'quote' },
      'Intro\n\n> <!--fmt m2bd was=p-->\n>\n> <!--ins k3x9-->\n>\n> x<!--/k3x9-->Title here<!--/m2bd-->\n\nEnd',
      false,
      true,
    ],
    [
      'quote to p',
      'Intro\n\n> Title here\n\nEnd\n',
      { kind: 'block', to: 'p' },
      'Intro\n\n<!--fmt m2bd was=quote-->\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->Title here<!--/m2bd-->\n\nEnd',
      false,
      true,
    ],
    [
      'h2 to p',
      'Intro\n\n## Title here\n\nEnd\n',
      { kind: 'block', to: 'p' },
      'Intro\n\n<!--fmt m2bd was=h2-->\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->Title here<!--/m2bd-->\n\nEnd',
      false,
      true,
    ],
  ] as const)('%s', (_, base, op, typedFile, arrowLeft, homeTypes) => {
    const doc = changed(base, op);
    const view = newestView(doc);
    const at = view.text.indexOf('Title here');
    const left = view.map.toSource(at, -1);
    const lineStart = doc.lastIndexOf('\n', left - 1) + 1;
    for (const how of ['ArrowRight', 'Home'] as const) {
      const notices: string[] = [];
      const editor = load(doc, { author: bo, ids: ['k3x9'], onNotice: (m) => notices.push(m) });
      if (how === 'ArrowRight') {
        // From the end of the line before onto the text, over the bullet and the hidden markers.
        caret(editor, lineStart - 1);
        for (let n = 0; n < 8 && head(editor) < left; n++) press(editor, 'ArrowRight');
        // In an item or a quote the caret stops on the left of the opener, or in its carrier.
        expect(head(editor) < view.map.toSource(at, 1), how).toBe(arrowLeft);
      } else {
        caret(editor, doc.indexOf('here'));
        press(editor, 'Home');
      }
      type(editor, 'x');
      if (how === 'Home' && !homeTypes) {
        // Home puts the caret in front of the bullet, where no change goes in any list item.
        // Where no fine form has a place for it, the item is replaced (format §3.12).
        if (docText(editor) === doc) {
          expect(head(editor), how).toBe(lineStart);
          expect(notices.at(-1), how).toMatch(/^Changes in front of a line's bullet/);
        } else {
          expect(docText(editor), how).toContain('<!--sub ');
        }
        continue;
      }
      expect(body(editor).trimEnd(), how).toBe(typedFile);
      // Every order of deciding reads as the decisions say: Ada's change is rejected once Bo's
      // insertion is decided, either way, and before that rejecting it says why it can't be.
      const typed = docText(editor);
      const asTyped = base.replace('Title here', 'xTitle here');
      const adas = applyChanges(doc, acceptAll(doc));
      for (const [first, then, end] of [
        [accept, accept, newestView(typed).text],
        [accept, reject, asTyped],
        [reject, accept, adas],
        [reject, reject, base],
      ] as const) {
        expect(decide(decide(typed, 'k3x9', first), 'm2bd', then), how).toBe(end);
        if (then === accept) {
          expect(decide(decide(typed, 'm2bd', accept), 'k3x9', first), how).toBe(end);
        }
      }
      expect(() => reject(typed, 'm2bd'), how).toThrow(STACKED);
      expect(applyChanges(typed, rejectAll(typed)), how).toBe(base);
      expect(applyChanges(typed, acceptAll(typed)), how).toBe(newestView(typed).text);
    }
  });
});

describe('where the caret goes after the format changes more than the edit', () => {
  /** The newest text before the caret. */
  const newestBeforeCaret = (editor: Editor) => {
    const view = newestView(editor.getParsed().text);
    return view.text.slice(0, view.map.fromSource(head(editor)));
  };

  it('stays at a deletion that the format widened to a whole link destination', () => {
    const editor = load('See [docs](http://example.com/a/b) now.\n', { ids: ['q4gt', 'r5tw'] });
    caret(editor, 'See [docs](http://example.com/a/'.length);
    press(editor, 'Backspace');
    expect(newestBeforeCaret(editor)).toBe('See [docs](http://example.com/a');
    press(editor, 'Backspace');
    expect(newestView(editor.getParsed().text).text).toBe(
      'See [docs](http://example.com/b) now.\n',
    );
  });

  it('stays at a deletion forward in a link destination', () => {
    const editor = load('See [docs](http://example.com/a/b) now.\n', { ids: ['q4gt', 'r5tw'] });
    caret(editor, 'See [docs](http://example.com/'.length);
    press(editor, 'Delete');
    press(editor, 'Delete');
    expect(newestView(editor.getParsed().text).text).toBe(
      'See [docs](http://example.com/b) now.\n',
    );
    expect(newestBeforeCaret(editor)).toBe('See [docs](http://example.com/');
  });

  it.each([
    ['an item', '- alpha\n- beta\n- gamma\n', '- beta', '- delta', '- alpha\n- delta'],
    ['a heading', '## Install\n\nRun it.\n', '## Install', '## Setup', '## Setup'],
  ])(
    'goes after pasted text that repeats the prefix of %s it replaces',
    (_, doc, old, paste, before) => {
      const editor = load(doc, { ids: ['q4gt'] });
      editor.view.dispatch({
        selection: { anchor: doc.indexOf(old), head: doc.indexOf(old) + old.length },
      });
      editor.view.dispatch(editor.view.state.replaceSelection(paste), { userEvent: 'input.paste' });
      expect(newestBeforeCaret(editor)).toBe(before);
    },
  );

  it('goes after text typed over a whole item, which the next item keeps its bullet in front of', () => {
    const doc = '- alpha\n- beta\n- gamma\n';
    const editor = load(doc, { ids: ['q4gt', 'r5tw'] });
    editor.view.dispatch({
      selection: { anchor: doc.indexOf('- beta'), head: doc.indexOf('- gamma') },
    });
    type(editor, 'x');
    expect(newestView(editor.getParsed().text).text).toBe('- alpha\n- xgamma\n');
    expect(newestBeforeCaret(editor)).toBe('- alpha\n- x');
  });

  it('stays where a letter in front of the same letter was deleted', () => {
    const editor = load('One aab.\n', { ids: ['q4gt'] });
    caret(editor, 'One a'.length);
    press(editor, 'Backspace');
    expect(newestBeforeCaret(editor)).toBe('One ');
  });

  it.each([
    ['no final line break', 'Hello world'],
    ['a final line break', 'Hello world\n'],
    ['a blank line at the end', 'Hello world\n\n'],
  ])('follows typing in a file with %s, whose first tracked edit writes the ledger', (_, doc) => {
    const editor = load(doc, { ids: ['q4gt'] });
    caret(editor, 'Hel'.length);
    type(editor, 'x');
    type(editor, 'y');
    expect(newestView(editor.getParsed().text).text.trimEnd()).toBe('Helxylo world');
    expect(newestBeforeCaret(editor)).toBe('Helxy');
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
  });

  it.each([
    ['list items', '- one\n- two\n', ' ', '- one '],
    ['list items, with a comma', '- one\n- two\n', ', ', '- one, '],
    ['list items, with a word', '- one\n- two\n', ' and ', '- one and '],
    ['numbered items', '1. one\n2. two\n', ' ', '1. one '],
    ['quote lines', '> one\n> two\n', ' ', '> one '],
  ])('goes after text typed over the line break between %s', (_, doc, typed, before) => {
    const editor = load(doc, { ids: ['q4gt', 'r5tw'] });
    const at = doc.indexOf('\n');
    editor.view.dispatch({ selection: { anchor: at, head: at + 1 } });
    type(editor, typed);
    expect(newestBeforeCaret(editor)).toBe(before);
  });

  it('goes after pasted line breaks, over the last heading of a file with a ledger', () => {
    // The format keeps the heading's prefix, so the pasted text doesn't follow the text before it.
    const doc = withLedger('Intro <!--ins b2b2-->now<!--/b2b2-->.\n\n## Head', { b2b2: 'bo' });
    const editor = load(doc, { ids: ['q4gt', 'r5tw'] });
    const at = doc.indexOf('## Head');
    editor.view.dispatch({ selection: { anchor: at, head: at + '## Head'.length } });
    editor.view.dispatch(editor.view.state.replaceSelection('x\n\n'), { userEvent: 'input.paste' });
    expect(newestView(editor.getParsed().text).text).toBe('Intro now.\n\n## x\n\n\n');
    expect(newestBeforeCaret(editor)).toBe('Intro now.\n\n## x\n\n');
  });

  it('goes after text typed between a bullet and its space, which the text follows', () => {
    const editor = load('Intro.\n\n- alpha\n- beta\n', { ids: ['q4gt', 'r5tw'] });
    caret(editor, 'Intro.\n\n-'.length);
    type(editor, 'ab');
    expect(newestView(editor.getParsed().text).text).toBe('Intro.\n\n- abalpha\n- beta\n');
    expect(newestBeforeCaret(editor)).toBe('Intro.\n\n- ab');
  });

  it('goes to the next block after a paragraph break pasted in someone’s inserted paragraph', () => {
    // The rest of Bo's paragraph becomes a block of its own, its opener on a line of its own.
    const doc = withLedger('Intro.\n\n<!--ins b2b2-->\n\nA new paragraph.<!--/b2b2-->\n\nEnd.', {
      b2b2: 'bo',
    });
    const editor = load(doc, { ids: ['q4gt', 'r5tw', 's6vx'] });
    caret(editor, doc.indexOf('.<!--/b2b2-->'));
    editor.view.dispatch(editor.view.state.replaceSelection('end.\n\n'), {
      userEvent: 'input.paste',
    });
    expect(newestView(editor.getParsed().text).text).toBe(
      'Intro.\n\nA new paragraphend.\n\n.\n\nEnd.\n',
    );
    expect(newestBeforeCaret(editor)).toBe('Intro.\n\nA new paragraphend.\n\n');
  });

  it('goes after text typed over the break between a paragraph and a heading', () => {
    const editor = load('Intro.\n\n## Head\n', { ids: ['q4gt', 'r5tw'] });
    editor.view.dispatch({ selection: { anchor: 'Intro.'.length, head: 'Intro.\n\n'.length } });
    type(editor, ' ');
    expect(newestBeforeCaret(editor)).toBe('Intro. ');
  });

  it('goes after text ending in a space typed over the end of the text from inside a bullet', () => {
    // The format keeps the bullet, so the typed text doesn't follow the text before the edit.
    const doc = '- alpha\n- beta\n';
    const editor = load(doc, { ids: ['q4gt', 'r5tw'] });
    editor.view.dispatch({
      selection: { anchor: doc.indexOf('- beta') + 1, head: doc.length - 1 },
    });
    type(editor, '- ');
    expect(newestView(editor.getParsed().text).text).toBe('- alpha\n- - \n');
    expect(newestBeforeCaret(editor)).toBe('- alpha\n- - ');
  });

  it('goes after a letter typed in front of the same letter', () => {
    const editor = load('One aab.\n', { ids: ['q4gt'] });
    caret(editor, 'One '.length);
    type(editor, 'a');
    expect(newestBeforeCaret(editor)).toBe('One a');
  });
});

describe('every way to change text', () => {
  const doc = 'One two three.\n\nFour five.\n';

  /** With Track Changes on: rejecting every change gives back the text the edit was made to. */
  function expectTracked(editor: Editor): void {
    expect(editor.getDoc()).not.toBe(doc);
    expect(originalView(editor.getDoc()).text).toBe(doc);
  }

  it('tracks a drop', () => {
    const editor = load(doc, { ids: ['q4gt'] });
    editor.view.dispatch({ changes: { from: 4, insert: 'big ' }, userEvent: 'input.drop' });
    expectTracked(editor);
  });

  it('tracks text moved by dragging it', () => {
    const editor = load(doc, { ids: ['q4gt', 'r5tw'] });
    editor.view.dispatch({
      changes: [
        { from: 4, to: 8 },
        { from: 20, insert: 'two ' },
      ],
      userEvent: 'move.drop',
    });
    expectTracked(editor);
  });

  it('tracks a cut', () => {
    // What CodeMirror's cut handler dispatches, which needs the page's selection in the editor.
    const editor = load(doc, { ids: ['q4gt'] });
    editor.view.dispatch({ changes: { from: 4, to: 8 }, userEvent: 'delete.cut' });
    expectTracked(editor);
  });

  it.each([
    ['indents', 'Mod-]'],
    ['comments out', 'Mod-/'],
  ])('tracks or refuses what a command that %s does', (_, key) => {
    const notices: string[] = [];
    const editor = load(doc, {
      ids: ['q4gt', 'r5tw', 'm2bd', 'p3qz'],
      onNotice: (m) => notices.push(m),
    });
    caret(editor, 2);
    expect(press(editor, key)).toBe(true);
    if (key === 'Mod-]') {
      // The indent is a replacement of the paragraph (format §3.12).
      expect(editor.getDoc()).toContain('<!--sub ');
      expect(notices).toEqual([widenedNotice(['block'])]);
      return;
    }
    // The format can't mark a comment at the start of a paragraph's line, so it is refused.
    expect(editor.getDoc()).toBe(doc);
    expect(notices).toHaveLength(1);
  });

  it('tracks or refuses re-indenting', () => {
    // What indentSelection dispatches; Markdown's indentation rarely gives it anything to change.
    const notices: string[] = [];
    const editor = load(doc, { ids: ['q4gt', 'r5tw'], onNotice: (m) => notices.push(m) });
    editor.view.dispatch({ changes: { from: 0, insert: '  ' }, userEvent: 'indent' });
    // A replacement of the paragraph (format §3.12).
    expect(editor.getDoc()).toContain('<!--sub ');
    expect(notices).toEqual([widenedNotice(['block'])]);
  });

  it('comments out as a plain edit with tracking off', () => {
    const editor = load(doc, { tracking: false });
    caret(editor, 2);
    press(editor, 'Mod-/');
    expect(editor.getDoc()).toBe('<!-- One two three. -->\n\nFour five.\n');
  });
});

describe('the ledger', () => {
  const ledgerStart = parse(fixture).ledgerRange!.from;

  it('keeps the caret off the line after the hidden ledger when Plain is left', () => {
    const editor = load(fixture, { view: 'raw', tracking: false });
    caret(editor, fixture.lastIndexOf('-->'));
    editor.setViewMode('redlines');
    expect(head(editor)).toBe(ledgerStart);
  });

  it('keeps the caret off the empty line after the hidden ledger', () => {
    const editor = load(fixture);
    caret(editor, fixture.length);
    expect(head(editor)).toBe(ledgerStart);
    editor.view.dispatch({ selection: { anchor: 0, head: fixture.length }, userEvent: 'select' });
    expect(editor.view.state.selection.main).toMatchObject({ anchor: 0, head: ledgerStart });
  });

  it('never types after the ledger', () => {
    const editor = load(fixture, { ids: ['q4gt'] });
    caret(editor, ledgerStart);
    type(editor, ' New.');
    expect(body(editor).endsWith('<!--ins q4gt--> New.<!--/q4gt-->')).toBe(true);
    // An edit that reaches past the body, as one from a drop would, stops at it.
    editor.view.dispatch({
      changes: { from: editor.view.state.doc.length, insert: 'After.' },
      userEvent: 'input.drop',
    });
    expect(editor.getParsed().ledgerRange?.to).toBe(editor.view.state.doc.length - 1);
    expect(body(editor).endsWith('<!--ins q4gt--> New.After.<!--/q4gt-->')).toBe(true);
  });

  it('keeps the ledger when the text up to the end is selected and typed over', () => {
    const editor = load(fixture, { ids: ['q4gt', 'r5tw'] });
    selectAll(editor.view);
    expect(editor.view.state.selection.main).toMatchObject({ anchor: 0, head: ledgerStart });
    editor.view.dispatch({
      selection: { anchor: fixture.indexOf(', after the'), head: fixture.length },
      userEvent: 'select',
    });
    type(editor, ' Hello.');
    const parsed = editor.getParsed();
    expect(parsed.ledgerRange?.to).toBe(editor.view.state.doc.length - 1);
    expect(Object.keys(parsed.ledger.marks)).toEqual(expect.arrayContaining(['p7qd', 'w2rf']));
    expect(newestView(editor.getDoc()).text).toBe(
      '# Launch plan\n\nWe will ship the new importer in April Hello.\n',
    );
  });
});

describe('composition', () => {
  /** What an input method sends while composing. */
  function compose(editor: Editor, from: number, to: number, text: string, first = false): void {
    editor.view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      userEvent: first ? 'input.type.compose.start' : 'input.type.compose',
    });
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
  const composing = (editor: Editor, on: boolean) => {
    (editor.view as unknown as { inputState: { composing: number } }).inputState.composing = on
      ? 1
      : -1;
  };

  it('tracks composed text once the composition ends', async () => {
    const doc = 'Gruss aus Kln.\n';
    const at = doc.indexOf('ln.');
    const editor = load(doc, { ids: ['q4gt'] });
    composing(editor, true);
    compose(editor, at, at, '¨', true);
    compose(editor, at, at + 1, 'ö');
    await tick();
    // Untracked while the input method works on it, which rewriting it would break.
    expect(docText(editor)).toBe('Gruss aus Köln.\n');
    composing(editor, false);
    editor.view.contentDOM.dispatchEvent(new Event('compositionend', { bubbles: true }));
    await tick();
    expect(body(editor)).toBe('Gruss aus K<!--ins q4gt-->ö<!--/q4gt-->ln.');
    expect(head(editor)).toBe(body(editor).indexOf('<!--/q4gt-->'));
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
  });

  it('switches Clean to Redlines when the composed text is a suggestion', async () => {
    // The file has redlines already, so only the tracked edit can switch the view.
    const doc = withLedger('Gruss aus <!--ins b2b2-->der <!--/b2b2-->Kln.', { b2b2: 'bo' });
    const editor = load(doc, { view: 'clean', ids: ['q4gt'] });
    const at = doc.indexOf('ln.');
    compose(editor, at, at, 'ö', true);
    await tick();
    expect(body(editor)).toContain('K<!--ins q4gt-->ö<!--/q4gt-->ln.');
    expect(editor.getUiState().view).toBe('redlines');
  });

  it('switches Clean to the markup view when the composed text is a suggestion', async () => {
    const doc = withLedger('Gruss aus <!--ins b2b2-->der <!--/b2b2-->Kln.', { b2b2: 'bo' });
    const editor = load(doc, { view: 'clean', ids: ['q4gt'], markupView: 'simple' });
    const at = doc.indexOf('ln.');
    compose(editor, at, at, 'ö', true);
    await tick();
    expect(editor.getUiState().view).toBe('simple');
  });

  it('moves text composed at the end of an insertion out of it, with Track Changes off', async () => {
    const doc = withLedger('Gruss <!--ins b2b2-->aus<!--/b2b2--> Koln.', { b2b2: 'bo' });
    const at = doc.indexOf('<!--/b2b2-->');
    const editor = load(doc, { tracking: false });
    composing(editor, true);
    compose(editor, at, at, '¨', true);
    compose(editor, at, at + 1, 'é');
    await tick();
    // As the input method put it while it works on it.
    expect(docText(editor)).toBe(doc.replace('aus<', 'ausé<'));
    composing(editor, false);
    editor.view.contentDOM.dispatchEvent(new Event('compositionend', { bubbles: true }));
    await tick();
    expect(body(editor)).toBe('Gruss <!--ins b2b2-->aus<!--/b2b2-->é Koln.');
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
  });

  it('leaves text composed in plain text as it is, with Track Changes off', async () => {
    const doc = 'Gruss aus Kln.\n';
    const at = doc.indexOf('ln.');
    const editor = load(doc, { tracking: false });
    compose(editor, at, at, 'ö', true);
    await tick();
    expect(editor.getDoc()).toBe('Gruss aus Köln.\n');
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
  });

  describe('a pipe composed in a table cell is written as \\|, as a typed one is', () => {
    const doc = '| a | b |\n| - | - |\n| one | two |\n';
    const finish = async (editor: Editor) => {
      composing(editor, false);
      editor.view.contentDOM.dispatchEvent(new Event('compositionend', { bubbles: true }));
      await tick();
    };

    for (const tracking of [true, false]) {
      it(`at the end of the composition, Track Changes ${tracking ? 'on' : 'off'}`, async () => {
        const at = doc.indexOf('one') + 1;
        const notices: string[] = [];
        const editor = load(doc, {
          tracking,
          ids: ['q4gt'],
          onNotice: (message) => notices.push(message),
        });
        composing(editor, true);
        compose(editor, at, at, '¨', true);
        compose(editor, at, at + 1, '|');
        await tick();
        await finish(editor);
        // Never refused, never taken back.
        expect(notices).toEqual([]);
        expect(docText(editor)).toContain(
          tracking ? 'o<!--ins q4gt-->\\|<!--/q4gt-->ne' : 'o\\|ne',
        );
        expect(docText(editor)).not.toContain('o|ne');
        expect(docText(editor)).not.toContain('<!--ins q4gt-->|');
        const parsedRows = newestView(editor.getDoc()).text.split('\n');
        expect(parsedRows[2]).toBe('| o\\|ne | two |');
        undo(editor.view);
        expect(editor.getDoc()).toBe(doc);
      });
    }

    it('leaves a pipe that is escaped already, and text outside a cell', async () => {
      const at = doc.indexOf('one') + 1;
      const editor = load(doc, { tracking: false });
      editor.view.dispatch({ changes: { from: at, insert: '\\' } });
      composing(editor, true);
      compose(editor, at + 1, at + 1, '|', true);
      await tick();
      await finish(editor);
      expect(docText(editor)).toContain('o\\|ne');
      expect(docText(editor)).not.toContain('\\\\|');
      const prose = load('Hello world.\n', { tracking: false });
      composing(prose, true);
      compose(prose, 5, 5, '|', true);
      await tick();
      await finish(prose);
      expect(prose.getDoc()).toBe('Hello| world.\n');
    });
  });

  it('puts composed text that Track Changes refuses back as it was', async () => {
    const notices: string[] = [];
    const doc = 'Run `make` now.\n';
    const editor = load(doc, { ids: ['q4gt'], onNotice: (message) => notices.push(message) });
    compose(editor, doc.indexOf('make'), doc.indexOf('make'), 'é', true);
    await tick();
    expect(editor.getDoc()).toBe(doc);
    expect(notices).toHaveLength(1);
  });
});

describe("text typed after another person's pending line break (#107, #276)", () => {
  // Another person's split, then text or a block's opener at the start of the line after its break:
  // written, as the replacement of the block that holds the split, and never refused.
  it.each([
    ['a paragraph', 'alpha<!--split b2b2-->\nbeta'],
    ['a list item', '- alpha<!--split b2b2-->\n  beta'],
    ['a paragraph after a blank line', 'alpha<!--split b2b2-->\n\nbeta'],
    ['a quote', '> alpha<!--split b2b2-->\n>\n> beta'],
    ['a quote in a list item', '- > alpha<!--split b2b2-->\n  >\n  > beta'],
  ])('is written in %s', (name, text) => {
    for (const typed of ['x', ' ', '## x', '- x', '> x', '1. x']) {
      const file = withLedger(text, { b2b2: 'bo' });
      const editor = load(file, { ids: ['q4gt', 'r5tw', 's6vx', 't7wz'] });
      const before = newestView(file).text;
      const place = before.indexOf('beta');
      caret(editor, file.indexOf('beta'));
      type(editor, typed);
      // A space at the start of a paragraph's or a quote's text after a blank line, which no
      // reader shows, is written as nothing, where the block's replacement took Bo's split into
      // its old text (#2302): in these three, the file stays as it was.
      const nothing = ['a paragraph after a blank line', 'a quote', 'a quote in a list item'];
      if (typed === ' ' && nothing.includes(name)) {
        expect(docText(editor), name).toBe(file);
        continue;
      }
      expect(newestView(docText(editor)).text, `${name}: ${typed}`).toBe(
        `${before.slice(0, place)}${typed}${before.slice(place)}`,
      );
      // The split is still pending, whoever's change holds it now.
      expect(docText(editor), `${name}: ${typed}`).toContain('b2b2: {by: bo');
    }
  });
});

describe('a tracked edit with no one named (#1601)', () => {
  it('throws the words that send the person to Preferences', () => {
    expect(NEEDS_AUTHOR).toBe('Add your name in Preferences to track changes.');
    expect(() => contextFor(EditorState.create({ doc: 'Hello.\n' }))).toThrow(NEEDS_AUTHOR);
  });
});
