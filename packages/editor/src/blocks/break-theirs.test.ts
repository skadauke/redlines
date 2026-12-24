// @vitest-environment happy-dom
// A line break, or Return, in a paragraph that has a hard break, with Track Changes on: the tracked
// write is a replacement of the paragraph, whose old text would take another person's pending
// insertion in it. Asked first, never folded in silently (#2408).
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

const ASK =
  'This line break would take the pending changes in this paragraph into yours. Accept or reject them first, or make it with Track Changes off.';

describe('a line break beside a hard break and Bo’s insertion (#2408)', () => {
  scriptRows([
    {
      name: 'Shift-Return after the line with the break, Bo’s insertion after the caret',
      doc: 'Prev.⏎⏎One\\⏎two‸ <ins>bo</ins>.⏎⏎Next.',
      others: 'bo',
      keys: ['Shift-Enter'],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One\\⏎two‸ <ins>bo</ins>.⏎⏎Next.', refusal: ASK },
    },
    {
      name: 'Return in front of the backslash, Bo’s insertion in the next line',
      doc: 'Prev.⏎⏎One‸\\⏎t<ins>w</ins>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<ins>x‸</ins>\\⏎t<ins>w</ins>o.⏎⏎Next.', refusal: ASK },
    },
    {
      name: 'Shift-Return right before Bo’s insertion: written beside it, his mark live, not asked',
      doc: 'Prev.⏎⏎One\\⏎two‸<ins>bo</ins>.⏎⏎Next.',
      others: 'bo',
      keys: ['Shift-Enter'],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One\\⏎two<ins><split>\\⏎‸bo</ins>.⏎⏎Next.' },
    },
    {
      name: 'Shift-Return with no mark of another person: the break, as before',
      doc: 'Prev.⏎⏎One\\⏎two‸ more.⏎⏎Next.',
      keys: ['Shift-Enter'],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One\\⏎two<split>\\⏎‸ more.⏎⏎Next.' },
    },
  ]);
});
