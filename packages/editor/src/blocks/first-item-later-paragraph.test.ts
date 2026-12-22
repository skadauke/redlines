// @vitest-environment happy-dom
// Backspace at the start of a file's first item whose later paragraph, its last block, has a lazy
// `--` or `===` in it or a rule right under it (#2062): the item's later blocks move out of the list
// with it, and out of it either line would underline that paragraph as a heading the person didn't
// make. The #1838 rule holds at the item's last paragraph too: a backslash keeps a lazy line text,
// and a blank line keeps a rule a rule. Track Changes off writes that file; Track Changes on reads
// alike in every order of decisions (the suite's invariants), LF and CRLF, and no order of up to
// three decisions makes a heading that neither the file before the key nor Track Changes off has
// (the second look at #2146: the marker's deletion accepted and the backslash rejected).
import {
  acceptMarks,
  applyChanges,
  EditError,
  newestView,
  originalView,
  parse,
  rejectMarks,
} from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { runScript, scriptRows } from './script.ts';

const MATTER = '---⏎title: T⏎---⏎';

/** The headings micromark reads in a file's text, front matter left out. */
const headings = (markdown: string): string[] =>
  [
    ...micromark(markdown.replace(/^---\r?\ntitle: T\r?\n---\r?\n/, '')).matchAll(
      /<h\d>([^]*?)<\/h\d>/g,
    ),
  ].map((m) => m[1]!.replace(/\s+/g, ' '));

/**
 * The headings that some order of up to three decisions (a group decided as one, as people decide
 * it) makes in the newest or the original view, and that neither `before` (the file before the key,
 * either view) nor `off` (the file Track Changes off writes) has.
 */
export function headingsMadeByDecisions(before: string, off: string, file: string): string[] {
  const known = new Set([
    ...headings(newestView(before).text),
    ...headings(originalView(before).text),
    ...headings(off),
  ]);
  const found = new Set<string>();
  const look = (text: string) => {
    for (const view of [newestView(text).text, originalView(text).text]) {
      for (const h of headings(view)) if (!known.has(h)) found.add(h);
    }
  };
  const units = (text: string): string[][] => {
    const byGroup = new Map<string, string[]>();
    for (const mark of parse(text).marks) {
      const key = mark.entry.group ?? `#${mark.id}`;
      byGroup.set(key, [...(byGroup.get(key) ?? []), mark.id]);
    }
    return [...byGroup.values()];
  };
  const walk = (text: string, depth: number) => {
    look(text);
    if (depth === 0) return;
    for (const ids of units(text)) {
      for (const decide of [acceptMarks, rejectMarks]) {
        let next: string;
        try {
          next = applyChanges(text, decide(text, ids));
        } catch (error) {
          if (error instanceof EditError) continue;
          throw error;
        }
        walk(next, depth - 1);
      }
    }
  };
  walk(file, 3);
  return [...found];
}

// [document, the file Track Changes off writes, which the newest view reads with it on].
const ROWS: [string, string][] = [
  ['- ‸one⏎⏎  more⏎---', 'one⏎⏎  more⏎⏎---'],
  ['- ‸one⏎⏎  more⏎--', 'one⏎⏎  more⏎\\--'],
  ['- ‸one⏎⏎  more⏎===', 'one⏎⏎  more⏎\\==='],
  ['- ‸one⏎⏎  more⏎---⏎⏎after', 'one⏎⏎  more⏎⏎---⏎⏎after'],
  ['- ‸one⏎⏎  more⏎lazy⏎--⏎⏎after', 'one⏎⏎  more⏎lazy⏎\\--⏎⏎after'],
  ['- ‸one⏎⏎  more⏎--⏎x⏎===', 'one⏎⏎  more⏎\\--⏎x⏎\\==='],
  ['- ‸one⏎⏎  more⏎⏎  again⏎--', 'one⏎⏎  more⏎⏎  again⏎\\--'],
  ['- ‸one⏎⏎  - a⏎⏎  more⏎---', 'one⏎⏎  - a⏎⏎  more⏎⏎---'],
  ['1. ‸one⏎⏎   more⏎---⏎2. two', 'one⏎⏎   more⏎⏎---⏎2. two'],
  ['> - ‸one⏎>⏎>   more⏎> ---', '> one⏎>⏎>   more⏎>⏎> ---'],
  ['> - ‸one⏎>⏎>   more⏎> --', '> one⏎>⏎>   more⏎> \\--'],
  ['Above.⏎⏎- ‸one⏎⏎  more⏎---', 'Above.⏎⏎one⏎⏎  more⏎⏎---'],
  ['Above.⏎⏎- ‸one⏎⏎  more⏎--', 'Above.⏎⏎one⏎⏎  more⏎\\--'],
  [`${MATTER}- ‸one⏎⏎  more⏎---`, `${MATTER}one⏎⏎  more⏎⏎---`],
  [`${MATTER}- ‸one⏎⏎  more⏎--`, `${MATTER}one⏎⏎  more⏎\\--`],
];

// With Track Changes on the format has no form yet for these, and the key keeps the item, as the
// file was (it wrote a heading before): a backslash at the first paragraph and the last, a
// backslash and a blank line, and lines that move by the item's offset.
const KEPT_ON: [string, string][] = [
  ['- ‸one⏎--⏎⏎  more⏎--', 'one⏎\\--⏎⏎  more⏎\\--'],
  ['- ‸one⏎⏎  more⏎lazy⏎--⏎---', 'one⏎⏎  more⏎lazy⏎\\--⏎⏎---'],
  ['-   ‸one⏎⏎    more⏎---', 'one⏎⏎more⏎⏎---'],
  ['-   ‸one⏎⏎    more⏎--', 'one⏎⏎more⏎\\--'],
];

