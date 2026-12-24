// A tracked key typed near another person's pending change, with or without a table (#2531): the
// unit a key widens to (format §3.12) never takes their whole mark into its old text, which
// accepting the new replacement would decide. It is written around their mark, or the editor asks
// (a widen-tier question); never a write that loses it, and never a new refusal.
//
// The inputs are the review harness's (#2289, #2396) at epic/2199 52708a348: the five smallest
// first, then rows sampled from its 373 keys and 789 ranges that lost the mark.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { tierOfCode } from './refusals.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { MarkdownDialect } from './dialect.ts';
import type { TextChange } from './types.ts';

/** Ada's ids: as many as the widest write draws. */
const IDS = [
  'tqq8',
  'bkm3',
  'cvn7',
  'dwp4',
  'fxr6',
  'gzs9',
  'hjt2',
  'kmv5',
  'nqw3',
  'prx8',
  'stz6',
  'vbc4',
];

const DOCS: Record<string, string> = {
  'around-ins-tight':
    'Before.\n\n<!--ins qbrb-->\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n<!--/qbrb-->\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn\x27t matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  cy: {name: Cy Park}\nmarks:\n  qbrb: {by: bo, at: 2026-10-13T22:30Z}\n-->\n',
  'lib-ins-table':
    'Before.\n\n<!--ins m3sr-->\n\n+---------+---------+<!--split kbd8-->\n| Fruit   | Notes   |<!--split tgqq-->\n+=========+=========+<!--split h4m2-->\n| Apples  | - red   |\n|         | - green |<!--split ftvs-->\n+---------+---------+<!--split kv7p-->\n| Pears   | soft    |<!--split dq3f-->\n+---------+---------+<!--/m3sr--><!--split fqrt-->\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn\x27t matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  m3sr: {by: bo, at: 2026-10-31T09:00Z}\n  kbd8: {by: bo, at: 2026-10-31T09:00Z}\n  tgqq: {by: bo, at: 2026-10-31T09:00Z}\n  h4m2: {by: bo, at: 2026-10-31T09:00Z}\n  ftvs: {by: bo, at: 2026-10-31T09:00Z}\n  kv7p: {by: bo, at: 2026-10-31T09:00Z}\n  dq3f: {by: bo, at: 2026-10-31T09:00Z}\n  fqrt: {by: bo, at: 2026-10-31T09:00Z}\n-->\n',
  'lib-ins-intro-table':
    'Before.\n\n<!--ins d4vx-->\n\nIntro.<!--split wgg9-->\n\n+---------+---------+<!--split ph4k-->\n| Fruit   | Notes   |<!--split mzns-->\n+=========+=========+<!--split jg6j-->\n| Apples  | - red   |\n|         | - green |<!--split vnhs-->\n+---------+---------+<!--split sknk-->\n| Pears   | soft    |<!--split wb8f-->\n+---------+---------+<!--/d4vx--><!--split j84k-->\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn\x27t matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  d4vx: {by: bo, at: 2026-10-31T09:00Z}\n  wgg9: {by: bo, at: 2026-10-31T09:00Z}\n  ph4k: {by: bo, at: 2026-10-31T09:00Z}\n  mzns: {by: bo, at: 2026-10-31T09:00Z}\n  jg6j: {by: bo, at: 2026-10-31T09:00Z}\n  vnhs: {by: bo, at: 2026-10-31T09:00Z}\n  sknk: {by: bo, at: 2026-10-31T09:00Z}\n  wb8f: {by: bo, at: 2026-10-31T09:00Z}\n  j84k: {by: bo, at: 2026-10-31T09:00Z}\n-->\n',
  'html-in-ins':
    'Before.\n\n<!--ins qbrb-->\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n<!-- note -->\n<!--/qbrb-->\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn\x27t matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  cy: {name: Cy Park}\nmarks:\n  qbrb: {by: bo, at: 2026-10-13T22:30Z}\n-->\n',
  'html-line-in-ins':
    'Before.\n\n<!--ins qbrb-->\n\n+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+\n<!-- note --><!--/qbrb-->\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn\x27t matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  cy: {name: Cy Park}\nmarks:\n  qbrb: {by: bo, at: 2026-10-13T22:30Z}\n-->\n',
  'ctl-plusminus':
    'Before +- words.\n\n<!--sub r49r Middle-->\n\nCentre<!--/r49r-->.\n\nAfter.\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn\x27t matter.\nversion: 1\npeople:\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  r49r: {by: bo, at: 2026-10-31T09:00Z}\n-->\n',
  // Input 5 of #2531: Bo's highlight, in a GFM file with no table.
  'hl-gfm':
    'Before.\n\n<!--hl twzw-->\n\nAfter<!--/twzw-->.\n\nFar below one.\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  twzw: {by: bo, at: 2026-10-31T09:00Z}\n-->\n',
};

/**
 * Ada's edit, tracked: either a write that keeps every other person's mark live, theirs and out of
 * every old text, also once Ada's new marks are accepted; or a question (widen tier).
 */
