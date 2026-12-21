// @vitest-environment happy-dom
// Backspace at the start of a file's first item whose later paragraph, its last block, has a lazy
// `--` or `===` in it or a rule right under it (#2062): the item's later blocks move out of the list
// with it, and out of it either line would underline that paragraph as a heading the person didn't
// make. The #1838 rule holds at the item's last paragraph too: a backslash keeps a lazy line text,
// and a blank line keeps a rule a rule. Track Changes off writes that file; Track Changes on reads
// alike in every order of decisions (the suite's invariants), LF and CRLF.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { runScript, scriptRows } from './script.ts';

const MATTER = '---⏎title: T⏎---⏎';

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
