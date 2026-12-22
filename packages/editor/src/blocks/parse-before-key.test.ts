// @vitest-environment happy-dom
// A key, typing and a command judge their block on a tree that reaches it (#2115, #2172).
import * as language from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { openBlock } from './open.ts';
import { runScript, type Script, shorten } from './script.ts';
import { throughNextBlock, treeThrough } from './structure.ts';

// The script harness parses the document to the end before every step, as a browser's idle time
// does between a person's keys: while `stalled` is set it doesn't (its own parse, of 5 s, is
// skipped; the editor's are not).
let stalled = false;
vi.mock('@codemirror/language', async (original) => {
  const actual = await original<typeof language>();
  return {
    ...actual,
    forceParsing: (...args: Parameters<typeof actual.forceParsing>) =>
      stalled && args[2] === 5000 ? false : actual.forceParsing(...args),
  };
});

/** A clock that jumps 25 ms at every reading, as a machine that stalls does (#2121): every
 * parse with a time budget stops after its first piece of work. */
function stall(): void {
  stalled = true;
  let clock = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => (clock += 25));
}

afterEach(() => {
  stalled = false;
  vi.restoreAllMocks();
});

const LF = (text: string) => text.replaceAll('⏎', '\n');

/** The three shapes of the issues, in the script's notation. */
const SHAPES: Script[] = [
  {
    name: 'a # typed in a heading just typed (#2115)',
    doc: 'One.⏎⏎Two‸',
    keys: [
      'Enter',
      { type: '## New' },
      ...Array.from({ length: 5 }, () => 'ArrowLeft' as const),
      { type: '#' },
    ],
    tc: true,
    expect: { file: 'One.⏎⏎Two<ins><split>⏎⏎### New</ins>' },
  },
  {
    name: "a paragraph emptied after a split of the author's own and a line of room (#2172, #2115)",
    doc: 'One<split>‸⏎⏎two.⏎⏎Next.',
    keys: ['Enter', 'Enter', { type: 'X' }, 'Backspace'],
    tc: true,
    expect: { file: 'One<ins><split>⏎⏎&nbsp;</ins><split>⏎⏎two.⏎⏎Next.' },
  },
];

/** Paragraphs before each caller's shape, so that a parse stopped short ends before it. */
const BEFORE = Array.from({ length: 200 }, (_, k) => `Paragraph ${k} of the text before.⏎⏎`).join(
  '',
);

/**
 * Every caller that judges a block on the tree (the PR's list), by a key that reaches it, with
 * Track Changes on and off: the file each gives on a normal clock, after `BEFORE`. On the jumping
 * clock each gave another file before the parse went through the key's block.
 */
