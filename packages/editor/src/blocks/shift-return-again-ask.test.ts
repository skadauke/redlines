// @vitest-environment happy-dom
// Shift-Return right next to a hard break, with Track Changes on, in a paragraph that holds another
// person's pending change (#2338), where no narrower write holds their change outside (#2478): the
// paragraph's replacement would take that change into its old text, so the editor asks first, and
// every answer keeps theirs as theirs.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { newestView, parse } from '@redlines/format';
import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

// A change of Bo's is listed under `marks:`; a comment of his is a thread under `comments:`, with
// its text, or it is no comment at all.
const LEDGER = (id: string, comment = false) =>
  comment
    ? `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo Chen}\ncomments:\n  ${id}:\n    by: bo\n    at: 2026-11-01T10:00Z\n    text: |-\n      Is this right?\n-->\n`
    : `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo Chen}\nmarks:\n  ${id}: {by: bo, at: 2026-11-01T10:00Z}\n-->\n`;

function load(doc: string, answer: UntrackedAnswer, tracking = true) {
  const asked: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const caret = doc.indexOf('‸');
  const editor = createEditor(parent, {
    doc: doc.replace('‸', ''),
    author: { handle: 'ada', name: 'Ada' },
    tracking,
    view: 'redlines',
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: caret } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  runScopeHandlers(
    editor.view,
    new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }),
    'editor',
  );
  return { editor, asked };
}

/** Bo's marks in `file`, each with its kind and its text. */
const bos = (file: string) =>
  parse(file)
    .marks.filter((mark) => mark.entry.by === 'bo')
    .map(
      (mark) =>
        `${mark.kind} ${mark.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
    );

describe('#2338: another line break beside another person’s change', () => {
  for (const [name, item, id] of [
    ['an insertion', '*two* <!--ins m2b4-->bo<!--/m2b4-->.', 'm2b4'],
    ['a deletion', '*two*<!--del m3b4  gone-->.', 'm3b4'],
    ['a comment', '*two* <!--cmt m5b4-->words<!--/m5b4-->.', 'm5b4'],
  ] as const) {
    // (The next line starts with emphasis, whose first letter can't be taken alone: elsewhere the
    // break and the letter are replaced and nothing is asked, `shift-return-beside-theirs.test.ts`,
    // #2478.)
    const doc = `- One\\\n  ‸${item}\n- Next\n${LEDGER(id, name === 'a comment')}`;

    it(`${name}: asked, and the answer never folds theirs`, async () => {
      // The input holds Bo's mark or thread: a row without one would prove nothing.
      expect(bos(doc.replace('‸', ''))).toHaveLength(1);
      const { editor, asked } = load(doc, 'make');
      await tick();
      expect(asked.length, 'asked once').toBe(1);
      const after = editor.getDoc();
      const off = load(doc, 'cancel', false).editor.getDoc();
      // The break is made, as Track Changes off makes it.
      expect(newestView(after).text).toBe(newestView(off).text);
      // Theirs as they were, or accepted, where the question said so: never in the old text of a
      // replacement of the author's.
      if (asked[0]!.includes('accepts Bo Chen')) expect(bos(after)).toEqual([]);
      else expect(bos(after)).toEqual(bos(doc.replace('‸', '')));
      expect(after.includes('-\\-'), 'no mark in a payload').toBe(false);
    });

    it(`${name}: does nothing on Cancel`, async () => {
      const { editor, asked } = load(doc, 'cancel');
      await tick();
      expect(asked.length).toBe(1);
      expect(editor.getDoc()).toBe(doc.replace('‸', ''));
    });
  }
});
