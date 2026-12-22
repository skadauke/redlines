// @vitest-environment happy-dom
// Return in a list with Track Changes on, then Checkboxes, Numbers or Bullets before typing (#2209):
// the new item, which the author's own pending split made, changes type tracked, as one change
// with that Return, without a question; the caret stays in it; Undo gives the item back; another
// person's pending change in the list stays theirs.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { createEditor, type Editor, redo, undo } from '@redlines/editor';
import { applyChanges, newestView, parse, trackedEdit } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const bo = { handle: 'bo', name: 'Bo Chen' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** Bo's insertion of `Z` in gamma, written by the format. */
const withBo = (text: string) => {
  const at = text.indexOf('gamma') + 2;
  return applyChanges(
    text,
    trackedEdit(
      text,
      { from: at, to: at, insert: 'Z' },
      { author: bo, time: '2026-10-31T09:00Z', random: () => Uint8Array.from([7, 8, 9, 10]) },
    ),
  );
};

const CASES: [string, string, string][] = [
  ['- alpha⏎- gamma⏎', 'block.task', '- [ ] '],
  ['- alpha⏎- gamma⏎', 'block.ol', '1. '],
  ['- alpha⏎⏎- gamma⏎', 'block.task', '- [ ] '],
  ['- alpha⏎⏎- gamma⏎', 'block.ol', '1. '],
  ['1. alpha⏎2. gamma⏎', 'block.task', '- [ ] '],
  ['1. alpha⏎2. gamma⏎', 'block.ul', '- '],
  ['- [ ] alpha⏎- [ ] gamma⏎', 'block.ul', '- '],
  ['- [ ] alpha⏎- [ ] gamma⏎', 'block.ol', '1. '],
  ['Intro.⏎⏎- alpha⏎⏎After.⏎', 'block.task', '- [ ] '],
  ['Intro.⏎⏎- alpha⏎⏎After.⏎', 'block.ol', '1. '],
];

describe('Return in a list, then a list command, Track Changes on (#2209)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const others of [false, true])
      for (const [notated, command, item] of CASES) {
        if (others && !notated.includes('gamma')) continue;
        const label = `${command} after Return in ${JSON.stringify(notated)}${others ? ', Bo’s change in gamma' : ''} ${eol === '\n' ? 'LF' : 'CRLF'}`;
        it(label, () => {
          const plain = notated.replaceAll('⏎', eol);
          const doc = others && plain.includes('gamma') ? withBo(plain) : plain;
          const parent = document.createElement('div');
          document.body.append(parent);
          const asked: string[] = [];
          const editor = createEditor(parent, {
            doc,
            author: ada,
            tracking: true,
            onNotice: () => {},
            askUntracked: {
              ask: (_reason, words) => {
                asked.push(words.title);
                return Promise.resolve('make');
              },
              skip: () => false,
            },
          });
          open.push({
            editor,
            remove: createFormatting(editor, { author: ada, notice: () => {} }),
          });
          forceParsing(editor.view, editor.view.state.doc.length, 5000);
          const end = editor.view.state.doc.toString().indexOf('alpha') + 'alpha'.length;
          editor.view.dispatch({ selection: { anchor: end } });
          runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
          const returned = editor.getDoc();
          expect(editor.getUiState().disabledReasons[command], label).toBeUndefined();
          expect(editor.commands.run(command), label).toBe(true);
          const after = editor.getDoc();
          // Written at once, tracked, with no question: the Return's split is the only change of
          // Ada's, and Bo's insertion is live and his.
          expect(asked, label).toEqual([]);
          const marks = parse(after).marks;
          expect(
            marks.filter((mark) => mark.entry.by === 'ada').map((mark) => mark.kind),
            label,
          ).toEqual(['split']);
          if (others) {
            expect(
              marks.filter((mark) => mark.entry.by === 'bo').map((mark) => mark.kind),
              label,
            ).toEqual(['ins']);
          }
          // Rejected, the file is as it was before the Return.
          const id = marks.find((mark) => mark.kind === 'split')!.id;
          const view = newestView(after).text.replace(/\r\n/g, '\n');
          expect(view.split('\n'), label).toContain(item);
          // Undo gives back the item as the Return made it; Redo, the command again.
          undo(editor.view);
          expect(editor.getDoc(), label).toBe(returned);
          redo(editor.view);
          expect(editor.getDoc(), label).toBe(after);
          // The caret is in the new item, after its marker.
          editor.view.dispatch(editor.view.state.replaceSelection('Feed'), {
            userEvent: 'input.type',
          });
          expect(
            newestView(editor.getDoc()).text.replace(/\r\n/g, '\n').split('\n'),
            label,
          ).toContain(`${item}Feed`);
          expect(id).toMatch(/^[a-z0-9]{4}$/);
        });
      }
});
