// @vitest-environment happy-dom
// Backspace at a file's first item, Track Changes on (#291): under front matter, with a blank line
// and right under its fence, and over another person's pending insertion. Each is held to every
// invariant of the suite.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { runScript, scriptRows } from './script.ts';

describe('#291: Backspace at a file’s first item, Track Changes on', () => {
  scriptRows([
    {
      name: 'under front matter',
      doc: '---⏎title: T⏎---⏎⏎- ‸one⏎- three',
      keys: ['Backspace'],
      tc: true,
      expect: { file: '---⏎title: T⏎---⏎⏎<del - >⏎⏎one⏎- three' },
    },
    // Right under the fence, with no blank line (#291's comment of 2026-11-29): the key took the
    // fence's line break with the marker, which the format leaves to the person (front matter takes
    // no change), and the key was held for the "without tracking?" question. The marker goes on
    // its own now, as at the file's first line.
    {
      name: 'right under front matter, with no blank line',
      doc: '---⏎title: T⏎---⏎- ‸one⏎- three',
      keys: ['Backspace'],
      tc: true,
      expect: { file: '---⏎title: T⏎---⏎<del - >⏎⏎one⏎- three' },
    },
    {
      name: 'right under front matter, with no blank line, Track Changes off',
      doc: '---⏎title: T⏎---⏎- ‸one⏎- three',
      keys: ['Backspace'],
      tc: false,
      expect: { file: '---⏎title: T⏎---⏎one⏎- three' },
    },
    {
      name: 'above another person’s inserted item',
      doc: '- ‸one<ins>⏎- two</ins>⏎- three',
      keys: ['Backspace'],
      tc: true,
      others: 'bo',
      expect: { file: '<del - >⏎⏎one<ins>⏎- two</ins>⏎- three' },
    },
    // The item numbered other than 1 below (or an empty one) needs a blank line between, which the
    // format has no place for beside the marker's removal alone: the item's line and the blank line
    // are one replacement, which the format writes as a replacement of the list (refused before,
    // "Taking this item out of its list can't be tracked.").
    {
      name: 'a numbered first item right under front matter',
      doc: '---⏎title: T⏎---⏎1. ‸one⏎2. two',
      keys: ['Backspace'],
      tc: true,
      expect: {
        caret: '---⏎title: T⏎---⏎<sub 1. one⏎2. two>⏎‸one⏎⏎2. two</sub>',
        newest: '---⏎title: T⏎---⏎one⏎⏎2. two',
        original: '---⏎title: T⏎---⏎1. one⏎2. two',
      },
    },
    {
      name: 'a bullet above an item numbered 2, right under front matter',
      doc: '---⏎title: T⏎---⏎- ‸one⏎2. two',
      keys: ['Backspace'],
      tc: true,
      expect: { newest: '---⏎title: T⏎---⏎one⏎⏎2. two' },
    },
    // Above a line of dashes, a rule under the item, which would underline the text as a heading
    // once the item leaves its list: the blank line keeps it a rule (it refused before).
    ...['- ‸one⏎---', '1. ‸one⏎---', '- ‸one⏎---⏎⏎after', '---⏎title: T⏎---⏎- ‸one⏎---'].map(
      (doc) => ({
        name: `above a line of dashes: ${doc}`,
        doc,
        keys: ['Backspace' as const],
        tc: true,
        expect: { newest: doc.replace(/(?:- |1\. )‸one⏎/, 'one⏎⏎') },
      }),
    ),
    {
      name: 'above a line of dashes, in a quote',
      doc: '> - ‸one⏎> ---',
      keys: ['Backspace'],
      tc: true,
      expect: { newest: '> one⏎>⏎> ---⏎' },
    },
  ]);
});

