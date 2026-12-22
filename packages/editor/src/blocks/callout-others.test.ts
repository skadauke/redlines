// @vitest-environment happy-dom
// ⇧↩ at the start of a callout's text, then a letter, with Track Changes on, where another person
// has a pending change in the callout's head paragraph or at its edges (#2018): the person is asked
// first. Make Edit writes the Track-Changes-off file, the other person's marks live in it; Cancel
// leaves the file's bytes as they were. A change of theirs in another block asks nothing.
import { runScopeHandlers } from '@codemirror/view';
import { accept, applyChanges, reject } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

/** A file from the notation: `⏎` a line break (`eol`), `‸` the caret, `<Y>` and `<Z>` Bo's
 * insertions of those letters. */
function file(doc: string, eol: string): { text: string; at: number; ids: string[] } {
  const ids: string[] = [];
  let text = doc.replace(/<([YZ])>/g, (_all, letter: string) => {
    const id = letter === 'Y' ? 'k3x9' : 'm4p7';
    ids.push(id);
    return `<!--ins ${id}-->${letter}<!--/${id}-->`;
  });
  const entries = ids.map((id) => `  ${id}: {by: bo, at: 2026-11-01T10:00Z}⏎`).join('');
  text = `${text}⏎<!-- redlines⏎version: 1⏎marks:⏎${entries}-->⏎`;
  const at = text.indexOf('‸');
  text = text.replace('‸', '');
  // The caret's offset in the document, where a CRLF is one character.
  return { text: text.replaceAll('⏎', eol), at, ids };
}

function play(doc: string, eol: string, tracking: boolean, answer: UntrackedAnswer) {
  const { text, at, ids } = file(doc, eol);
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const editor = parsed(
    createEditor(parent, {
      doc: text,
      ...(doc.startsWith(':::') ? { dialect: 'pandoc' as const } : {}),
      author: { handle: 'ada', name: 'Ada' },
      tracking,
      view: 'redlines',
      askUntracked: {
        ask: (reason) => {
          asked.push(reason);
          return Promise.resolve(answer);
        },
        skip: () => false,
      },
    }),
  );
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: at } });
  const enter = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true });
  expect(runScopeHandlers(editor.view, enter, 'editor')).toBe(true);
  editor.view.dispatch(editor.view.state.replaceSelection('w'), { userEvent: 'input.type' });
  return { editor, asked, before: text, ids };
}

/** The file with each of `ids` accepted or rejected, in the order given. */
function decided(text: string, order: readonly [string, boolean][]): string {
  let now = text;
  for (const [id, yes] of order) now = applyChanges(now, yes ? accept(now, id) : reject(now, id));
  return now;
}

/** Every order of deciding `ids`, each accepted or rejected. */
function orders(ids: readonly string[]): [string, boolean][][] {
  if (ids.length === 0) return [[]];
  return ids.flatMap((id) =>
    [true, false].flatMap((yes) =>
      orders(ids.filter((other) => other !== id)).map((rest) => [
        [id, yes] as [string, boolean],
        ...rest,
      ]),
    ),
  );
}

const SHAPES = [
  ['an alert, their insertion at the start of its text', '> [!NOTE]⏎> ‸<Y> pears⏎'],
  [
    'an alert, their insertion at the end of its text, another in a callout before it',
    '> [!NOTE]⏎> apples <Z>⏎⏎> [!TIP]⏎> ‸pears <Y>⏎',
  ],
  [
    'a Quarto callout, their insertion at the start of its text',
    '::: {.callout-note}⏎‸<Y> pears⏎:::⏎',
  ],
  [
    'a Quarto callout, their insertion at the end of its text, another in a callout before it',
    '::: {.callout-note}⏎apples <Z>⏎:::⏎⏎::: {.callout-tip}⏎‸pears <Y>⏎:::⏎',
  ],
] as const;

describe("⇧↩ then a letter at the start of a callout's text, another person's change in it (#2018)", () => {
  for (const [name, doc] of SHAPES) {
    for (const eol of ['\n', '\r\n']) {
      const label = `${name}${eol === '\n' ? '' : ', CRLF'}`;

      it(`${label}: asked; Make Edit writes the Track-Changes-off file, their marks live`, async () => {
        const off = play(doc, eol, false, 'make');
        await tick();
        const { editor, asked, ids } = play(doc, eol, true, 'make');
        await tick();
        expect(asked).toHaveLength(1);
        const made = editor.getDoc();
        expect(made).toBe(off.editor.getDoc());
        for (const order of orders(ids)) {
          expect(decided(made, order)).toBe(decided(off.editor.getDoc(), order));
        }
      });

      it(`${label}: asked; Cancel leaves the bytes as they were`, async () => {
        const { editor, asked, before } = play(doc, eol, true, 'cancel');
        await tick();
        expect(asked).toHaveLength(1);
        expect(editor.getDoc()).toBe(before);
      });
    }
  }

  // Their change at the end of another callout right before it, and none in this one: it ends at
  // the edge of the head's paragraph, which no replacement takes in (format §3.12), so the person is
  // asked too, rather than the open paragraph's line breaks written as the file's own.
  for (const eol of ['\n', '\r\n']) {
    const doc = '> [!NOTE]⏎> apples <Z>⏎⏎> [!TIP]⏎> ‸pears⏎';
    const label = `their insertion at the end of a callout right before it${eol === '\n' ? '' : ', CRLF'}`;
    it(`${label}: asked; Make Edit writes the Track-Changes-off file`, async () => {
      const off = play(doc, eol, false, 'make');
      const { editor, asked, ids } = play(doc, eol, true, 'make');
      await tick();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(off.editor.getDoc());
      for (const order of orders(ids)) {
        expect(decided(editor.getDoc(), order)).toBe(decided(off.editor.getDoc(), order));
      }
    });
    it(`${label}: asked; Cancel leaves the bytes as they were`, async () => {
      const { editor, asked, before } = play(doc, eol, true, 'cancel');
      await tick();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(before);
    });
  }

  // Their change in a block after the callout, apart from it: the head's paragraph is replaced, the
  // author's own, and nothing is asked. Rejecting it gives the bytes before; accepting it, the
  // Track-Changes-off file; theirs is decided alike either way.
  for (const eol of ['\n', '\r\n']) {
    it(`their insertion in a paragraph after the callout${eol === '\n' ? '' : ', CRLF'}: no ask, sound`, async () => {
      const doc = '> [!TIP]⏎> ‸pears⏎⏎Later <Z> text.⏎';
      const off = play(doc, eol, false, 'cancel');
      const { editor, asked, before, ids } = play(doc, eol, true, 'cancel');
      await tick();
      expect(asked).toEqual([]);
      const made = editor.getDoc();
      // The author's own changes: the ids the file has that it didn't.
      const mine = [...made.matchAll(/<!--(?:ins|sub|split|del) ([a-z0-9]+)/g)]
        .map((found) => found[1]!)
        .filter((id) => !ids.includes(id));
      expect(mine.length).toBeGreaterThan(0);
      for (const order of orders(ids)) {
        const all = (yes: boolean) => mine.map((id) => [id, yes] as [string, boolean]);
        expect(decided(made, [...all(false), ...order])).toBe(decided(before, order));
        expect(decided(made, [...all(true), ...order])).toBe(decided(off.editor.getDoc(), order));
      }
    });
  }
});
