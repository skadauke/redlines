// @vitest-environment happy-dom
// Backspace at a file's first item, Track Changes on (#291): under front matter, with a blank line
// and right under its fence, and over another person's pending insertion. Each is held to every
// invariant of the suite.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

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
  ]);
});
