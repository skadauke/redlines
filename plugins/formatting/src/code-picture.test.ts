// @vitest-environment happy-dom
// Code is grayed on a picture or a link, with words that name it (#2083): Code would show the
// Markdown in place of the picture or the link. Bold stays enabled there, and Code in a link's text.
import { forceParsing } from '@codemirror/language';
import { CODE_LINK, CODE_PICTURE } from '@redlines/format';
import { createEditor, type Editor } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

const NESTED =
  '- Notes\n\n  - Minor\n\n    - Some words here\n\n      -   ![](images/shot-1.jpg)\n      -   More words.\n';

function reasons(doc: string, selected: string, tracking: boolean, at = 0) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking,
    onNotice: (message) => notices.push(message),
  });
  open.push({ editor, remove: createFormatting(editor, { author: ada, notice: () => {} }) });
  const from = doc.indexOf(selected, at);
  editor.view.dispatch({ selection: { anchor: from, head: from + selected.length } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  const { disabledReasons } = editor.getUiState();
  return { code: disabledReasons['format.code'], bold: disabledReasons['format.bold'], editor };
}

describe('Code on a picture or a link (#2083)', () => {
  for (const tracking of [false, true]) {
    const label = tracking ? 'Track Changes on' : 'Track Changes off';
    for (const [doc, selected, words] of [
      [NESTED, '![](images/shot-1.jpg)', CODE_PICTURE],
      ['See ![alt](a.png) here.\n', 'See ![alt](a.png) here.', CODE_PICTURE],
      ['[![](a.png)](https://example.org)\n', '[![](a.png)](https://example.org)', CODE_PICTURE],
      ['See [a](https://example.org) here.\n', '[a](https://example.org)', CODE_LINK],
      ['See <https://example.org> here.\n', '<https://example.org>', CODE_LINK],
      ['A [ref][r] here.\n\n[r]: https://example.org\n', '[ref][r]', CODE_LINK],
      ['An ![i][r] here.\n\n[r]: https://example.org\n', '![i][r]', CODE_PICTURE],
    ] as const) {
      it(`grays Code on ${JSON.stringify(selected)}, ${label}`, () => {
        const { code, bold, editor } = reasons(doc, selected, tracking);
        expect(code).toBe(words);
        expect(bold).toBeUndefined();
        expect(editor.commands.run('format.code')).toBe(false);
        expect(editor.getDoc()).toBe(doc);
      });
    }
    it(`leaves Code on in a link's text and on plain words, ${label}`, () => {
      expect(reasons('See [some word](https://example.org) here.\n', 'word', tracking).code).toBe(
        undefined,
      );
      expect(reasons('See a picture here.\n', 'a picture', tracking).code).toBeUndefined();
      // A selection that holds some of a link and not all of it is written, as it was.
      expect(reasons('See [some word](https://e.org) here.\n', 'See [some', tracking).code).toBe(
        undefined,
      );
    });
  }
});
