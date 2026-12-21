// @vitest-environment happy-dom
// Quote is a toggle (#1958): pressed again on a selection that is wholly quoted, pending or not, it
// takes the quote off, as one step that leaves the file as before the first press, byte for byte.
// With Track Changes on, two paragraphs become a quote each (a change of kind per block), which
// the second press takes off together.
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor, undo } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Array<() => void> = [];

afterEach(() => {
  for (const remove of mounted.splice(0)) remove();
  document.body.replaceChildren();
});

const LEDGER = [
  '<!-- redlines',
  "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo}',
  'comments:',
  '  c8d2:',
  '    by: bo',
  '    at: 2026-10-13T22:40Z',
  '    text: |-',
  '      Hm.',
  '-->',
  '',
].join('\n');

function mount(doc: string, tracking: boolean): { editor: Editor; notices: string[] } {
  const parent = document.createElement('div');
  document.body.append(parent);
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking,
    onNotice: (message) => notices.push(message),
  });
  const remove = createFormatting(editor, { author, notice: (message) => notices.push(message) });
  mounted.push(() => {
    remove();
    editor.destroy();
  });
  return { editor, notices };
}

/** Selects from the start of `first` to the end of `last`, and reads the tree to its end. */
function select(editor: Editor, first: string, last: string): void {
  const doc = editor.getDoc();
  editor.view.dispatch({
    selection: { anchor: doc.indexOf(first), head: doc.lastIndexOf(last) + last.length },
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
}

const checked = (editor: Editor) =>
  editor.getUiState().activeCommands?.includes('block.quote') ?? false;

const CASES: Array<[string, string, string, string]> = [
  ['one paragraph', 'Intro.\n\nOne.\n\nEnd.\n', 'One', 'One.'],
  ['two paragraphs', 'Intro.\n\nOne.\n\nTwo.\n\nEnd.\n', 'One', 'Two.'],
  [
    "one paragraph with Bo's comment",
    `Intro.\n\nOne <!--cmt c8d2-->two<!--/c8d2-->.\n\nEnd.\n\n${LEDGER}`,
    'One',
    '-->.',
  ],
  [
    "two paragraphs with Bo's comment",
    `Intro.\n\nOne <!--cmt c8d2-->two<!--/c8d2-->.\n\nTwo.\n\nEnd.\n\n${LEDGER}`,
    'One',
    'Two.',
  ],
];

describe('Quote pressed again takes the quote off (#1958)', () => {
  for (const [name, doc, first, last] of CASES) {
    for (const tracking of [true, false]) {
      it(`${name}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
        const { editor, notices } = mount(doc, tracking);
        select(editor, first, last);
        expect(checked(editor)).toBe(false);
        expect(editor.commands.run('block.quote')).toBe(true);
        const once = editor.getDoc();
        expect(once).not.toBe(doc);
        // The quoted view: no block of it is out of a quote.
        select(editor, first, last);
        expect(checked(editor)).toBe(true);
        expect(editor.commands.run('block.quote')).toBe(true);
        expect(editor.getDoc()).toBe(doc);
        expect(notices).toEqual([]);
        // One step: Undo gives the quoted file back.
        undo(editor.view);
        expect(editor.getDoc()).toBe(once);
      });
    }
  }
});
