// @vitest-environment happy-dom
// A key judged on a tree that a time budget stopped short (#2115, #2172). The script harness
// parses the document to the end before every step, as a browser's idle time does between a
// person's keys; these scripts don't (`unparsed`), and a clock that jumps 25 ms at every reading
// uses up every parse budget at once, as a stalled machine does. The rows that fail are the
// acceptance rows of #2172: each passes on a normal clock (the first block), and fails on the
// jumping one until the steps parse as far as they read (the second, `it.fails`, which fails once
// that is fixed, so that its mark is taken away). The tight list is #2172's alone: with
// `tightListAround` parsing as far as it reads, it passes on the jumping clock (checked by hand).
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { openBlock } from './open.ts';
import { runScript, type Script, shorten } from './script.ts';

const LF = (text: string) => text.replaceAll('⏎', '\n');

const ROWS: Script[] = [
  {
    // A # typed into a heading's marks just typed: the typing reads the tree as the steps before
    // left it, which the harness's parse between steps would hide (#2115; navigation.test.ts plays
    // it parsed, #2121).
    name: 'a # typed in a heading just typed (#2115)',
    doc: 'One.⏎⏎Two‸',
    keys: [
      'Enter',
      { type: '## New' },
      ...Array.from({ length: 5 }, () => 'ArrowLeft' as const),
      { type: '#' },
    ],
    tc: true,
    unparsed: true,
    expect: { file: 'One.⏎⏎Two<ins><split>⏎⏎### New</ins>' },
  },
  {
    // Return, Return, a letter, Backspace after a split of the author's own. With the document
    // parsed between steps, `treeTo` in structure.ts, which parses for 50 ms within the key, is
    // what decides (#2172); with no parse between them, another reading on the steps' path does
    // too, which lifting every 50 ms budget leaves failing (#2115).
    name: "a paragraph emptied after a split of the author's own and a line of room (#2172, #2115)",
    doc: 'One<split>‸⏎⏎two.⏎⏎Next.',
    keys: ['Enter', 'Enter', { type: 'X' }, 'Backspace'],
    tc: true,
    unparsed: true,
    expect: { file: 'One<ins><split>⏎⏎&nbsp;</ins><split>⏎⏎two.⏎⏎Next.' },
  },
];

/** The file the script ends with, against the one it is held to. */
const play = (row: Script) => {
  const result = runScript(row, { light: true });
  const body = result.file.replace(/\n*<!-- redlines[^]*$/, '');
  expect(shorten(body)).toBe(LF(row.expect.file!));
};

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * An empty item opened in a tight list, another person's change accepted, the caret gone: the
 * empty item's take-back reads the list in `tightListAround` (open.ts) on the tree as it stands.
 * As `open.test.ts` plays it, the editor parsed when made and nothing after.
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

describe('a key on a tree parsed as it stands, a normal clock', () => {
  for (const row of ROWS) it(row.name, () => play(row));
  it('an empty item in a tight list, a decision, the caret gone', tightList);
});

describe('a key on a tree a stall stopped short (#2172, #2115)', () => {
  it.fails('an empty item in a tight list, a decision, the caret gone (#2172)', () => {
    let clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 25));
    tightList();
  });
  for (const row of ROWS) {
    it.fails(row.name, () => {
      let clock = Date.now();
      vi.spyOn(Date, 'now').mockImplementation(() => (clock += 25));
      play(row);
    });
  }
});
