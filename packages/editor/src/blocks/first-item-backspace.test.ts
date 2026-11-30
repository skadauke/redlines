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
    {
      name: 'above another person’s item numbered 2',
      doc: '1. ‸one⏎2. <ins>two</ins>',
      keys: ['Backspace'],
      tc: true,
      others: 'bo',
      expect: { newest: 'one⏎⏎2. two', original: '1. one⏎2. ' },
    },
    {
      // Their change in the item's own line can't be written again in the replacement: decided
      // first, in the words of the key without Track Changes.
      name: 'with another person’s insertion in the item',
      doc: '1. ‸one<ins>x</ins>⏎2. two',
      keys: ['Backspace'],
      tc: true,
      others: 'bo',
      expect: {
        caret: '1. ‸one<ins>x</ins>⏎2. two',
        refusal:
          'This line holds a tracked change by bo, which the join would have to write again. Decide that change first, or edit it in the Plain view.',
      },
    },
  ]);
});
