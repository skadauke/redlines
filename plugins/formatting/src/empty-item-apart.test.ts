// @vitest-environment happy-dom
// A list command on an item with no text, where a pending deletion runs into the list's first item
// or takes its text (the third look at #2179): the list's replacement would start after that item,
// and its opener's line would part the item from the list once the deletion is rejected. Held back
// to the next rung: asked about without tracking, or refused, as the Epic did; never written so.
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import {
  accept,
  applyChanges,
  EditError,
  newestView,
  parse,
  reject,
  trackedEdit,
} from '@redlines/format';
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

const FIRST = 'bcdfghjkmnpqrstvwxz';
const REST = 'bcdfghjkmnpqrstvwxz23456789';
/** A context whose first id is `id`. */
const by = (author: typeof ada, id: string) => {
  const bytes = [...id].map((c, i) => (i === 0 ? FIRST : REST).indexOf(c));
  let at = 0;
  return {
    author,
    time: '2026-10-31T09:00Z',
    random: (n: number) => Uint8Array.from(bytes.slice(at, (at += n))),
  };
};

/** Every order of accepting and rejecting the marks of `text` ends in one text for each set of
 * decisions, and none is refused (the format's oracle, which needs Node's types, without them). */
function expectSound(label: string, text: string): void {
  const ids = parse(text)
    .marks.filter((mark) => mark.kind !== 'cmt')
    .map((mark) => mark.id);
  expect(ids.length, label).toBeLessThanOrEqual(4);
  const orders = (list: string[]): string[][] =>
    list.length <= 1
      ? [list]
      : list.flatMap((id, i) =>
          orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [id, ...rest]),
        );
  for (let mask = 0; mask < 1 << ids.length; mask++) {
    const results = new Set<string>();
    for (const order of orders(ids)) {
      let current = text;
      for (const id of order) {
        if (!parse(current).marks.some((mark) => mark.id === id)) continue;
        const decide = (mask >> ids.indexOf(id)) & 1 ? accept : reject;
        try {
          current = applyChanges(current, decide(current, id));
        } catch (error) {
          if (error instanceof EditError) {
            throw new Error(`${label}: ${id} refused in ${order.join(' ')}`, { cause: error });
          }
          throw error;
        }
      }
      results.add(current);
    }
    expect(results.size, `${label}: decisions ${mask}`).toBe(1);
  }
}

const LIST = 'Intro.\n\n- alpha\n\n- \n\n- gamma\n\nAfter.\n';

/** The pending deletions of the review's 14 rows: Bo's or Ada's from Intro into alpha, Ada's of
 * alpha's text. */
const DELETIONS: [string, typeof ada, (text: string) => [number, number]][] = [
  [
    "Bo's deletion from Intro into alpha",
    bo,
    (t) => [t.indexOf('Intro') + 2, t.indexOf('alpha') + 3],
  ],
  [
    'your deletion from Intro into alpha',
    ada,
    (t) => [t.indexOf('Intro') + 2, t.indexOf('alpha') + 3],
  ],
  ["your deletion of alpha's text", ada, (t) => [t.indexOf('alpha'), t.indexOf('alpha') + 5]],
];

describe('Checkboxes on an empty item after a deletion into the list (#2179, third look)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [name, who, span] of DELETIONS) {
      const text = LIST.replaceAll('\n', eol);
      const [from, to] = span(text);
      const doc = applyChanges(text, trackedEdit(text, { from, to, insert: '' }, by(who, 'k3x9')));
      // In the editor's text, whose line breaks are one character.
      const lf = doc.replaceAll('\r\n', '\n');
      const empty = lf.search(/^- $/m) + 2;
      // The first item's line, where the deletion left one.
      const first = lf.indexOf('\n\n') + 2;
      const ranges: [string, number, number][] = [
        ['the caret in the empty item', empty, empty],
        ['the whole list', first, lf.indexOf('gamma') + 5],
        ['from the first item’s text', first + 2, empty],
      ];
      for (const [where, anchor, head] of ranges)
        it(`${name}, ${where} ${eol === '\n' ? 'LF' : 'CRLF'}`, async () => {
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
          editor.view.dispatch({ selection: { anchor, head } });
          editor.commands.run('block.task');
          await new Promise((resolve) => setTimeout(resolve, 0));
          const after = editor.getDoc();
          const label = `${JSON.stringify(after)} asked ${JSON.stringify(asked)}`;
          // No replacement of the list is written tracked.
          const fresh = parse(after).marks.filter(
            (m) => !parse(doc).marks.some((o) => o.id === m.id),
          );
          expect(
            fresh.filter((m) => m.kind === 'sub'),
            label,
          ).toEqual([]);
          // The deletion is kept.
          expect(
            parse(after).marks.some((m) => m.id === 'k3x9'),
            label,
          ).toBe(true);
          // Whatever is written, tracked or not, reads alike in every order of decisions. (That
          // each file reads as its newest view in micromark is held in packages/format, by
          // `empty-item-kin.test.ts`: the page's program has no Node's types for its oracle.)
          expectSound(label, after);
          if (after !== doc) expect(newestView(after).text, label).toMatch(/^- \[ \] /m);
        });
    }
});
