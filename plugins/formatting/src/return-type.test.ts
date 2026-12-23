// @vitest-environment happy-dom
// Return in a list with Track Changes on, then Checkboxes, Numbers or Bullets before typing (#2209):
// the new item, which the author's own pending split made, changes type tracked, as one change
// with that Return, without a question; the caret stays in it; Undo gives the item back; another
// person's pending change in the list stays theirs.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { createEditor, type Editor, redo, undo } from '@redlines/editor';
import { addComment, applyChanges, newestView, parse, reject, trackedEdit } from '@redlines/format';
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
          const view = newestView(after).text.replace(/\r\n/g, '\n');
          expect(view.split('\n'), label).toContain(item);
          // Rejected, the file is as it was before the Return: the Return's own split rejected.
          const id = marks.find((mark) => mark.kind === 'split' && mark.entry.by === 'ada')!.id;
          const own = parse(returned).marks.find(
            (m) => m.kind === 'split' && m.entry.by === 'ada',
          )!;
          expect(newestView(applyChanges(after, reject(after, id))).text, label).toBe(
            newestView(applyChanges(returned, reject(returned, own.id))).text,
          );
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

const boCtx = () => ({
  author: bo,
  time: '2026-10-31T09:00Z',
  random: () => Uint8Array.from([7, 8, 9, 10]),
});

describe('a list command where another person changed the new item (#2312 review)', () => {
  // Ada's Return after alpha (written by the format), then Bo's change on the new item's line: his
  // deletion of it, which joins it to gamma, or his comment on it. The command keeps the Epic's
  // path: refused, the file as it was, Bo's mark where he put it.
  const returned = applyChanges(
    '- alpha\n- gamma\n',
    trackedEdit(
      '- alpha\n- gamma\n',
      { from: 7, to: 7, insert: '\n- ' },
      { author: ada, time: '2026-10-31T09:00Z', random: () => Uint8Array.from([1, 2, 3, 4]) },
    ),
  );
  const item = returned.search(/^- $/m) + 2;
  const SHAPES: [string, string][] = [
    [
      'Bo’s deletion of the new item',
      applyChanges(
        returned,
        trackedEdit(returned, { from: item, to: item + 3, insert: '' }, boCtx()),
      ),
    ],
    [
      'Bo’s comment on the new item',
      applyChanges(
        returned,
        addComment(returned, { from: item, to: item }, 'Note', boCtx()).changes,
      ),
    ],
  ];
  for (const [name, doc] of SHAPES)
    for (const command of ['block.task', 'block.ol'])
      it(`${command}, ${name}`, () => {
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, {
          doc,
          author: ada,
          tracking: true,
          onNotice: () => {},
        });
        open.push({ editor, remove: createFormatting(editor, { author: ada, notice: () => {} }) });
        forceParsing(editor.view, editor.view.state.doc.length, 5000);
        const line = doc.indexOf('\n', doc.indexOf('-->', doc.indexOf('<!--split')) + 3) + 1;
        editor.view.dispatch({ selection: { anchor: doc.indexOf('\n', line) } });
        editor.commands.run(command);
        expect(editor.getDoc(), JSON.stringify(doc)).toBe(doc);
      });
});
