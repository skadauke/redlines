// @vitest-environment happy-dom
// Delete at the end of a line of a paragraph's text, above another line of it, in a quote or an item
// (#2079): the line break went and the next line's quote markers and indentation stayed in the text
// (`> - one two‸⏎>   more` gave `> - one two>   more`). The next line's container prefix goes with
// the break, as `one two‸⏎more` gives `one twomore`: Track Changes off writes that file, and Track
// Changes on reads alike in every order of decisions, LF and CRLF, with no heading made.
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

// headingsMadeByDecisions, as in decision-headings.ts, which comes in with #2156: when it is in,
// this copy goes.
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
function headingsMadeByDecisions(before: string, off: string, file: string): string[] {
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

const ROWS: [string, string][] = [
  ['> - [ ] one two‸⏎>   more', '> - [ ] one twomore'],
  ['> - one two‸⏎>   more', '> - one twomore'],
  ['> 1. one two‸⏎>    more', '> 1. one twomore'],
  ['> * one two‸⏎>   more⏎>   again', '> * one twomore⏎>   again'],
  ['> > - one two‸⏎> >   more', '> > - one twomore'],
  ['> one two‸⏎> more', '> one twomore'],
  ['> > one two‸⏎> > more', '> > one twomore'],
  ['- one two‸⏎  more', '- one twomore'],
  ['- [ ] one two‸⏎      more', '- [ ] one twomore'],
  ['1. one two‸⏎   more⏎2. three', '1. one twomore⏎2. three'],
  ['> - one two‸⏎> more', '> - one twomore'],
  ['> - one two‸⏎>   more⏎> --', '> - one twomore⏎> --'],
  ['Above.⏎⏎> - one two‸⏎>   more⏎⏎After.', 'Above.⏎⏎> - one twomore⏎⏎After.'],
  // In a setext heading's text: the heading stays, with its text joined.
  ['> one two‸⏎> more⏎> ---', '> one twomore⏎> ---'],
  ['> - one two‸⏎>   more⏎>   ===', '> - one twomore⏎>   ==='],
  ['one two‸⏎ more⏎--', 'one twomore⏎--'],
];

const crlf = (doc: string) => doc.replaceAll('⏎', '\r⏎');
const text = (doc: string) => doc.replace('‸', '').replaceAll('⏎', '\n');

describe('#2079: Delete at the end of a line above another line of the text, in a quote or an item', () => {
  for (const eol of ['LF', 'CRLF'] as const) {
    const at = (doc: string) => (eol === 'CRLF' ? crlf(doc) : doc);
    scriptRows(
      ROWS.flatMap(([doc, off]) => [
        {
          name: `${doc}, ${eol}, Track Changes off`,
          doc: at(doc),
          keys: ['Delete' as const],
          tc: false,
          expect: {
            file: eol === 'CRLF' ? off.replaceAll('⏎', '␍⏎') : off,
            caret: off.replace('twomore', 'two‸more'),
          },
        },
        {
          name: `${doc}, ${eol}, Track Changes on`,
          doc: at(doc),
          keys: ['Delete' as const],
          tc: true,
          expect: {},
        },
      ]),
      60_000,
    );
    for (const [doc, off] of ROWS) {
      it(`${doc}, ${eol}, Track Changes on: reads as Track Changes off writes`, () => {
        const on = runScript({ name: doc, doc: at(doc), keys: ['Delete'], tc: true, expect: {} });
        expect(on.refusals).toEqual([]);
        expect(newestView(on.file).text.replace(/\r?\n$/, '')).toBe(text(at(off)));
        expect(headingsMadeByDecisions(on.start, text(at(off)), on.file)).toEqual([]);
      });
    }
  }

  // Bo's pending change beside the line break: Bo's marks stay his, or the key changes nothing.
  for (const doc of [
    '> - one two<ins> x</ins>‸⏎>   more',
    '> - one two‸⏎>   <ins>more</ins>',
    '> - one two‸⏎>   mo<del x>re',
    '> - one t<sub w>W</sub>o‸⏎>   more',
  ]) {
    for (const tc of [false, true]) {
      it(`${doc}, Track Changes ${tc ? 'on' : 'off'}: Bo's marks are his`, () => {
        const result = runScript({
          name: doc,
          doc,
          keys: ['Delete'],
          tc,
          expect: {},
          others: 'bo',
        });
        if (result.file === result.start) {
          expect(result.refusals).toHaveLength(1);
          return;
        }
        const bo = (file: string) =>
          parse(file)
            .marks.filter((m) => m.entry.by === 'bo')
            .map((m) => m.id)
            .sort();
        expect(bo(result.file)).toEqual(bo(result.start));
        // The line break and the next line's prefix are gone: its text follows on.
        expect(newestView(result.file).text).toMatch(/[A-Za-z]more/);
      });
    }
  }
});
