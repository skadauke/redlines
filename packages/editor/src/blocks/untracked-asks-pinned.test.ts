// @vitest-environment happy-dom
// The questions asked with Track Changes off that stay (#2536): edits with no legal plain form, one
// row per family, with their words, which name whose change it is and say that making the edit
// accepts it (design §3.4, format §3.13). And the rows of the issue that no longer ask. The walk of
// every key and command is `untracked-asks.test.ts`.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const ledger = (by: string) =>
  `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  m2b4: {by: ${by}, at: 2026-11-01T10:00Z}\n-->\n`;
const crlf = (text: string) => text.replace(/\n/g, '\r\n');

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** The questions a key asks with Track Changes off at `caret` (an offset of the editor's text,
 * which has LF), and the file after it, cancelled. */
async function press(file: string, caret: number, key: string, shift = false) {
  const titles: string[] = [];
  const editor = createEditor(document.body.appendChild(document.createElement('div')), {
    doc: file,
    author: ada,
    tracking: false,
    onNotice: () => {},
    askUntracked: {
      ask: (_reason, words) => (titles.push(words.title), Promise.resolve('cancel')),
      skip: () => false,
    },
  });
  open.push(editor);
  editor.view.dispatch({ selection: EditorSelection.cursor(caret) });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  runScopeHandlers(
    editor.view,
    new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true, cancelable: true }),
    'editor',
  );
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  return { titles, file: editor.getDoc() };
}

const WORDS = {
  bo: "Making this edit accepts Bo Chen's 1 pending change in this paragraph. Make the edit?",
  ada: 'Making this edit accepts your 1 pending change in this paragraph. Make the edit?',
};

describe('the questions that stay with Track Changes off (#2536)', () => {
  for (const eol of ['lf', 'crlf'] as const) {
    for (const by of ['bo', 'ada'] as const) {
      // §3.10: the hard break typed after `X` could only go in the insertion's text, which with
      // Track Changes off typed text never does (split, the part after it would start a line).
      it(`asks about ⇧↩ inside an insertion that holds a hard break, ${by}, ${eol}`, async () => {
        const lf = `Prev.\n\nOne<!--ins m2b4-->X\\\nt<!--/m2b4-->wo.\n\nNext.${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const { titles, file: after } = await press(file, lf.indexOf('X') + 1, 'Enter', true);
        expect(titles).toEqual([WORDS[by]]);
        expect(after).toBe(file);
      });

      // §3.2: ⌦ at the start of the wrapped line would bring the insertion's opener to the start of
      // the line.
      it(`asks about ⌦ that brings an opener to a line's start, ${by}, ${eol}`, async () => {
        const lf = `Prev.\n\nOne\\\nt<!--ins m2b4-->w<!--/m2b4-->o.\n\nNext.${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const { titles, file: after } = await press(file, lf.indexOf('t<!--ins'), 'Delete');
        expect(titles).toEqual([WORDS[by]]);
        expect(after).toBe(file);
      });
    }
  }
});

describe('⌫ that would make a heading of the first item once the change is decided (#2536)', () => {
  for (const by of ['bo', 'ada'] as const) {
    // The first item becomes text; the empty item under it, which Bo's item break leaves, would be
    // read as its heading underline (`one item⏎- `) in a decision of the change: asked, as §3.13
    // says, in the words of the list item.
    it(`asks, ${by}`, async () => {
      const file = `- one item\n- <!--ins m2b4-->\n- two<!--/m2b4--> item\n  - three sub${ledger(by)}`;
      const { titles, file: after } = await press(file, 2, 'Backspace');
      const whose = by === 'bo' ? "Bo Chen's" : 'your';
      expect(titles).toEqual([
        `Making this edit accepts ${whose} 1 pending change next to this list item. Make the edit?`,
      ]);
      expect(after).toBe(file);
    });
  }
});

describe('the rows of #2536 that no longer ask', () => {
  for (const eol of ['lf', 'crlf'] as const) {
    for (const by of ['bo', 'ada'] as const) {
      it(`Tab on an item whose break is a pending insertion moves it, ${by}, ${eol}`, async () => {
        const lf = `- one item\n- <!--ins m2b4-->\n- two<!--/m2b4--> item\n  - three sub${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const { titles, file: after } = await press(file, lf.indexOf('two') + 1, 'Tab');
        expect(titles).toEqual([]);
        const nl = eol === 'crlf' ? '\r\n' : '\n';
        expect(after.split(`${nl}<!-- redlines`)[0]).toBe(
          ['- one item', '- <!--ins m2b4-->', '  - two<!--/m2b4--> item', '    - three sub'].join(
            nl,
          ),
        );
      });

      it(`⇧↩ in front of a pending deletion writes the break after it, ${by}, ${eol}`, async () => {
        const lf = `Prev.\n\nOne  \nt<!--del m2b4 X-->wo.\n\nNext.${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const { titles, file: after } = await press(file, lf.indexOf('<!--del'), 'Enter', true);
        expect(titles).toEqual([]);
        const nl = eol === 'crlf' ? '\r\n' : '\n';
        expect(after).toContain(`t<!--del m2b4 X-->\\${nl}wo.`);
      });
    }
  }
});
