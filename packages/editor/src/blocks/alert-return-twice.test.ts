// @vitest-environment happy-dom
// Return twice at the end of an alert's text (#2070): the second Return leaves the alert, as it
// leaves a plain quote; with Track Changes on the newest view is the file Track Changes off writes,
// and rejecting gives the file back byte for byte.
import { accept, applyChanges, newestView, parse, reject } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript, type Step } from './script.ts';

const X: Step = { type: 'x' };

/** The file with every mark decided one way. */
function decided(text: string, decide: typeof reject): string {
  let now = text;
  for (let n = 0; n < 20; n++) {
    const mark = parse(now).marks.find((found) => found.kind !== 'cmt');
    if (!mark) break;
    now = applyChanges(now, decide(now, mark.id));
  }
  return now;
}
const rejected = (text: string) => decided(text, reject);
/** A file's text before its ledger, with no line breaks at its end. */
const body = (text: string) => text.split('\n\n<!-- redlines')[0]!.replace(/\n+$/, '');

/** The name of a row: its keys, the typed letter as `x`. */
const named = (doc: string, keys: readonly Step[]) =>
  `${doc}, ${keys.map((key) => (typeof key === 'string' ? key : 'x')).join(' ')}`;

function both(doc: string, keys: Step[]) {
  const off = runScript({ name: doc, doc, keys, tc: false, expect: {} });
  const on = runScript({ name: doc, doc, keys, tc: true, expect: {} });
  return { off, on };
}

function expectAlike(doc: string, keys: Step[]): string {
  const { off, on } = both(doc, keys);
  expect(off.refusals).toEqual([]);
  expect(on.refusals).toEqual([]);
  expect(newestView(on.file).text, 'newest view, Track Changes on').toBe(off.file);
  expect(rejected(on.file), 'every change rejected').toBe(on.start);
  const problems = Object.entries(invariantProblems(on)).filter(([, found]) => found.length > 0);
  expect(problems, 'every invariant').toEqual([]);
  expect(body(decided(on.file, accept)), 'every change accepted').toBe(body(off.file));
  return off.file;
}

describe("Return twice at the end of an alert's text leaves the alert (#2070)", () => {
  for (const doc of ['> [!NOTE]⏎> text‸', '> [!NOTE]⏎> text‸⏎⏎after', '> [!tip] A title⏎> text‸']) {
    for (const keys of [
      ['Enter', 'Enter', X],
      ['Mod-Enter', 'Mod-Enter', X],
    ] as const) {
      it(named(doc, keys), () => {
        const file = expectAlike(doc, [...keys]);
        const html = micromark(file);
        expect(html).toMatch(/<\/blockquote>\n<p>x<\/p>/);
        expect(html.match(/<blockquote>/g)).toHaveLength(1);
      });
    }
  }
});

// With a rule or an item right under the alert's text, the second Return writes the paragraph under
// the alert in one insertion, as under a plain quote (#2069): with Track Changes on, nothing is
// refused, accepting everything gives the file Track Changes off writes, rejecting gives the start,
// and the letter is a paragraph between the alert and the block below (#2222's review).
describe("Return twice at the end of an alert's text right above a rule or an item", () => {
  for (const [doc, below] of [
    ['> [!NOTE]⏎> text‸⏎---', '<hr />'],
    ['> [!NOTE]⏎> text‸⏎- item', '<ul>'],
  ] as const)
    it(named(doc, ['Enter', 'Enter', X]), () => {
      const file = expectAlike(doc, ['Enter', 'Enter', X]);
      const html = micromark(file);
      expect(html.match(/<blockquote>/g)).toHaveLength(1);
      expect(html.indexOf('</blockquote>\n<p>x</p>')).toBeGreaterThan(-1);
      expect(html.indexOf('<p>x</p>')).toBeLessThan(html.indexOf(below));
    });
});

