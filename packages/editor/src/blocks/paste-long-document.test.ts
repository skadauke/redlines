// @vitest-environment happy-dom
// A paste far down a very large document takes the time it takes, as a key does (#2109, the
// owner's choice "Wait, like a key"): the paste reads the tree parsed through the caret's block,
// so what it writes is what it writes on a short document. Here on a real long document, with the
// real parser: a paste from the menu (no key, the tree short of the caret when it comes) and one
// after ⌘V's key (which parses through the caret's block first), Track Changes off and on. What is
// written, that nothing is lost or written in part, where the caret is, and one step to undo.
// Each with the paste's clock fresh and spent: past its own readings' clock (`PARSE_BUDGET`, which
// a larger document or a busy machine uses up), the paste still waits for the parse, as a key does.
import { syntaxTree } from '@codemirror/language';
import { newestView } from '@redlines/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Whether the paste's clock is spent before it starts. */
const clock = { spent: false };

vi.mock('./paste.ts', async (importOriginal) => {
  const paste = await importOriginal<typeof import('./paste.ts')>();
  return {
    ...paste,
    parseClock: (...args: Parameters<typeof paste.parseClock>) =>
      clock.spent ? { left: () => 0 } : paste.parseClock(...args),
  };
});
import { undo } from '../history/index.ts';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** 20,000 paragraphs, some 340 KB, above what is pasted into. */
const ABOVE = Array.from({ length: 20_000 }, (_, i) => `Paragraph ${i} of the long document.`)
  .join('\n\n')
  .concat('\n\n');

function load(tail: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: ABOVE + tail, author: ada, tracking });
  open.push(editor);
  return editor;
}

/** Pastes `text` as the menu's Paste does: a paste event, no key before it. */
function paste(editor: Editor, text: string): void {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  editor.view.contentDOM.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
  );
}

/** ⌘V's key, which the editor parses for before any binding runs (`parseAhead`). */
function commandV(editor: Editor): void {
  editor.view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, bubbles: true }),
  );
}

/** The file's text without the tracked marks' markup and the ledger: what reads as the newest. */
const newest = (editor: Editor) => newestView(editor.getDoc()).text.trimEnd();

const LIST = '- one\n- two\n- three\n\nAfter.\n';
const ITEMS = '- pqa\n- pqb';
const PASTED = '- one\n- two\n- pqa\n- pqb\n- three\n\nAfter.';

for (const spent of [false, true]) {
  describe(`a paste far down a very large document waits for the parse, as a key does (#2109), the paste's clock ${spent ? 'spent' : 'fresh'}`, () => {
    beforeEach(() => {
      clock.spent = spent;
    });
    afterEach(() => {
      clock.spent = false;
    });
    for (const tracking of [false, true]) {
      const on = tracking ? 'on' : 'off';

      it(`list items into an item, from the menu, Track Changes ${on}: items, as on a short document`, () => {
        const editor = load(LIST, tracking);
        const at = ABOVE.length + LIST.indexOf('two') + 3;
        editor.view.dispatch({ selection: { anchor: at } });
        // The parse has not got to the list: the paste meets it short.
        expect(syntaxTree(editor.view.state).length).toBeLessThan(at);
        paste(editor, ITEMS);
        // Every pasted item in, as an item of the list; nothing of the list lost or doubled.
        expect(newest(editor)).toBe((ABOVE + PASTED).trimEnd());
        if (tracking) {
          // One insertion of the two items, in the list, as on a short document.
          expect(editor.getDoc()).toMatch(/- two<!--ins [a-z0-9]{4}-->/);
          expect(editor.getDoc()).not.toContain('<!--sub');
        } else {
          expect(editor.getDoc()).toBe(ABOVE + PASTED + '\n');
        }
        // The caret after the last pasted item.
        const head = editor.view.state.selection.main.head;
        expect(editor.view.state.doc.lineAt(head).text).toMatch(/pqb(<!--\/[a-z0-9]{4}-->)?$/);
        expect(head).toBe(
          editor.view.state.doc.lineAt(head).to - (tracking ? '<!--/xxxx-->'.length : 0),
        );
        // One step to undo, back to the file as it was.
        undo(editor.view);
        expect(editor.getDoc()).toBe(ABOVE + LIST);
      });

      it(`after ⌘V's key, Track Changes ${on}: the key parses through the item, the paste the same`, () => {
        const editor = load(LIST, tracking);
        const at = ABOVE.length + LIST.indexOf('two') + 3;
        editor.view.dispatch({ selection: { anchor: at } });
        expect(syntaxTree(editor.view.state).length).toBeLessThan(at);
        commandV(editor);
        // The key waited for the parse through the caret's block, before the paste came.
        expect(syntaxTree(editor.view.state).length).toBeGreaterThanOrEqual(at);
        paste(editor, ITEMS);
        expect(newest(editor)).toBe((ABOVE + PASTED).trimEnd());
        undo(editor.view);
        expect(editor.getDoc()).toBe(ABOVE + LIST);
      });
    }

    it('a paste into a table cell and into a heading far down: written as on a short document', () => {
      for (const [tail, after, text] of [
        ['| A | B |\n| - | - |\n| 1 | 2 |\n', '1', 'x | y\n\nz'],
        ['## Heading\n\nText.\n', 'Head', 'x\n\ny'],
      ] as const) {
        // The same paste on the short document: what the long one must write after its paragraphs.
        const parent = document.createElement('div');
        document.body.append(parent);
        const short = createEditor(parent, { doc: tail, author: ada });
        open.push(short);
        short.view.dispatch({ selection: { anchor: tail.indexOf(after) + after.length } });
        paste(short, text);
        expect(short.getDoc()).not.toBe(tail);

        const editor = load(tail, false);
        const at = ABOVE.length + tail.indexOf(after) + after.length;
        editor.view.dispatch({ selection: { anchor: at } });
        expect(syntaxTree(editor.view.state).length).toBeLessThan(at);
        paste(editor, text);
        expect(editor.getDoc()).toBe(ABOVE + short.getDoc());
        expect(editor.view.state.selection.main.head).toBe(
          ABOVE.length + short.view.state.selection.main.head,
        );
        undo(editor.view);
        expect(editor.getDoc()).toBe(ABOVE + tail);
      }
    });
  });
}
