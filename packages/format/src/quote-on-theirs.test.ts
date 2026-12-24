// Quote put on blocks with another person's pending change in them or beside them (#2289): the
// quote's replacement never takes their change into its old text, which accepting it would decide.
// It is written so that theirs stays out (the unit that leaves it out, else the quote written apart
// from their marks), or the editor asks to make it without tracking (widen tier). The inputs are the
// review harness's rows that lost Bo's mark at epic/2199 52708a348.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll } from './decide.ts';
import { EditError } from './errors.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { tierOfCode } from './refusals.ts';
import { ada, context, expectEachLineOldOrNew } from './test-helpers.ts';

const IDS = ['tqq8', 'bkm3', 'cvn7', 'dwp4', 'fxr6', 'gzs9', 'hjt2', 'kmv5'];
const QUOTE = { kind: 'quote', on: true } as const;

const DOCS: Record<string, string> = {
  'far-move-bo':
    "Far above one.\n\nFar above two.\n\nBefore.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n\nAfter.\n\n<!--ins cnhz-->\n\nFar below two.<!--/cnhz--><!--split xkxt-->\n\nFar below one.<!--del bmnq \\n\\nFar below two.-->\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  cnhz: {by: bo, at: 2026-10-31T09:00Z, group: x6w3, move: bmnq}\n  xkxt: {by: bo, at: 2026-10-31T09:00Z, group: x6w3}\n  bmnq: {by: bo, at: 2026-10-31T09:00Z, group: x6w3, move: cnhz}\n-->\n",
  'around-ins-para':
    "Before.\n\n<!--ins qbrb-->Intro.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n<!--/qbrb-->\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  cy: {name: Cy Park}\nmarks:\n  qbrb: {by: bo, at: 2026-10-13T22:30Z}\n-->\n",
  'bo-ins-above':
    "Before<!--ins tn4s--> more<!--/tn4s-->.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  tn4s: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'bo-ins-below':
    "Before.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n\nAfter<!--ins jbdj--> more<!--/jbdj-->.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  jbdj: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'small-ins-above':
    "Before<!--ins tftf--> more<!--/tftf-->.\n\n+----+----+\n| a  | b  |\n+----+----+\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  tftf: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'far-below-ins':
    "Far above one.\n\nFar above two.\n\nBefore.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n\nAfter.\n\nFar below one.\n\nFar below two<!--ins z376--> more<!--/z376-->.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  z376: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'beside-below-hl':
    "Far above one.\n\nFar above two.\n\nBefore.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n\n<!--hl t48w-->\n\nAfter<!--/t48w-->.\n\nFar below one.\n\nFar below two.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  t48w: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'around-quote':
    "Before.\n\n> <!--ins qbrb-->\n>\n> +---------+---------+\n> | Fruit   | Notes   |\n> +=========+=========+\n> | Apples  | - red   |\n> |         | - green |\n> +---------+---------+\n> | Pears   | soft    |\n> +---------+---------+\n> <!--/qbrb-->\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  cy: {name: Cy Park}\nmarks:\n  qbrb: {by: bo, at: 2026-10-13T22:30Z}\n-->\n",
  'item-sub-below':
    "- Item.\n\n  +---------+---------+\n  | Fruit   | Notes   |\n  +=========+=========+\n  | Apples  | - red   |\n  |         | - green |\n  +---------+---------+\n  | Pears   | soft    |\n  +---------+---------+\n\n  <!--sub n9ss More-->\n\n  Most<!--/n9ss--> words.\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  n9ss: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'bo-del-below':
    "Before.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n\n<!--del vcbp Af-->\n\nter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  vcbp: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'far-above-fmt':
    "<!--fmt cprs +bold-->\n\n**Far above one**<!--/cprs-->.\n\nFar above two.\n\nBefore.\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n\nAfter.\n\nFar below one.\n\nFar below two.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  cprs: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
  'lib-ins-table':
    "Before.\n\n<!--ins m3sr-->\n\n+---------+---------+<!--split kbd8-->\n| Fruit   | Notes   |<!--split tgqq-->\n+=========+=========+<!--split h4m2-->\n| Apples  | - red   |\n|         | - green |<!--split ftvs-->\n+---------+---------+<!--split kv7p-->\n| Pears   | soft    |<!--split dq3f-->\n+---------+---------+<!--/m3sr--><!--split fqrt-->\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  m3sr: {by: bo, at: 2026-10-31T09:00Z}\n  kbd8: {by: bo, at: 2026-10-31T09:00Z}\n  tgqq: {by: bo, at: 2026-10-31T09:00Z}\n  h4m2: {by: bo, at: 2026-10-31T09:00Z}\n  ftvs: {by: bo, at: 2026-10-31T09:00Z}\n  kv7p: {by: bo, at: 2026-10-31T09:00Z}\n  dq3f: {by: bo, at: 2026-10-31T09:00Z}\n  fqrt: {by: bo, at: 2026-10-31T09:00Z}\n-->\n",
};

