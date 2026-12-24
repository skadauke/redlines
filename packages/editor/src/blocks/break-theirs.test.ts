// @vitest-environment happy-dom
// A line break, or Return, in a paragraph that has a hard break, with Track Changes on: the tracked
// write is a replacement of the paragraph, whose old text would take another person's pending
// insertion in it. Asked first, never folded in silently (#2408).
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

const COMMENT =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada}⏎  bo: {name: Bo Chen}⏎comments:⏎  m5b4:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Is this right?⏎-->⏎';
const HIGHLIGHT =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada}⏎  bo: {name: Bo Chen}⏎marks:⏎  m6b4: {by: bo, at: 2026-11-01T10:00Z}⏎-->⏎';
const ASK =
  "This line break would take another person's pending changes in this paragraph into yours. Accept or reject them first, or make the break with Track Changes off.";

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
      name: 'Shift-Return right before Bo’s insertion: written beside it, his mark live, not asked',
      doc: 'Prev.⏎⏎One\\⏎two‸<ins>bo</ins>.⏎⏎Next.',
      others: 'bo',
      keys: ['Shift-Enter'],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One\\⏎two<ins><split>\\⏎‸bo</ins>.⏎⏎Next.' },
    },
    {
      name: 'Return before the backslash, Bo’s insertion inside the next line: written up to his mark',
      doc: 'Prev.⏎⏎One‸\\⏎t<ins>w</ins>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎x‸t</sub><ins>w</ins>o.⏎⏎Next.' },
    },
    {
      name: 'Return alone there',
      doc: 'Prev.⏎⏎One‸\\⏎t<ins>w</ins>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter'],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎‸t</sub><ins>w</ins>o.⏎⏎Next.' },
    },
    {
      name: 'Return after the backslash, Bo’s insertion inside the next line',
      doc: 'Prev.⏎⏎One\\‸⏎t<ins>w</ins>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎x‸t</sub><ins>w</ins>o.⏎⏎Next.' },
    },
    {
      name: 'Return at the next line’s start, Bo’s insertion inside it',
      doc: 'Prev.⏎⏎One\\⏎‸t<ins>w</ins>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎x‸t</sub><ins>w</ins>o.⏎⏎Next.' },
    },
    {
      name: 'Bo’s deletion inside the next line',
      doc: 'Prev.⏎⏎One‸\\⏎tw<del X>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎x‸t</sub>w<del X>o.⏎⏎Next.' },
    },
    {
      name: 'Bo’s comment inside the next line',
      doc: `Prev.⏎⏎One‸\\⏎t<!--cmt m5b4-->w<!--/m5b4-->o.⏎⏎Next.${COMMENT}`,
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: {
        caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎x‸t</sub><!--cmt m5b4-->w<!--/m5b4-->o.⏎⏎Next.',
      },
    },
    {
      // His comment over the break holds Ada's replacement as it holds any text: written narrow,
      // not asked (#2432's third round).
      name: 'Bo’s comment over the break',
      doc: `Prev.⏎⏎O<!--cmt m5b4-->ne‸\\⏎tw<!--/m5b4-->o.⏎⏎Next.${COMMENT}`,
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: {
        caret: 'Prev.⏎⏎O<!--cmt m5b4-->ne<sub \\⏎t><split>⏎⏎x‸t</sub>w<!--/m5b4-->o.⏎⏎Next.',
      },
    },
    {
      name: 'Bo’s highlight inside the next line',
      doc: `Prev.⏎⏎One‸\\⏎t<!--hl m6b4-->w<!--/m6b4-->o.⏎⏎Next.${HIGHLIGHT}`,
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: {
        caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎x‸t</sub><!--hl m6b4-->w<!--/m6b4-->o.⏎⏎Next.',
      },
    },
    {
      name: 'a two-space break, Bo’s insertion inside the next line',
      doc: 'Prev.⏎⏎One‸  ⏎t<ins>w</ins>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<sub   ⏎t><split>⏎⏎x‸t</sub><ins>w</ins>o.⏎⏎Next.' },
    },
    {
      name: 'in an item',
      doc: '- One‸\\⏎  t<ins>w</ins>o.⏎- Next',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: '- One<del \\⏎  ><ins><split>⏎- x‸</ins>t<ins>w</ins>o.⏎- Next' },
    },
    {
      name: 'in a quote',
      doc: '> One‸\\⏎> t<ins>w</ins>o.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: '> One<del \\⏎> ><ins><split>⏎>⏎> x‸</ins>t<ins>w</ins>o.⏎⏎Next.' },
    },
    {
      name: 'CRLF',
      doc: 'Prev.\r⏎\r⏎One‸\\\r⏎t<ins>w</ins>o.\r⏎\r⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<sub \\⏎t><split>⏎⏎x‸t</sub><ins>w</ins>o.⏎⏎Next.' },
    },
    {
      name: 'Shift-Return before Bo’s comment after the caret: asked, in a comment’s words',
      doc: `Prev.⏎⏎One\\⏎two‸ <!--cmt m5b4-->bo<!--/m5b4-->.⏎⏎Next.${COMMENT}`,
      keys: ['Shift-Enter'],
      tc: true,
      expect: {
        caret: 'Prev.⏎⏎One\\⏎two‸ <!--cmt m5b4-->bo<!--/m5b4-->.⏎⏎Next.',
        refusal:
          "This line break would take Bo Chen's comment into your change. Made without Track Changes, the comment stays as it is.",
      },
    },
    {
      // Bo's insertion spans the break: the letter after it is his, so the write up to it would put
      // Ada's replacement inside his insertion (#2432's second review): asked, as before.
      name: 'Return before the backslash, Bo’s insertion over the break: asked',
      doc: 'Prev.⏎⏎O<ins>ne‸\\⏎t</ins>wo.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter'],
      tc: true,
      expect: { caret: 'Prev.⏎⏎O<ins>ne‸\\⏎t</ins>wo.⏎⏎Next.', refusal: ASK },
    },
    {
      name: 'Return before the backslash, Bo’s replacement over the break: asked',
      doc: 'Prev.⏎⏎O<sub ne\\⏎t>NE‸\\⏎T</sub>wo.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter'],
      tc: true,
      expect: { caret: 'Prev.⏎⏎O<sub ne\\⏎t>NE‸\\⏎T</sub>wo.⏎⏎Next.', refusal: ASK },
    },
    {
      // A delimiter first on the next line: the letter after it would be read with it (#2432's
      // second review): asked, as before.
      name: 'Return before the backslash, the next line starting with `*`: asked',
      doc: 'Prev.⏎⏎One‸\\⏎*t<ins>w</ins>o*.⏎⏎Next.',
      others: 'bo',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { caret: 'Prev.⏎⏎One<ins>x‸</ins>\\⏎*t<ins>w</ins>o*.⏎⏎Next.', refusal: ASK },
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