// A line of non-markup above the item (a comment line, which is not the file's first line or front
// matter): the key refused ("A line break at the end of this text can't be tracked.") where the
// base wrote a heading. The rule's blank line is written there as the numbered item's is, and the
// rule stays a rule in the newest view, with Track Changes on and off, LF and CRLF.
describe('#291: a rule under the first item, below a comment line', () => {
  const rows: string[] = [];
  for (const marker of ['- ', '1. ', '* ', '- [ ] ', '2. ', '1) ', '+ ']) {
    for (const rule of ['---', '---  ', '-----', '---⏎after', '---⏎---']) {
      rows.push(`<!-- c -->⏎${marker}‸one⏎${rule}`);
    }
  }
  for (const tc of [true, false]) {
    for (const eol of ['⏎', '\r\n']) {
      for (const doc of rows) {
        const text = doc.replaceAll('⏎', eol);
        it(`${tc ? 'on' : 'off'} ${JSON.stringify(text)}`, () => {
          const result = runScript({
            name: text,
            doc: text,
            keys: ['Backspace'],
            tc,
            expect: {},
          });
          expect(result.refusals).toEqual([]);
          // The rule stays a rule (an <hr>) and the item's text is no heading.
          const html = micromark(newestView(result.file).text);
          expect(html).not.toContain('<h2');
          expect(html.match(/<hr/g)?.length).toBe(
            text.includes('---⏎---'.replace('⏎', eol)) ? 2 : 1,
          );
        });
      }
    }
  }
});

// Another person's change in the lines the list's replacement would take in: the key keeps the item,
// as before (the review of #1754: their line break inserted between the item and the next, which the
// replacement held in its old text, was written so that the lines read otherwise; LF, CRLF and under
// front matter). Their change in the item's text keeps it too. (The documents with their line break
// read otherwise as they are, so the file is held to stay as it was, not to the invariants.)
describe('#291: beside another person’s change in the list’s lines, the item stays (#1754 review)', () => {
  const BULLET =
    "Taking out this bullet can't be tracked, because the lines under it would join its text.";
  const NUMBERED = "Taking this item out of its list can't be tracked.";
  const rows: [doc: string, refusal: string][] = [
    ['- ‸a⏎<ins>⏎</ins>2. b', BULLET],
    ['- ‸a\r\n<ins>\r\n</ins>2. b', BULLET],
    ['---⏎title: T⏎---⏎- ‸a⏎<ins>⏎</ins>2. b', BULLET],
    ['1. ‸a⏎<ins>⏎</ins>2. b', BULLET],
    ['1. ‸one⏎2. <ins>two</ins>', NUMBERED],
    ['1. ‸one<ins>x</ins>⏎2. two', NUMBERED],
    // Above a line of dashes: their change in the item's line keeps the item, by the ruling.
    ['- ‸one<ins>x</ins>⏎---', NUMBERED],
    ['- ‸one⏎<ins>⏎</ins>---', BULLET],
  ];
  for (const [doc, refusal] of rows) {
    it(JSON.stringify(doc), () => {
      const result = runScript({
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: true,
        expect: {},
        others: 'bo',
      });
      expect(result.refusals).toEqual([refusal]);
      expect(result.file).toBe(result.start);
    });
  }
});

// The author's own insertion of a line break in the lines the list's replacement would take in: the
// replacement folded it in and lost the break, so that the item below read as text of this one (the
// re-review of #1759). The key keeps the item, as before #1754 and as beside another person's (above).
describe('#291: beside the author’s own insertion in the list’s lines, the item stays', () => {
  const NUMBERED = "Taking this item out of its list can't be tracked.";
  for (const doc of [
    '- ‸a⏎<ins>⏎</ins>2. b',
    '1. ‸a⏎<ins>⏎</ins>2. b',
    '---⏎title: T⏎---⏎- ‸a⏎<ins>⏎</ins>2. b',
    '- ‸a⏎<ins>x⏎</ins>2. b',
    // Under front matter with a blank line after it (the re-review of #1759).
    '---⏎title: T⏎---⏎⏎- ‸a⏎<ins>⏎</ins>2. b',
    '---⏎title: T⏎---⏎⏎- ‸a⏎<ins>x⏎</ins>2. b',
  ]) {
    it(JSON.stringify(doc), () => {
      const result = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
      expect(result.refusals).toEqual([NUMBERED]);
      expect(result.file).toBe(result.start);
    });
  }
});
