// @vitest-environment happy-dom
// A right-click selects the whole of a comment, a change or a highlight (#1576), and the text of a
// mark can hold the markers of another: a comment over an insertion, a highlight over a comment.
// Bold and Italic on such a selection leave every mark where it was, in the text and in the
// ledger, change no word of the newest or the original text, and are one step to undo, with
// Track Changes on and off.
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { newestView, originalView, parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of mounted.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** The ledger of a file whose marks are `marks`, and the thread c2dk, which both files have. */
const ledger = (...marks: string[]) =>
  [
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    'marks:',
    ...marks.map((id) => `  ${id}: {by: ada, at: 2026-10-31T09:30Z}`),
    'comments:',
    '  c2dk:',
    '    by: ada',
    '    at: 2026-10-31T09:41Z',
    '    text: |-',
    '      Which importer?',
    '-->',
  ].join('\n');

/** A comment over an insertion, and a highlight over a comment. */
const COMMENT_OVER_INSERTION = `We <!--cmt c2dk-->ship the <!--ins k3x9-->new<!--/k3x9--> importer soon<!--/c2dk-->.\n\n${ledger('k3x9')}\n`;
const HIGHLIGHT_OVER_COMMENT = `We <!--hl h4kz-->ship the <!--cmt c2dk-->importer<!--/c2dk--> soon<!--/h4kz-->.\n\n${ledger('h4kz')}\n`;

function mount(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, tracking });
  mounted.push({ editor, remove: createFormatting(editor, { author, notice: () => {} }) });
  return editor;
}

/** The marks of a file, by id. */
const idsOf = (file: string) =>
  parse(file)
    .marks.map((mark) => mark.id)
    .sort();

describe('formatting a selection that holds other marks’ markers (#1576)', () => {
  const cases: [string, string, string, string][] = [
    ['a comment over an insertion', COMMENT_OVER_INSERTION, 'ship the ', 'importer soon'],
    ['a highlight over a comment', HIGHLIGHT_OVER_COMMENT, 'ship the ', 'soon'],
  ];
  for (const [name, doc, first, last] of cases) {
    for (const tracking of [false, true]) {
      for (const command of ['format.bold', 'format.italic']) {
        it(`${command} on ${name} keeps every mark and word, Track Changes ${tracking ? 'on' : 'off'}`, () => {
          const editor = mount(doc, tracking);
          // The marked text, from just inside its opener to just before its closer: the selection a
          // right-click on it makes.
          const from = doc.indexOf(first);
          const to = doc.indexOf(last) + last.length;
          editor.view.dispatch({ selection: { anchor: from, head: to } });
          forceParsing(editor.view, editor.view.state.doc.length, 5000);
          const before = {
            newest: newestView(doc).text,
            original: originalView(doc).text,
            ids: idsOf(doc),
          };
          expect(editor.commands.run(command)).toBe(true);
          const file = editor.getDoc();
          expect(parse(file).warnings, 'the file reads without a warning').toEqual([]);
          // Every mark is where it was; with Track Changes on, the formatting is a mark of its own.
          if (tracking) expect(idsOf(file)).toEqual(expect.arrayContaining(before.ids));
          else expect(idsOf(file)).toEqual(before.ids);
          // Only the syntax of the formatting is added: no word of either text changes.
          const syntax = /[*_]/g;
          expect(newestView(file).text.replace(syntax, '')).toBe(before.newest.replace(syntax, ''));
          expect(originalView(file).text.replace(syntax, '')).toBe(
            before.original.replace(syntax, ''),
          );
          expect(file, 'the words are formatted').toMatch(/[*_]/);
          // One step to undo.
          editor.undo();
          expect(editor.getDoc()).toBe(doc);
        });
      }
    }
  }
});
