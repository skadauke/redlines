// @vitest-environment happy-dom
// A block key that Track Changes refuses, whose plan with Track Changes off is an edit, asks "Make the
// edit without tracking?" in the words of its refusal, and makes that plan on Make Edit (format
// §3.13, #1601). Where the key does nothing with Track Changes off either, the refusal stands.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { newestView } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEditor,
  type Editor,
  type UntrackedAnswer,
  type UntrackedReason,
  type UntrackedWords,
} from '../index.ts';
import { isWidenedNotice } from '../tracked/intent.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

/** An editor on `doc` whose caret is at `‸`, with a sheet that answers `answers` in turn. */
function load(doc: string, answers: UntrackedAnswer[], tracking = true, ask = true) {
  const asked: { reason: UntrackedReason; title: string }[] = [];
  const notices: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const caret = doc.indexOf('‸');
  const editor = createEditor(parent, {
    doc: doc.replace('‸', ''),
    author: { handle: 'ada', name: 'Ada' },
    tracking,
    view: 'redlines',
    onNotice: (message) => notices.push(message),
    ...(ask
      ? {
          askUntracked: {
            ask: (reason: UntrackedReason, words: UntrackedWords) => {
              asked.push({ reason, title: words.title });
              return Promise.resolve(answers.shift() ?? 'cancel');
            },
            skip: () => false,
          },
        }
      : {}),
  });
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: caret } });
  return { editor, asked, notices };
}

/** Presses a key through the editor's keymaps, as a keyboard would. */
function press(editor: Editor, key: string, shift = false): void {
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  runScopeHandlers(editor.view, event, 'editor');
}

/** The file with Track Changes off after the same key: what Make Edit makes. */
function untracked(doc: string, key: string, shift = false): string {
  const { editor } = load(doc, [], false);
  press(editor, key, shift);
  return editor.getDoc();
}

const question = (what: string) => `${what} Make the edit without tracking?`;

describe('a block key that Track Changes refuses', () => {
  for (const [name, doc, key, words] of [
    [
      // (The first numbered item of a list above `2.` was the example here, which the list's
      // replacement now holds, #1754.)
      // (A quote in a quote was the example here, which the quote-level change now holds, #2359.)
      'Backspace takes a quote mark out of a quote in an item, on the first line',
      '- > ‸a\n  > b\n',
      'Backspace',
      "Taking out a bullet or quote mark on the first line of the file can't be tracked.",
    ],
    [
      'Backspace joins a block to a heading underlined in a quote',
      '> Head\n> ===\n>\n> ‸Two.\n',
      'Backspace',
      "This edit can't be tracked: the line of dashes or equals signs under the text would read differently.",
    ],
    [
      'Return at the start of an item under a line that ends in a hard break',
      '- One\n  Beta\\\n  + ‸delta\n',
      'Enter',
      "A blank line right after a hard line break can't be tracked.",
    ],
  ] as const) {
    it(`${name}: asks, and makes it as with Track Changes off on Make Edit`, async () => {
      const made = untracked(doc, key);
      const { editor, asked, notices } = load(doc, ['make']);
      const before = editor.getDoc();
      expect(made).not.toBe(before);
      press(editor, key);
      // Held: the document is as it was while the sheet is up.
      expect(editor.getDoc()).toBe(before);
      await tick();
      expect(asked).toEqual([{ reason: 'untrackable', title: question(words) }]);
      expect(editor.getDoc()).toBe(made);
      expect(editor.getParsed().marks).toEqual([]);
      expect(notices).toEqual([]);
    });

    it(`${name}: does nothing on Cancel`, async () => {
      const { editor, asked } = load(doc, ['cancel']);
      const before = editor.getDoc();
      press(editor, key);
      await tick();
      expect(asked.map((a) => a.reason)).toEqual(['untrackable']);
      expect(editor.getDoc()).toBe(before);
    });

    it(`${name}: says why, in the same words, with no host to ask`, async () => {
      const { editor, notices } = load(doc, [], true, false);
      const before = editor.getDoc();
      press(editor, key);
      await tick();
      expect(notices).toEqual([words]);
      expect(editor.getDoc()).toBe(before);
    });
  }

  it("asks in the key's own words where its other form only refuses: a bullet on the first line", async () => {
    // Backspace in front of a quote in an item, on the file's first line: the key's edit is asked
    // about, and its other form, the refusal, gives the words. (An item in a quote was the example,
    // which the quote's replacement now holds, #1759, and then an item in an item, which the list's
    // replacement now holds, #1952.)
    const doc = '- > ‸a\n  > b\n';
    const made = untracked(doc, 'Backspace');
    const { editor, asked, notices } = load(doc, ['make']);
    press(editor, 'Backspace');
    await tick();
    expect(asked).toEqual([
      {
        reason: 'untrackable',
        title: question(
          "Taking out a bullet or quote mark on the first line of the file can't be tracked.",
        ),
      },
    ]);
    expect(notices).toEqual([]);
    expect(editor.getDoc()).toBe(made);
  });

  it('writes the list’s replacement for an item in an item on the first line, as untracked reads (#1952)', async () => {
    const doc = '- - ‸a\n  - b\n';
    const made = untracked(doc, 'Backspace');
    const { editor, asked, notices } = load(doc, ['make']);
    press(editor, 'Backspace');
    await tick();
    expect(asked).toEqual([]);
    expect(notices.filter((notice) => !isWidenedNotice(notice))).toEqual([]);
    expect(editor.getDoc()).not.toBe(doc.replace('‸', ''));
    expect(newestView(editor.getDoc()).text).toBe(newestView(made).text);
  });

  it('keeps the refusal where the key does nothing with Track Changes off either', async () => {
    // The first item of a list has no item above it to go under, tracked or not.
    const { editor, asked, notices } = load('- ‸one\n- two\n', ['make']);
    press(editor, 'Tab');
    await tick();
    expect(asked).toEqual([]);
    expect(notices).toHaveLength(1);
    expect(editor.getDoc()).toBe('- one\n- two\n');
  });
});
