// @vitest-environment happy-dom
// What a block move (⌥↑, ⌥↓) costs (#1062): the move reads the file for the run, writes the move,
// and reads the file again for the new selection, and each read is the size of the file. Measured in
// a document of 2,000 blocks with 200 pending changes.
//
// What holds it is counts, not a clock (#2195), the same on any machine, however busy:
// - `parseStats.long`: the parses of a long text not among the last four parsed, that is, the
//   new texts a move reads in full;
// - `parseStats.chars`: the characters every parse that wasn't found among them was given, long
//   or short, whole or near an edit, so that a move that reads more text, or reads again a text
//   it no longer finds, counts more though it reads no more new texts.
// A change that makes moves read the file 1.3 or 1.5 times as often, or read 1.3 times the text,
// fails here every time. Not counted: a parse found among the last four (a lookup, which costs
// little); work outside `parse` (a scan of the text of its own); a parse that scans the whole text
// where it scanned only near an edit (`chars` is what a parse is given, not what it scans: every
// parse a move makes scans the whole text, a count of the full scans' characters read the same as
// `chars` in every move, so that case is the typing path's, not a move's); and each character read
// more slowly. That last is only the timing test's to catch, against a plain key typed in the same
// document, with REDLINES_COST=check: its ratio stood at 13 keys here and 16 to 31 on CI's
// runners, so its bound of 48 fails every time only at about 2.4 times and more; 1.3 to 2 times
// slower with the same reads and characters passes it. It is there for a move gone quadratic.
//
// The counts' bounds are what this head reads, with no room: one more read fails. A change that
// adds reads on purpose raises them in the same commit, and says why.
import { forceParsing } from '@codemirror/language';
import { parseStats } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, moveBlocks, parsedField } from '../index.ts';
import { idFor } from '../test-documents.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const WORDS = 'the quick brown fox jumps over a lazy dog while reviewers read every line twice';

/** `blocks` paragraphs, with `marks` of Bo's insertions spread over them. */
function documentOf(blocks: number, marks: number): string {
  const paragraphs = Array.from({ length: blocks }, (_, n) =>
    n % 12 === 0 ? `## Section ${n}` : `${WORDS} ${n}, with *emphasis* and more.`,
  );
  const ids: string[] = [];
  for (let k = 0; k < marks; k++) {
    const p = Math.floor(((k + 0.5) * blocks) / marks);
    if (!paragraphs[p]!.includes(' quick ')) continue;
    const id = idFor(k);
    ids.push(id);
    paragraphs[p] = paragraphs[p]!.replace(' quick ', ` <!--ins ${id}-->quick<!--/${id}--> `);
  }
  const entries = ids.map((id) => `  ${id}: {by: bo, at: 2026-10-31T09:30Z}\n`).join('');
  return `${paragraphs.join('\n\n')}\n\n<!-- redlines\nversion: 1\nmarks:\n${entries}-->\n`;
}

function editorFor(doc: string, caret: number): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada, tracking: true });
  forceParsing(editor.view, editor.view.state.doc.length, 60_000);
  editor.view.dispatch({ selection: { anchor: caret } });
  open.push(editor);
  return editor;
}

const best = (fn: () => void, runs: number): number => {
  fn();
  let fastest = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
};

const timed = it.skipIf(!process.env['REDLINES_COST']);

describe('a block move in 2,000 blocks with 200 pending changes', () => {
  const doc = documentOf(2_000, 200);
  const caret = doc.indexOf('Section 1000') + 3;

  it('has the changes it is measured for', () => {
    const editor = editorFor(doc, caret);
    expect(editor.view.state.field(parsedField).marks.length).toBeGreaterThanOrEqual(150);
  });

  it('reads the texts of the file in full at most 8 times (it was 54 reads, 20 of the same text)', () => {
    const editor = editorFor(doc, caret);
    moveBlocks(editor.view, false);
    parseStats.long = 0;
    moveBlocks(editor.view, true);
    expect(parseStats.long).toBeLessThanOrEqual(8);
  });

  it('after an edit, reads the file in full at most 25 times a move, and 210 times in twelve, and no more text', () => {
    // A letter at the top before each move, so that each is made on a text no memo has seen, as a
    // move after typing is. The counts were [2, 15, 9, 9, 9, 9, 9, 24, 25, 24, 25, 24], 208 in all.
    const editor = editorFor(doc, caret);
    const { view } = editor;
    const reads: number[] = [];
    const chars: number[] = [];
    let down = true;
    for (let turn = 0; turn < 12; turn++) {
      view.dispatch({ changes: { from: 0, insert: 'y' } });
      parseStats.long = 0;
      parseStats.chars = 0;
      moveBlocks(view, down);
      down = !down;
      reads.push(parseStats.long);
      chars.push(parseStats.chars);
    }
    // What a failure says: the readings, and how a bound is raised on purpose.
    const said = (counts: number[]) =>
      `${counts.join(' ')}: a change that adds reads on purpose raises this bound in the same ` +
      'commit, to what it reads, and says why';
    // And the characters those parses were given: at most 5,985,641 a move (27 times the
    // document's 222 KB) and 42,921,091 in all, the same in every run.
    expect(Math.max(...chars), said(chars)).toBeLessThanOrEqual(5_985_641);
    expect(
      chars.reduce((sum, n) => sum + n, 0),
      said(chars),
    ).toBeLessThanOrEqual(42_921_091);
    expect(Math.max(...reads), said(reads)).toBeLessThanOrEqual(25);
    expect(
      reads.reduce((sum, n) => sum + n, 0),
      said(reads),
    ).toBeLessThanOrEqual(210);
  });

  timed(
    'costs at most 48 times a plain key typed in the same document (13 where it is measured, 16 to 31 on CI)',
    () => {
      const editor = editorFor(doc, caret);
      const { view } = editor;
      const key = () => {
        // At the caret, which a move keeps in its block, since the turns alternate with moves.
        const at = view.state.selection.main.head;
        view.dispatch({ changes: { from: at, insert: 'x' }, selection: { anchor: at + 1 } });
      };
      let down = true;
      // A letter at the top before each move, so that each is made on a text no memo has seen (the
      // first move after an edit is the one that happens); the caret keeps its block.
      const move = () => {
        view.dispatch({ changes: { from: 0, insert: 'y' } });
        moveBlocks(view, down);
        down = !down;
      };
      // The move and its yardstick take turns (#432): the median of five turns, each the best of a
      // few runs of both, so that a runner slowed for a few seconds slows both and not the ratio.
      const plain: number[] = [];
      const moved: number[] = [];
      for (let turn = 0; turn < 5; turn++) {
        plain.push(best(key, 5));
        moved.push(best(move, 5));
      }
      const middle = (xs: number[]) => [...xs].sort((x, y) => x - y)[xs.length >> 1]!;
      expect(middle(moved)).toBeLessThan(middle(plain) * 48 + 5);
    },
    // Twenty-five moves at about 115 ms each on a CI runner, with their keys: more than the 5 s default.
    60_000,
  );
});