const crlf = (doc: string) => doc.replaceAll('⏎', '\r⏎');
const text = (doc: string) => doc.replace('‸', '').replaceAll('⏎', '\n');
const tags = (html: string) => html.match(/<(h\d|hr)/g) ?? [];
// Front matter is no Markdown to micromark: its fences read as a rule and a heading.
const body = (file: string) => file.replace(/^---\r?\ntitle: T\r?\n---\r?\n/, '');

describe('#2062: Backspace at a file’s first item, a lazy underline or a rule at its last paragraph', () => {
  for (const eol of ['LF', 'CRLF'] as const) {
    const at = (doc: string) => (eol === 'CRLF' ? crlf(doc) : doc);
    scriptRows(
      ROWS.flatMap(([doc, off]) => [
        {
          name: `${doc}, ${eol}, Track Changes off`,
          doc: at(doc),
          keys: ['Backspace' as const],
          tc: false,
          expect: { file: eol === 'CRLF' ? off.replaceAll('⏎', '␍⏎') : off },
        },
        {
          name: `${doc}, ${eol}, Track Changes on`,
          doc: at(doc),
          keys: ['Backspace' as const],
          tc: true,
          expect: {},
        },
      ]),
      60_000,
    );
    for (const [doc, off] of ROWS) {
      it(`${doc}, ${eol}, Track Changes on: reads as Track Changes off writes, no heading made`, () => {
        const on = runScript({
          name: doc,
          doc: at(doc),
          keys: ['Backspace'],
          tc: true,
          expect: {},
        });
        expect(on.refusals).toEqual([]);
        const newest = newestView(on.file).text.replace(/\r?\n$/, '');
        expect(newest).toBe(text(at(off)));
        expect(on.caret).toContain('‸one');
        expect(tags(micromark(body(newest)))).toEqual(tags(micromark(body(text(doc)))));
        expect(headingsMadeByDecisions(on.start, text(at(off)), on.file)).toEqual([]);
      });
    }
  }

  for (const [doc, off] of KEPT_ON) {
    scriptRows([
      {
        name: `${doc}, Track Changes off`,
        doc,
        keys: ['Backspace'],
        tc: false,
        expect: { file: off },
      },
    ]);
    it(`${doc}, Track Changes on: kept, the file as it was, no heading`, () => {
      const on = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
      expect(on.refusals).toHaveLength(1);
      expect(on.file).toBe(on.start);
    });
  }
});

// Another person's pending change in the item's lines (the review of #2146): the replacement of the
// later paragraph's text never takes their markers in as the author's text. It starts after them
// where text is left on that line; otherwise the key keeps the item, in the words it gives elsewhere
// for this Backspace (never a paste's words). Track Changes off writes the backslash beside them.
describe('#2062: Bo’s pending change in the item’s lines', () => {
  const KEPT = "Taking this item out of its list can't be tracked.";
  const WRITTEN: [string, string][] = [
    ['- ‸one⏎⏎  more<ins> y</ins> and⏎--', 'one⏎⏎  more y and⏎\\--'],
    ['- ‸one⏎⏎  mo<del x>re and⏎x⏎--', 'one⏎⏎  more and⏎x⏎\\--'],
    ['- ‸one⏎⏎  mo<del x>re⏎--', 'one⏎⏎  more⏎\\--'],
  ];
  const HELD = [
    '- ‸one⏎⏎  more<ins> y</ins>⏎--',
    '- ‸one⏎⏎  more<split>⏎--',
    '- ‸one⏎⏎  more<split>⏎---',
    'Above.⏎⏎- ‸one<ins> z</ins>⏎⏎  more⏎--',
    '> - ‸one⏎>⏎>   more<ins> y</ins>⏎> --',
  ];
  for (const [doc, newest] of WRITTEN) {
    scriptRows([
      {
        name: `${doc}, Track Changes on`,
        doc,
        keys: ['Backspace'],
        tc: true,
        others: 'bo',
        expect: {},
      },
    ]);
    it(`${doc}, Track Changes on: written after Bo's marks, which stay his`, () => {
      const on = runScript({
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: true,
        others: 'bo',
        expect: {},
      });
      expect(on.refusals).toEqual([]);
      expect(newestView(on.file).text.replace(/\n$/, '')).toBe(text(newest));
      expect(on.file).toMatch(/<!--(?:del zbb9 x|\/zbb9)-->/);
      expect(headingsMadeByDecisions(on.start, text(newest), on.file)).toEqual([]);
    });
  }
  for (const doc of HELD) {
    it(`${doc}, Track Changes on: kept, in the key's words`, () => {
      const on = runScript({
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: true,
        others: 'bo',
        expect: {},
      });
      expect(on.refusals).toEqual([KEPT]);
      expect(on.file).toBe(on.start);
    });
    it(`${doc}, Track Changes off: no heading made`, () => {
      const off = runScript({
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: false,
        others: 'bo',
        expect: {},
      });
      expect(off.refusals).toEqual([]);
      const before = micromark(newestView(off.start).text);
      expect(tags(micromark(newestView(off.file).text))).toEqual(tags(before));
    });
  }
});
