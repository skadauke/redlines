// @vitest-environment happy-dom
// Backspace at the start of a heading item's text under a code fence, with another person's change
// in the item (#2202, the review of #2243): the replacement that would hold the item would take
// their change into its old text, so it is not written. The editor asks to make the edit without
// tracking, in words that say why, and Make Edit keeps their change, theirs: it never asks to
// accept their change, which would let the replacement be written.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const LEDGER = (id: string) =>
  `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo Chen}\nmarks:\n  ${id}: {by: bo, at: 2026-11-01T10:00Z}\n-->\n`;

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
    new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    'editor',
  );
  return { editor, asked };
}

const QUESTION =
  "This change can't be tracked without taking in the pending changes and comments next to it. Make the edit without tracking?";

describe('#2202: another person’s change in a heading item under a fence', () => {
  for (const [name, item, id] of [
    ['an insertion', 'Harbor <!--ins m2b4-->log<!--/m2b4-->', 'm2b4'],
    ['a deletion', 'Harbor log<!--del m3b4  gone-->', 'm3b4'],
    ['a replacement', 'Harbor <!--sub m4b4 old-->log<!--/m4b4-->', 'm4b4'],
  ] as const) {
    const doc = `\`\`\`\ncode\n\`\`\`\n\n- ‸${item}\n  ---\n\nAfter.\n${LEDGER(id)}`;

    it(`${name}: asks to make the edit without tracking, and Make keeps theirs`, async () => {
      const off = load(doc, 'cancel', false).editor.getDoc();
      const { editor, asked } = load(doc, 'make');
      await tick();
      expect(asked).toEqual([QUESTION]);
      expect(editor.getDoc()).toBe(off);
      expect(editor.getParsed().marks.find((m) => m.id === id)?.entry.by).toBe('bo');
    });

    it(`${name}: does nothing on Cancel`, async () => {
      const { editor, asked } = load(doc, 'cancel');
      await tick();
      expect(asked).toEqual([QUESTION]);
      expect(editor.getDoc()).toBe(doc.replace('‸', ''));
    });
  }
});
