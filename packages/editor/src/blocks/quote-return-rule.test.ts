// @vitest-environment happy-dom
// Return at the end of a quote right above a rule or an item, Track Changes on (#2069): the
// paragraph under the quote that Track Changes off writes, as a tracked insertion, not the letter
// typed into the quote's line.
import { newestView, parse, reject, applyChanges } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript, type Step } from './script.ts';

const X: Step = { type: 'x' };

/** The file with every mark rejected. */
function rejected(text: string): string {
  let now = text;
  for (let n = 0; n < 20; n++) {
    const mark = parse(now).marks.find((found) => found.kind !== 'cmt');
    if (!mark) break;
    now = applyChanges(now, reject(now, mark.id));
  }
  return now;
}

function both(doc: string, keys: Step[], others?: string) {
  const off = runScript({ name: doc, doc, keys, tc: false, others, expect: {} });
  const on = runScript({ name: doc, doc, keys, tc: true, others, expect: {} });
  return { off, on };
}

/** The name of a row: its keys, the typed letter as `x`. */
const named = (doc: string, keys: readonly Step[]) =>
  `${doc}, ${keys.map((key) => (typeof key === 'string' ? key : 'x')).join(' ')}`;

/** The ids of the marks of a file, comments left out. */
const ids = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.kind !== 'cmt')
    .map((mark) => mark.id);

/** A file's text before its ledger. */
const body = (text: string) => text.split('\n\n<!-- redlines')[0];

function expectAlike(doc: string, keys: Step[]): string {
  const { off, on } = both(doc, keys);
  expect(off.refusals).toEqual([]);
  expect(on.refusals).toEqual([]);
  expect(newestView(on.file).text, 'newest view, Track Changes on').toBe(off.file);
  expect(rejected(on.file), 'every change rejected').toBe(on.start);
  const problems = Object.entries(invariantProblems(on)).filter(([, found]) => found.length > 0);
  expect(problems, 'every invariant').toEqual([]);
  return off.file;
}

describe('Return at the end of a quote above a rule or an item (#2069)', () => {
  for (const [doc, wanted] of [
    ['> two‸⏎---', '> two⏎⏎x⏎⏎---'],
    ['- > two‸⏎- b', '- > two⏎⏎  x⏎⏎- b'],
  ] as const) {
    for (const keys of [
      ['Enter', X],
      ['Enter', 'Enter', X],
      ['Mod-Enter', X],
    ] as const) {
      it(named(doc, keys), () => {
        const file = expectAlike(doc, [...keys]);
        // ↩ and ⌘↩ open a paragraph in the quote; ↩ twice leaves it, a paragraph under it.
        if (keys.length !== 3) return;
        expect(file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
      });
    }
  }
});

// The one insertion is only for the two shapes #2069 names: with any other block right under the
// quote's text (#2223's review), Return writes as it did, with Track Changes on: the empty paragraph
// opens with no refusal, and Backspace gives the file back.
describe('Return at the end of a quote above another block keeps its write', () => {
  for (const doc of [
    '> two‸⏎***',
    '> two‸⏎# H',
    '> > two‸⏎# H',
    '- > two‸⏎***',
    '> two‸⏎```⏎c⏎```',
    '> two‸⏎<div>x</div>',
  ])
    for (const keys of [['Enter'], ['Enter', 'Backspace']] as Step[][])
      it(named(doc, keys), () => {
        const on = runScript({ name: doc, doc, keys, tc: true, expect: {} });
        expect(on.refusals).toEqual([]);
        if (keys.length === 2) expect(body(on.file), 'the file back').toBe(body(on.start));
      });
});

// Another person's change in the next item (#2223's review): Ada's write never takes Bo's mark in.
describe("Return at the end of a quote in an item above another person's change", () => {
  for (const doc of ['- > two‸⏎- <sub q>b</sub>', '- > two‸⏎- <ins>b</ins>', '- > two‸⏎- b<del q>'])
    for (const keys of [
      ['Enter', X],
      ['Enter', 'Enter', X],
      ['Mod-Enter', X],
    ] as Step[][])
      it(named(doc, keys), () => {
        const on = runScript({ name: doc, doc, keys, tc: true, others: 'bo', expect: {} });
        const bos = ids(on.start);
        expect(bos.length, 'Bo has a mark').toBe(1);
        expect(ids(on.file), "Bo's mark, on its own").toContain(bos[0]);
      });
});

// An alert's text right above an HTML block that a comment, `<?`, `<!` and a letter or `<![CDATA[`
// starts (#2222's third review): the Epic's write, never a replacement of the alert and the line
// below that takes Bo's pending insertion into its old text.
describe("Return at the end of an alert's text above an HTML comment keeps Bo's mark", () => {
  for (const below of ['<!-- c -->', '<?x?>', '<!DOCTYPE html>', '<![CDATA[x]]>'])
    for (const keys of [
      ['Enter', X],
      ['Mod-Enter', 'Mod-Enter', X],
    ] as Step[][]) {
      const doc = `> [!NOTE]⏎> text <ins>new </ins>here‸⏎${below}`;
      it(named(doc, keys), () => {
        const on = runScript({ name: doc, doc, keys, tc: true, others: 'bo', expect: {} });
        const bos = ids(on.start);
        expect(bos.length, 'Bo has a mark').toBe(1);
        expect(ids(on.file), "Bo's mark, on its own").toContain(bos[0]);
        expect(on.file, "Bo's insertion as it was").toContain(
          `<!--ins ${bos[0]}-->new <!--/${bos[0]}-->`,
        );
        expect(on.file, 'no marker escaped in a payload').not.toContain('<!-\\-');
      });
    }
});
