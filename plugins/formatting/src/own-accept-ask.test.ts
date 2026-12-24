// @vitest-environment happy-dom
// Body, or a list's own off command, on an item of the author's own typing where nothing can be
// written tracked and Track Changes off is blocked by their own pending line break (the review of
// #2170): a numbered item typed in the middle of its list, or a first item typed at the document's
// start, with another pending change in the list.
// - Every change the list's replacement would take in is the author's own: asked as the block keys
//   ask (format §3.13), "Making this edit accepts your … pending changes"; Make Edit accepts them
//   and makes the command tracked on the list they leave, Cancel changes nothing.
// - Another person's change in the list: a first item is taken out alone, from its marker, and
//   their change stays theirs (#2252); a numbered middle item is refused, in words that say what
//   to do.
// Make Edit writes the command tracked where a write holds on what accepting leaves (a numbered
// middle item: the list's replacement, its old text the list before the item was typed), else as
// Track Changes off writes it (a first item, whose list's replacement would fold your other words).
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '@redlines/editor';
import {
  accept,
  applyChanges,
  EditError,
  reject,
  fineEdit,
  LIST_PENDING,
  newestView,
  parse,
  untrackedFormat,
} from '@redlines/format';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const ada = author;
const bo = { handle: 'bo', name: 'Bo Chen' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

const ids = (prefix: string) => [...'bcdfghjk'].map((c) => `${prefix}${c}x9`);
let drawn: string[] = [];
const context = (who: typeof ada) => ({
  author: who,
  time: '2026-10-31T09:00Z',
  random: (n: number) => {
    const id = drawn.shift() ?? 'zzzz';
    return new Uint8Array([...id].map((c) => c.charCodeAt(0))).slice(0, n);
  },
});

/** Every order of accepting and rejecting the marks of `text` ends in one text for each set of
 * decisions, and none is refused. */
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

/** `text` with `insert` typed at `at` by `who`, tracked. */
function typed(text: string, at: number, insert: string, who: typeof ada, prefix: string): string {
  drawn = ids(prefix);
  return applyChanges(text, fineEdit(text, { from: at, to: at, insert }, context(who)));
}

async function run(doc: string, command: string, answer: 'make' | 'cancel') {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    onNotice: (message) => notices.push(message),
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: (m) => notices.push(m) });
  open.push({ editor, remove });
  editor.view.dispatch({ selection: { anchor: doc.indexOf('fresh') + 1 } });
  editor.commands.run(command);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { after: editor.getDoc(), asked, notices };
}

/** The shapes: a numbered list with Ada's new item in the middle, or a list at the document's
 * start with her new first item; and her own words, or Bo's, elsewhere in it. */
function shape(where: 'middle' | 'first', marker: string, whose: 'ada' | 'bo', eol: string) {
  const [m1, m2] = marker === '1. ' ? ['1. ', '2. '] : [marker, marker];
  let doc = `${m1}one${eol}${m2}two${eol}`;
  const end = doc.indexOf('two') + 3;
  doc = typed(doc, end, ' more', whose === 'ada' ? ada : bo, 'q');
  if (where === 'middle') {
    doc = typed(doc, doc.indexOf(eol), `${eol}${m2}fresh`, ada, 'm');
  } else {
    doc = typed(doc, m1.length, `fresh${eol}${m2}`, ada, 'm');
  }
  return doc;
}

describe('a change of kind on your own new item that only accepting can make (#2170 review)', () => {
  const rows: ['middle' | 'first', string, string][] = [
    ['middle', '1. ', 'block.body'],
    ['middle', '1. ', 'block.ol'],
    ['first', '- ', 'block.body'],
    ['first', '- ', 'block.ul'],
    ['first', '1. ', 'block.body'],
    ['first', '- [ ] ', 'block.task'],
  ];
  for (const eol of ['\n', '\r\n'])
    for (const [where, marker, command] of rows) {
      const label = `${command} on a ${marker.trim()} ${where} item ${JSON.stringify(eol)}`;
      it(`asks to accept your changes, then makes it tracked: ${label}`, async () => {
        const doc = shape(where, marker, 'ada', eol);
        const made = await run(doc, command, 'make');
        expect(made.asked).toHaveLength(1);
        expect(made.asked[0]).toMatch(/^Making this edit accepts your \d+ pending changes?/);
        expect(made.notices.filter((n) => !n.startsWith('Tracked as a replacement'))).toEqual([]);
        // The question says so where the edit ends untracked (#2186): no mark of the command's.
        const before = new Set(parse(doc).marks.map((mark) => mark.id));
        const untracked = parse(made.after).marks.every((mark) => before.has(mark.id));
        expect((made.asked[0] ?? '').includes(" The edit won't be tracked. "), made.after).toBe(
          untracked,
        );
        // Ada's own changes accepted, the command made: it reads as the Track Changes off bytes.
        const view = newestView(doc);
        const c = view.text.indexOf('fresh') + 1;
        let off: string | undefined;
        try {
          off = applyChanges(
            view.text,
            untrackedFormat(view.text, { from: c, to: c }, { kind: 'block', to: 'p' }),
          );
        } catch {
          off = undefined;
        }
        // (With CRLF, Body on a first item is refused with Track Changes off too: #2179 lifts it.)
        if (off !== undefined) expect(newestView(made.after).text).toBe(off);
        else expect(newestView(made.after).text).toMatch(/^fresh\r\n\r\n/);
        expect(
          parse(made.after).marks.some((mark) => ['mbx9', 'mcx9', 'qbx9'].includes(mark.id)),
        ).toBe(false);
        expectSound(label, made.after);
      });
      it(`changes nothing on Cancel: ${label}`, async () => {
        const doc = shape(where, marker, 'ada', eol);
        const made = await run(doc, command, 'cancel');
        expect(made.asked).toHaveLength(1);
        expect(made.after).toBe(doc);
      });
      it(`keeps Bo's change his: the first item alone, or refused saying what to do: ${label}`, async () => {
        const doc = shape(where, marker, 'bo', eol);
        const made = await run(doc, command, 'make');
        expect(made.asked).toEqual([]);
        if (where === 'first') {
          // The first item is taken out alone, from its marker (#2252): its replacement's old
          // text is the item before Ada typed hers, and Bo's words further down stay his, live.
          const written = parse(made.after);
          expect(written.marks.filter((mark) => mark.entry.by === 'bo')).toHaveLength(
            parse(doc).marks.filter((mark) => mark.entry.by === 'bo').length,
          );
          expect(made.after).toMatch(
            new RegExp(`^<!--sub [a-z0-9]{4} ${marker.replace(/[[\].]/g, '\\$&')}one-->`),
          );
          const view = newestView(doc);
          const c = view.text.indexOf('fresh') + 1;
          let off: string | undefined;
          try {
            off = applyChanges(
              view.text,
              untrackedFormat(view.text, { from: c, to: c }, { kind: 'block', to: 'p' }),
            );
          } catch {
            off = undefined;
          }
          if (off !== undefined) expect(newestView(made.after).text).toBe(off);
          expectSound(label, made.after);
          return;
        }
        expect(made.after).toBe(doc);
        // The numbered middle item's refusal names what to do.
        expect(made.notices).toEqual([LIST_PENDING]);
      });
    }
});