// An alert in a list item takes the same path: the second Return leaves the alert and stays in the
// item (#2222's review).
describe("Return twice at the end of an alert's text in a list item", () => {
  for (const doc of ['- item⏎⏎  > [!NOTE]⏎  > text‸', '- item⏎⏎  > [!NOTE]⏎  > text‸⏎⏎- next'])
    it(named(doc, ['Enter', 'Enter', X]), () => {
      const file = expectAlike(doc, ['Enter', 'Enter', X]);
      const html = micromark(file);
      expect(html.match(/<blockquote>/g)).toHaveLength(1);
      expect(html).toMatch(/<\/blockquote>\n<p>x<\/p>\n<\/li>/);
    });
});

// A quote (an alert too) in a tight list item, right above the next item: one replacement of the
// list, with Track Changes on as off (#2222's second review).
describe('Return at the end of a quote in a tight list item, right above the next item', () => {
  for (const doc of ['- item⏎  > text here‸⏎- next', '- item⏎  > [!NOTE]⏎  > text here‸⏎- next'])
    for (const keys of [['Enter'], ['Enter', X], ['Enter', 'Enter', X]] as Step[][])
      it(named(doc, keys), () => {
        expectAlike(doc, keys);
      });
});

/** The file with every mark of Ada's (not Bo's) rejected. */
function adaRejected(text: string): string {
  let now = text;
  for (let n = 0; n < 20; n++) {
    const mark = parse(now).marks.find((found) => found.kind !== 'cmt' && found.entry.by !== 'bo');
    if (!mark) break;
    now = applyChanges(now, reject(now, mark.id));
  }
  return now;
}

// Bo's pending change on the quote's last line, or in the list under it: outside an item the one
// insertion rewrites nothing of the list, so it is written there too, and Bo's change stays his
// (#2222's second review).
describe("Return twice at the end of a quote above a list, another person's change near", () => {
  for (const doc of [
    '> [!NOTE]⏎> text <ins>new </ins>here‸⏎- item',
    '> [!NOTE]⏎> text here‸⏎- <ins>new </ins>item',
    '> text <ins>new </ins>here‸⏎- item',
    '> text here‸⏎- <ins>new </ins>item',
  ])
    for (const keys of [
      ['Enter', X],
      ['Enter', 'Enter', X],
      ['Mod-Enter', 'Mod-Enter', X],
    ] as Step[][])
      it(named(doc, keys), () => {
        const off = runScript({ name: doc, doc, keys, tc: false, others: 'bo', expect: {} });
        const on = runScript({ name: doc, doc, keys, tc: true, others: 'bo', expect: {} });
        expect(on.refusals).toEqual([]);
        expect(newestView(on.file).text, 'newest view').toBe(newestView(off.file).text);
        expect(body(adaRejected(on.file)), "Ada's changes rejected").toBe(body(on.start));
        expect(parse(on.file).marks.filter((m) => m.entry.by === 'bo')).toHaveLength(1);
        const problems = Object.entries(invariantProblems(on)).filter(([, found]) => found.length);
        expect(problems, 'every invariant').toEqual([]);
      });
});

// Right above a block that ends the paragraph and that no lazy line can be (a rule of `*`, a fence, a
// heading, an HTML block), the empty paragraph's two edits leave the blank line above the block
// untracked: an alert's text keeps the write it had before #2070, which with Track Changes on is
// asked about, in the words of a line break the format can't place, and writes nothing (#2222's
// second review).
describe("Return at the end of an alert's text right above a block no lazy line can be", () => {
  for (const below of ['***', '___', '```⏎code⏎```', '# Head', '<div>x</div>'])
    it(named(`> [!NOTE]⏎> text here‸⏎${below}`, ['Enter']), () => {
      const doc = `> [!NOTE]⏎> text here‸⏎${below}`;
      const on = runScript({ name: doc, doc, keys: ['Enter'], tc: true, expect: {} });
      expect(on.refusals).toEqual(["A line break at the end of this text can't be tracked."]);
      expect(on.file).toBe(on.start);
    });
});