const CALLERS: [string, string, Script['keys'], on: string, off: string][] = [
  [
    'joins.ts: Backspace at a paragraph under a list',
    '- a⏎- b⏎⏎‸Para.',
    ['Backspace'],
    '- a⏎- b<del ⏎⏎>Para.',
    '- a⏎- bPara.',
  ],
  [
    'joins.ts: Delete at the end of a quoted line',
    '> one‸⏎> two',
    ['Delete'],
    '> one<del ⏎> >two',
    '> onetwo',
  ],
  [
    'joins.ts: Backspace into a heading',
    '# Head⏎⏎‸Para.',
    ['Backspace'],
    '# Head<del ⏎⏎>Para.',
    '# HeadPara.',
  ],
  [
    'open.ts, table: Return at the end of a table and a letter',
    '| a |⏎| - |⏎| b |‸',
    ['Enter', { type: 'x' }],
    '| a |⏎| - |⏎| b<ins><br>x</ins> |',
    '| a |⏎| - |⏎| b<br>x |',
  ],
  [
    'edits.ts: Return in a list item and a letter',
    '- a‸⏎- b',
    ['Enter', { type: 'c' }],
    '- a<ins><split>⏎- c</ins>⏎- b',
    '- a⏎- c⏎- b',
  ],
  [
    'edits.ts: Return in bold',
    'a **bo‸ld** c',
    ['Enter'],
    'a **bo<ins>**<split>⏎⏎**</ins>ld** c',
    'a **bo**⏎⏎**ld** c',
  ],
  [
    'edits.ts: Return at the start of bold',
    'a **‸bold** c',
    ['Enter'],
    'a <split>⏎⏎**bold** c',
    'a ⏎⏎**bold** c',
  ],
  [
    'structure.ts: Return in a heading and a letter',
    '# Head‸⏎⏎Para.',
    ['Enter', { type: 'x' }],
    '# Head<ins><split>⏎⏎x</ins>⏎⏎Para.',
    '# Head⏎⏎x⏎⏎Para.',
  ],
  [
    'structure.ts: Shift-Return in a paragraph and a letter',
    'a‸⏎b',
    ['Shift-Enter', { type: 'x' }],
    'a<sub ⏎b>\\⏎xb</sub>',
    'a\\⏎xb',
  ],
  [
    'structure.ts: Tab in a list item',
    '- a⏎- b‸',
    ['Tab'],
    '- a⏎  - <fmt was=indent=0>⏎    b</fmt>',
    '- a⏎  - b',
  ],
  [
    'typed.ts: a rule typed alone and Return',
    'Text.⏎⏎‸',
    [{ type: '---' }, 'Enter'],
    'Text.⏎⏎<ins>⏎⏎---</ins>',
    'Text.⏎⏎---',
  ],
  [
    'typing.ts (`splitsFromText`): a letter in the paragraph Return opened',
    'One.‸⏎⏎Two.',
    ['Enter', 'Enter', { type: 'X' }],
    'One.<ins><split>⏎⏎&nbsp;<split>⏎⏎X</ins>⏎⏎Two.',
    'One.⏎⏎&nbsp;⏎⏎X⏎⏎Two.',
  ],
  [
    'typing.ts: Return twice after a table and a letter',
    '| a |⏎| - |⏎| b |‸⏎⏎Next.',
    ['Enter', 'Enter', { type: 'X' }],
    '| a |⏎| - |⏎| b<ins><br><br>X</ins> |⏎⏎Next.',
    '| a |⏎| - |⏎| b<br><br>X |⏎⏎Next.',
  ],
  [
    'commands.ts: a command run by the registry (Bold over a bold word), which parses first',
    'a **[bold]** c',
    [{ command: 'format.bold' }],
    'a <fmt -bold>bold</fmt> c',
    'a bold c',
  ],
];

const callerRows: Script[] = CALLERS.flatMap(([name, doc, keys, on, off]) =>
  [true, false].map((tc) => ({
    name: `${name}, Track Changes ${tc ? 'on' : 'off'}`,
    doc: BEFORE + doc,
    keys,
    tc,
    expect: { file: LF(BEFORE) + LF(tc ? on : off) },
  })),
);

const body = (row: Script) =>
  shorten(runScript(row, { light: true }).file.replace(/\n*<!-- redlines[^]*$/, ''));

/**
 * The empty item's take-back after a decision reads the list in `tightListAround` (open.ts) on
 * the state the decision made (#2172): the editor parsed when made, and nothing after.
 */
function tightList(): void {
  const doc =
    '<!--ins b2b2-->Top<!--/b2b2-->.⏎⏎- one⏎- ⏎- two⏎⏎After.⏎⏎<!-- redlines⏎version: 1⏎marks:⏎' +
    '  b2b2: {by: bo, at: 2026-11-01T10:00Z}⏎-->⏎';
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, { doc: LF(doc), author: { handle: 'ada', name: 'Ada Lovelace' } }),
  );
  try {
    editor.view.dispatch({ selection: { anchor: LF(doc).indexOf('- \n') + 2 } });
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    expect(runScopeHandlers(editor.view, enter, 'editor')).toBe(true);
    expect(openBlock(editor.view.state)).not.toBeNull();
    editor.accept('b2b2');
    editor.view.dispatch({ selection: { anchor: 0 }, userEvent: 'select' });
    expect(editor.view.state.doc.toString()).toBe(LF('Top.⏎⏎- one⏎- two⏎⏎After.⏎'));
  } finally {
    editor.destroy();
    parent.remove();
  }
}

/**
 * The page's paragraph and line break inputs (dictation, Voice Control, an input method's Return),
 * which reach the editor as `beforeinput`, not as keys, at the end of a table's last row after
 * `BEFORE`: a `<br>` in the cell, as Return gives. Unhandled, the browser's own break would go
 * into the row.
 */
