// @vitest-environment happy-dom
// Code is grayed on a picture or an autolink, with words that name it (#2083): Code would show the
// Markdown in place of the picture or the link. It is grayed only where the format refuses it so
// (the review of #2322): brackets that are no link, Code taken off beside a link, and a link with
// text, whose text Code goes in, are not grayed, and are written. Bold stays enabled there.
import { forceParsing } from '@codemirror/language';
import { CODE_LINK, CODE_PICTURE, newestView } from '@redlines/format';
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
      ['  ![alt](a.png)  \n', '  ![alt](a.png)  ', CODE_PICTURE],
      ['[![](a.png)](https://example.org)\n', '[![](a.png)](https://example.org)', CODE_PICTURE],
      ['See <https://example.org> here.\n', '<https://example.org>', CODE_LINK],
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

  for (const tracking of [false, true]) {
    const label = tracking ? 'Track Changes on' : 'Track Changes off';
    for (const [doc, selected, written] of [
      ['Use arr[i] here.\n', 'arr[i]', 'Use `arr[i]` here.'],
      ['See [note] here.\n', 'See [note] here.', '`See [note] here.`'],
      ['He said [sic] so.\n', 'He said [sic] so.', '`He said [sic] so.`'],
      [
        'See [a](https://example.org) here.\n',
        '[a](https://example.org)',
        'See [`a`](https://example.org) here.',
      ],
      ['A [ref][r] here.\n\n[r]: https://example.org\n', '[ref][r]', 'A [`ref`][r] here.'],
      ['[link with `code`](u)\n', '[link with `code`](u)', '[`link with` `code`](u)'],
      ['Mix `code` and [a](u)\n', '`code` and [a](u)', 'Mix code and [a](u)'],
      // Text beside a whole picture or autolink takes the code; the picture is skipped (#2322).
      ['See ![alt](a.png) here.\n', 'See ![alt](a.png) here.', '`See` ![alt](a.png) `here.`'],
      ['Go <https://e.org> now.\n', 'Go <https://e.org>', '`Go` <https://e.org> now.'],
    ] as const) {
      it(`leaves Code on, and writes it, on ${JSON.stringify(selected)}, ${label}`, () => {
        const { code, editor } = reasons(doc, selected, tracking);
        expect(code).toBeUndefined();
        expect(editor.commands.run('format.code')).toBe(true);
        expect(newestView(editor.getDoc()).text).toContain(written);
      });
    }
  }
});

// Track Changes on, Code beside a link in a paragraph with Bo's pending insertion (#2322's review):
// no replacement takes his insertion in. The editor asks to make it without tracking, tells no
// replacement, and Make Edit writes the code with his insertion kept.
describe("Code beside a link and Bo's insertion, Track Changes on (#2322)", () => {
  const LEDGER =
    '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  b2b2: {by: bo, at: 2026-10-31T09:00Z}\n-->\n';
  // Written tracked, his insertion left outside (#2488); before, it was asked about (#2322).
  it('writes Code tracked, tells no replacement, and keeps his insertion outside', async () => {
    const doc = 'Bo <!--ins b2b2-->his<!--/b2b2--> and [a](u) y.' + LEDGER;
    const parent = document.createElement('div');
    document.body.append(parent);
    const notices: string[] = [];
    const asked: string[] = [];
    const editor = createEditor(parent, {
      doc,
      author: ada,
      tracking: true,
      onNotice: (message) => notices.push(message),
      askUntracked: {
        ask: (reason, words) => {
          asked.push(`${reason}: ${words.title}`);
          return Promise.resolve('make');
        },
        skip: () => false,
      },
    });
    open.push({
      editor,
      remove: createFormatting(editor, { author: ada, notice: (m) => notices.push(m) }),
    });
    const from = doc.indexOf('and [a');
    editor.view.dispatch({ selection: { anchor: from, head: from + 'and [a'.length } });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    editor.commands.run('format.code');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toEqual([]);
    expect(notices).toEqual([]);
    const after = editor.getDoc();
    expect(after).toContain('Bo <!--ins b2b2-->his<!--/b2b2--> <!--fmt ');
    expect(after).not.toContain('<!--sub');
    expect(newestView(after).text).toContain('Bo his `and` [`a`](u) y.');
  });
});
