// @vitest-environment happy-dom
// Return in front of a lazy line under a quote in a list item, with Bo's comment across the line
// break (#2465's review). The editor's Return leaves the line four columns in after a blank line,
// which is indented code (#2571), so every write of it, tracked or not, would hide his comment's
// closer in code. Accepting can't help, since a comment has nothing to accept. So the key is refused,
// in words that name his comment, and the file stays as it was.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedWords } from '../index.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\ncomments:\n  c8d2:\n    by: bo\n    at: 2026-12-22T09:40Z\n    text: |-\n      Why?\n-->\n';
const WORDS =
  "This edit would hide Bo Chen's comment in code, where it would no longer be read. Edit the source in Plain with Track Changes off instead.";

const ROWS = [
  '> 1.   > pa <!--cmt c8d2-->ra\n>     ‸1. cd<!--/c8d2--> ef\n',
  '> 1.   > pa <!--cmt c8d2-->ra\n>     ‸- cd<!--/c8d2--> ef\n',
  '> 1.   > pa <!--cmt c8d2-->ra\n>     ‸# cd<!--/c8d2--> ef\n',
  '1.   > pa <!--cmt c8d2-->ra\n    ‸# cd<!--/c8d2--> ef\n',
  '1.   > pa <!--cmt c8d2-->ra\n    ‸> cd<!--/c8d2--> ef\n',
];

describe('Return before a lazy line, with Bo’s comment across it (#2465)', () => {
  for (const row of ROWS) {
    it(JSON.stringify(row), async () => {
      const doc = `${row.replace('‸', '')}${LEDGER}`;
      const notices: string[] = [];
      const asked: (UntrackedWords | undefined)[] = [];
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = parsed(
        createEditor(parent, {
          doc,
          author: { handle: 'ada', name: 'Ada' },
          tracking: true,
          view: 'redlines',
          onNotice: (message) => notices.push(message),
          askUntracked: {
            ask: (_reason, words) => {
              asked.push(words);
              return Promise.resolve('cancel');
            },
            skip: () => false,
          },
        }),
      );
      open.push(editor);
      editor.view.dispatch({ selection: { anchor: row.indexOf('‸') } });
      forceParsing(editor.view, editor.view.state.doc.length, 5000);
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      runScopeHandlers(editor.view, event, 'editor');
      await tick();
      expect({ notices, asked: asked.map((words) => words?.title) }).toEqual({
        notices: [WORDS],
        asked: [],
      });
      expect(editor.getDoc()).toBe(doc);
    });
  }
});