function inputBreak(inputType: 'insertParagraph' | 'insertLineBreak', tracking: boolean): void {
  const doc = LF(BEFORE) + '| a |\n| - |\n| b |';
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking,
  });
  try {
    if (!stalled) language.forceParsing(editor.view, doc.length, 5000);
    editor.view.dispatch({ selection: { anchor: doc.length - 2 } });
    const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true });
    editor.view.contentDOM.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    const file = shorten(editor.getDoc().replace(/\n*<!-- redlines[^]*$/, ''));
    expect(file.slice(LF(BEFORE).length)).toBe(
      tracking ? '| a |\n| - |\n| b<ins><br></ins> |' : '| a |\n| - |\n| b<br> |',
    );
  } finally {
    editor.destroy();
    parent.remove();
  }
}

/**
 * Backspace after the first character of a wrapped row keeps the caret on that row (#1555), on the
 * first key at the end of a long document, whose parse puts a new state in the view before the key
 * (`wrap-caret.ts` notes the row by the document and the selection, not the state). The rows are
 * the test's own, as in `wrap-caret.test.ts`: happy-dom has no layout.
 */
function wrappedBackspace(): void {
  const long =
    'The quick brown fox jumps over the lazy dog while the rest of this sentence keeps going so that it wraps onto a second row.';
  const doc =
    Array.from({ length: 3000 }, (_, k) => `Paragraph ${k}.`).join('\n\n') + `\n\n${long}\n`;
  const start = doc.indexOf('The quick');
  const wrap = start + long.indexOf('it wraps');
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada Lovelace' } });
  const { view } = editor;
  try {
    vi.spyOn(view, 'moveToLineBoundary').mockImplementation((range, forward) => {
      const line = view.state.doc.lineAt(range.head);
      const wraps = line.from === start;
      const upper = range.head < wrap || (range.head === wrap && range.assoc < 0);
      const [from, to] = !wraps
        ? [line.from, line.to]
        : upper
          ? [line.from, wrap]
          : [wrap, line.to];
      return EditorSelection.cursor(forward ? to : from, forward ? -1 : 1);
    });
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(wrap + 1, -1)]) });
    // The tree stops short of the paragraph: the key's parse dispatches before the key.
    expect(language.syntaxTree(view.state).length).toBeLessThan(start);
    view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    );
    const { main } = view.state.selection;
    expect({ head: main.head, assoc: main.assoc }).toEqual({ head: wrap, assoc: 1 });
  } finally {
    editor.destroy();
    parent.remove();
  }
}

for (const [clock, before] of [
  ['a normal clock, parsed between steps', () => {}],
  ['a clock that jumps 25 ms a reading, nothing parsed between steps', stall],
] as const) {
  describe(`keys on ${clock}`, () => {
    for (const row of SHAPES) {
      it(row.name, () => {
        before();
        expect(body(row)).toBe(LF(row.expect.file!));
      });
    }
    it("the tight list's empty item after a decision (#2172)", () => {
      before();
      tightList();
    });
    for (const inputType of ['insertParagraph', 'insertLineBreak'] as const) {
      for (const tracking of [false, true]) {
        it(`a beforeinput ${inputType} at the end of a table's row, Track Changes ${tracking ? 'on' : 'off'}`, () => {
          before();
          inputBreak(inputType, tracking);
        });
      }
    }
    for (const row of callerRows) {
      it(row.name, () => {
        before();
        expect(body(row)).toBe(row.expect.file);
      });
    }
  });
}

it('Backspace on a wrapped row keeps its side on the first key at the end of a long document', () => {
  wrappedBackspace();
});

describe('treeThrough', () => {
  const doc = Array.from({ length: 3000 }, (_, k) => `Paragraph ${k}, a line of text.`).join(
    '\n\n',
  );
  const state = () => EditorState.create({ doc, extensions: markdown() });

  it('parses through the block at a position and the next, on a clock that jumps', () => {
    stall();
    const s = state();
    const at = s.doc.line(3001).from;
    const tree = treeThrough(s, at);
    expect(tree.length).toBeGreaterThanOrEqual(s.doc.line(3003).to);
    expect(throughNextBlock(s, at)).toBe(s.doc.line(3003).to);
  });

  it('parses no further than the next block: a key at the top leaves the rest', () => {
    const s = state();
    const tree = treeThrough(s, 0);
    expect(throughNextBlock(s, 0)).toBe(s.doc.line(3).to);
    expect(tree.length).toBeLessThan(s.doc.length / 10);
  });

  it('goes no more than 200 lines past the position for the next block', () => {
    const s = EditorState.create({ doc: 'a\n'.repeat(1000) });
    expect(throughNextBlock(s, 0)).toBe(s.doc.line(201).to);
  });
});