function expectTheirsKept(doc: string, change: TextChange, dialect: MarkdownDialect = 'pandoc') {
  const text = DOCS[doc]!;
  const before = parse(text).marks.filter((mark) => mark.entry?.by !== 'ada');
  let out: string;
  try {
    out = applyChanges(
      text,
      trackedEdits(text, [change], context(ada, [...IDS], { dialect })).changes,
    );
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    expect(tierOfCode(error.code), error.message).toBe('widen');
    return;
  }
  const after = parse(out);
  for (const mark of before) {
    const now = after.marks.find((m) => m.id === mark.id);
    expect(now?.kind, `${mark.id} stands, in ${JSON.stringify(out)}`).toBe(mark.kind);
    expect(now?.entry?.by).toBe(mark.entry?.by);
  }
  const held = payloadMarksOf(after).map((found) => found.mark.id);
  expect(held.filter((id) => before.some((mark) => mark.id === id))).toEqual([]);
  const known = new Set(before.map((mark) => mark.id));
  const accepted = applyChanges(
    out,
    acceptAll(out, (mark) => !known.has(mark.id), dialect),
  );
  const left = new Set(parse(accepted).marks.map((mark) => mark.id));
  expect(before.map((mark) => mark.id).filter((id) => !left.has(id))).toEqual([]);
}

describe("a tracked key near another person's whole pending mark (#2531)", () => {
  it("x after the closer line of Bo's insertion around a table read as no grid table", () => {
    expectTheirsKept('around-ins-tight', { from: 213, to: 213, insert: 'x' });
  });
  it("x at the start of a rule line of a table in Bo's insertion, as the library writes it", () => {
    expectTheirsKept('lib-ins-table', { from: 104, to: 104, insert: 'x' });
  });
  it("x in an HTML comment under a table, in Bo's insertion", () => {
    expectTheirsKept('html-in-ins', { from: 204, to: 204, insert: 'x' });
  });
  it("Return in a paragraph above Bo's replacement, with no table", () => {
    expectTheirsKept('ctl-plusminus', { from: 8, to: 8, insert: '\n' });
  });
  it("deleting all of Bo's highlighted text and on, in a GFM file with no table", () => {
    const at = DOCS['hl-gfm']!.indexOf('After');
    expectTheirsKept('hl-gfm', { from: at, to: at + 12, insert: '' }, 'gfm');
  });

  const CASES: [string, number, number, string][] = [
    ['around-ins-tight', 213, 213, 'x'],
    ['around-ins-tight', 102, 102, '\n'],
    ['around-ins-tight', 125, 125, '\n'],
    ['around-ins-tight', 200, 200, '\n'],
    ['around-ins-tight', 26, 66, ''],
    ['around-ins-tight', 202, 214, ''],
    ['lib-ins-table', 104, 104, 'x'],
    ['lib-ins-table', 86, 86, '\n'],
    ['lib-ins-table', 138, 138, '\n'],
    ['lib-ins-table', 196, 196, '\n'],
    ['lib-ins-table', 233, 233, '\n'],
    ['lib-ins-table', 24, 64, ''],
    ['lib-ins-table', 78, 118, 'z'],
    ['lib-ins-table', 132, 172, ''],
    ['lib-ins-table', 202, 205, 'z'],
    ['lib-ins-table', 250, 290, ''],
    ['lib-ins-intro-table', 50, 50, 'x'],
    ['lib-ins-intro-table', 89, 89, '\n'],
    ['lib-ins-intro-table', 162, 162, '\n'],
    ['lib-ins-intro-table', 220, 220, '\n'],
    ['lib-ins-intro-table', 258, 258, '\n'],
    ['lib-ins-intro-table', 0, 40, ''],
    ['lib-ins-intro-table', 68, 108, ''],
    ['lib-ins-intro-table', 126, 138, 'z'],
    ['lib-ins-intro-table', 208, 248, 'z'],
    ['lib-ins-intro-table', 266, 269, ''],
    ['html-in-ins', 204, 204, 'x'],
    ['html-in-ins', 206, 206, 'p\n\nq'],
    ['html-in-ins', 212, 212, '\n'],
    ['html-in-ins', 221, 221, 'p\n\nq'],
    ['html-in-ins', 202, 214, ''],
    ['html-in-ins', 216, 219, 'z'],
    ['html-in-ins', 220, 232, 'z'],
    ['html-line-in-ins', 27, 27, '\n'],
    ['html-line-in-ins', 204, 204, 'pq rs'],
    ['html-line-in-ins', 209, 209, '\n'],
    ['html-line-in-ins', 216, 216, '\n'],
    ['html-line-in-ins', 204, 207, ''],
    ['html-line-in-ins', 206, 209, ''],
    ['html-line-in-ins', 208, 211, 'z'],
    ['ctl-plusminus', 8, 8, '\n'],
  ];
  it.each(CASES)('%s: %i to %i, %j', (doc, from, to, insert) => {
    expectTheirsKept(doc, { from, to, insert });
  });
});
