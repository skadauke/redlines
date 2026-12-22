// @vitest-environment happy-dom
// Delete at the end of a line of a paragraph's text, above another line of it, in a quote or an item
// (#2079): the line break went and the next line's quote markers and indentation stayed in the text
// (`> - one two‸⏎>   more` gave `> - one two>   more`). The next line's container prefix goes with
// the break, as `one two‸⏎more` gives `one twomore`: Track Changes off writes that file, and Track
// Changes on reads alike in every order of decisions, LF and CRLF, with no heading made.
import { newestView, parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { headingsMadeByDecisions } from './decision-headings.ts';
import { runScript, scriptRows } from './script.ts';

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
