// @vitest-environment happy-dom
// Walk seed 539 of the deep run at `REDLINES_FUZZ=600` (#1321): ⇧← at the start of a heading's text,
// then Return. ← there goes to the end of the text above in one press, over the heading's syntax;
// ⇧← was CodeMirror's, which selected the space of `## `. Return replaced it, leaving `##alpha`, a
// lazy line of the quote above, which it then split inside the quote; with markers right after the
// `##`, the file read `##` as text where the view read a heading. ⇧← and ⇧→ now select across a
// break as ← and → cross it (design §5.14, "The caret crosses a break in one press").
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

describe('walk seed 539: ⇧← and ⇧→ across a break, over the syntax in front of the text', () => {
  scriptRows([
    {
      name: '⇧← at the start of a heading under a quote selects the break and the `## `',
      doc: '> quote⏎## ‸alpha café',
      keys: ['Shift-ArrowLeft'],
      tc: true,
      expect: { caret: '> quote[⏎## ]alpha café' },
    },
    {
      // Return over the break alone changes nothing: the caret is at the start of the text below.
      name: 'then Return leaves the heading a heading',
      doc: '> quote⏎## ‸alpha café',
      keys: ['Shift-ArrowLeft', 'Enter'],
      tc: true,
      expect: { file: '> quote⏎## alpha café', caret: '> quote⏎## ‸alpha café' },
    },
    {
      name: 'the same, Track Changes off, with a blank line between',
      doc: 'para⏎⏎## ‸alpha café',
      keys: ['Shift-ArrowLeft', 'Enter'],
      tc: false,
      expect: { file: 'para⏎⏎## alpha café', caret: 'para⏎⏎## ‸alpha café' },
    },
    {
      name: "with another person's insertion in the heading",
      doc: '> quote⏎## ‸alpha <ins>café</ins>',
      keys: ['Shift-ArrowLeft', 'Enter'],
      tc: true,
      others: 'bo',
      expect: { file: '> quote⏎## alpha <ins>café</ins>' },
    },
    {
      name: '⇧→ at the end of a paragraph selects the break and the bullet below, and a letter joins',
      doc: 'para‸⏎⏎- item⏎- two',
      keys: ['Shift-ArrowRight', { type: 'x' }],
      tc: false,
      expect: { file: 'paraxitem⏎- two' },
    },
    {
      name: '⇧← at the start of an item, then a letter, tracked',
      doc: '- one⏎- ‸two',
      keys: ['Shift-ArrowLeft', { type: 'x' }],
      tc: true,
      expect: {},
    },
    {
      name: '⇧→ grows a selection across the break, then into the text',
      doc: 'al[ph]a⏎⏎## beta',
      keys: ['Shift-ArrowRight', 'Shift-ArrowRight', 'Shift-ArrowRight'],
      tc: false,
      expect: { caret: 'al[pha⏎⏎## b]eta' },
    },
    {
      name: '⇧→ at the end of the last block keeps the caret',
      doc: 'last‸',
      keys: ['Shift-ArrowRight'],
      tc: false,
      expect: { caret: 'last‸' },
    },
    {
      // The walk's own keys, on the seed's quote and heading with the markers right after `##`.
      name: 'the walk: then two rejections and Return',
      doc: '> [!NOTE]⏎> alpha <ins><sub gamma>beta</sub> a-b</ins>⏎## ‸alpha <ins>café</ins> <ins>beta <sub éclair>42</sub></ins> gamma',
      keys: ['Shift-ArrowLeft', 'Enter', { decide: 'reject' }, { decide: 'reject' }, 'Enter'],
      tc: true,
      others: 'bo',
      expect: {},
    },
  ]);
});
