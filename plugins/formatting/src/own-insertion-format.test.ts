// @vitest-environment happy-dom
// Bold or Strikethrough on all the text of a paragraph or an item that is your own pending
// insertion, with Track Changes on (#2112): the syntax goes into the insertion as typed text, and the
// format shows in the file, in its newest view and in every decision, read by micromark. An opener
// in front of the text on its line (an older form, read as raw HTML) gets its line first.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '@redlines/editor';
import { acceptAll, applyChanges, newestView, rejectAll } from '@redlines/format';
import { readHtml } from '../../../packages/format/src/micromark-read.ts';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n  p9q8: {by: ada, at: 2026-11-30T09:00Z}\n-->\n';

const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function mount(doc: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, tracking: true });
  const remove = createFormatting(editor, { author, notice: () => undefined });
  open.push({ editor, remove });
  return editor;
}

function press(editor: Editor, key: string): void {
  const init = { key, bubbles: true, cancelable: true };
  editor.view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', init));
  editor.view.contentDOM.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
}

function type(editor: Editor, text: string): void {
  for (const char of text) {
    editor.view.dispatch(editor.view.state.replaceSelection(char), { userEvent: 'input.type' });
  }
}

const html = (text: string) => readHtml(text).replace(/\n/g, '');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Formats all of `words` in the editor's document with `command`, and checks what it reads as. */
async function formatsShown(editor: Editor, words: string, command: string, tag: string) {
  const doc = editor.getDoc();
  const from = doc.indexOf(words);
  editor.view.dispatch({ selection: { anchor: from, head: from + words.length } });
  expect(editor.commands.run(command)).toBe(true);
  await settle();
  const after = editor.getDoc();
  const shown = html(after);
  expect(shown).toContain(`<${tag}>${words}</${tag}>`);
  expect(shown).toBe(html(newestView(after).text));
  expect(html(applyChanges(after, acceptAll(after)))).toBe(shown);
  expect(html(applyChanges(after, rejectAll(after)))).toBe(html(applyChanges(doc, rejectAll(doc))));
}

const COMMANDS = [
  ['format.bold', 'strong'],
  ['format.strike', 'del'],
] as const;

describe('a format on all the text of your own inserted paragraph or item (#2112)', () => {
  const written: [string, string, string][] = [
    [
      'a paragraph whose opener starts its line',
      '<!--ins p9q8-->My paragraph.<!--/p9q8-->',
      'My paragraph.',
    ],
    [
      'such a paragraph after another',
      'One.\n\n<!--ins p9q8-->My paragraph.<!--/p9q8-->',
      'My paragraph.',
    ],
    [
      'such a paragraph in a quote',
      '> One.\n>\n> <!--ins p9q8-->My paragraph.<!--/p9q8-->',
      'My paragraph.',
    ],
    [
      'an item whose opener is on its line',
      '- one\n- <!--ins p9q8-->My item<!--/p9q8-->',
      'My item',
    ],
    ['an item in the form of §3.3', '- one\n- <!--ins p9q8-->\n  My item<!--/p9q8-->', 'My item'],
  ];
  for (const [name, body, words] of written) {
    for (const [command, tag] of COMMANDS) {
      it(`${command} on ${name}`, async () => {
        await formatsShown(mount(body + LEDGER), words, command, tag);
      });
    }
  }

  const typed: [string, string, number, string[], string][] = [
    ['a paragraph typed after another', 'One.', 4, ['Enter', 'My paragraph.'], 'My paragraph.'],
    ['a paragraph typed in an empty file', '', 0, ['My paragraph.'], 'My paragraph.'],
    ['an item typed after another', '- one', 5, ['Enter', 'My item'], 'My item'],
    ['an item typed before another', '- one', 2, ['My item', 'Enter'], 'My item'],
    ['an item typed into an empty one', '- one\n- ', 8, ['My item'], 'My item'],
  ];
  for (const [name, doc, at, keys, words] of typed) {
    for (const [command, tag] of COMMANDS) {
      it(`${command} on ${name}`, async () => {
        const editor = mount(doc);
        editor.view.dispatch({ selection: { anchor: at } });
        for (const key of keys) {
          if (key === 'Enter') press(editor, key);
          else type(editor, key);
        }
        await settle();
        await formatsShown(editor, words, command, tag);
      });
    }
  }
});