/** The ids of every mark of another person in `text`. */
const theirs = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.entry?.by !== 'ada')
    .map((mark) => mark.id);

/** Bo's marks stand in `out`, none in an old text, and accepting Ada's leaves them. */
function expectTheirsKept(text: string, out: string) {
  const before = theirs(text);
  expect(theirs(out).toSorted()).toEqual(before.toSorted());
  const held = payloadMarksOf(parse(out)).map((found) => found.mark.id);
  expect(held.filter((id) => before.includes(id))).toEqual([]);
  const mine = new Set(
    parse(out)
      .marks.filter((mark) => mark.entry?.by === 'ada')
      .map((m) => m.id),
  );
  const accepted = applyChanges(
    out,
    acceptAll(out, (mark) => mine.has(mark.id), 'pandoc'),
  );
  expect(theirs(accepted).toSorted()).toEqual(before.toSorted());
}

const quote = (doc: string, from: number, to: number) =>
  trackedFormat(DOCS[doc]!, { from, to }, QUOTE, context(ada, [...IDS], { dialect: 'pandoc' }));

describe("Quote over or beside another person's pending change (#2289)", () => {
  const WRITTEN: [string, number, number][] = [
    ['bo-ins-above', 0, 39],
    ['bo-ins-below', 186, 224],
    ['small-ins-above', 0, 39],
    ['far-below-ins', 242, 288],
  ];
  it.each(WRITTEN)('%s, %i to %i: written with theirs kept out', (doc, from, to) => {
    const text = DOCS[doc]!;
    const out = applyChanges(text, quote(doc, from, to).changes);
    expectTheirsKept(text, out);
    expectEachLineOldOrNew(`${doc} ${from}-${to}`, text, out);
  });

  const ASKED: [string, number, number][] = [
    ['beside-below-hl', 218, 232],
    ['around-quote', 29, 52],
    ['item-sub-below', 129, 152],
    ['bo-del-below', 205, 205],
    ['far-above-fmt', 22, 22],
    ['lib-ins-table', 334, 340],
  ];
  it.each(ASKED)(
    '%s, %i to %i: asked, and the edit without tracking keeps theirs',
    (doc, from, to) => {
      const text = DOCS[doc]!;
      let error: unknown;
      try {
        quote(doc, from, to);
      } catch (thrown) {
        error = thrown;
      }
      expect(error).toBeInstanceOf(EditError);
      expect(tierOfCode((error as EditError).code)).toBe('widen');
      const off = applyChanges(
        text,
        untrackedFormat(text, { from, to }, QUOTE, { dialect: 'pandoc' }),
      );
      expect(theirs(off).toSorted()).toEqual(theirs(text).toSorted());
    },
  );

  // Refused, as the same command is with Track Changes off: no question could be answered.
  const REFUSED_BOTH: [string, number, number][] = [
    ['around-ins-para', 9, 30],
    ['lib-ins-table', 9, 24],
    ['far-move-bo', 226, 241],
  ];
  it.each(REFUSED_BOTH)(
    '%s, %i to %i: refused tracked, and refused without tracking',
    (doc, from, to) => {
      const text = DOCS[doc]!;
      expect(() => quote(doc, from, to)).toThrow(EditError);
      expect(() => untrackedFormat(text, { from, to }, QUOTE, { dialect: 'pandoc' })).toThrow(
        EditError,
      );
    },
  );
});
