// @vitest-environment happy-dom
// Backspace at the start of a quote's text above `--`, `===`, `=`, a rule or an empty item (#1979):
// out of the quote, such a line would underline the text as a heading. The matrix of #1951's, for a
// quote at the top level, in a quote and in a list item: with Track Changes on and off, with and
// without another person's split or insertion, and with the author's own split, under nothing and
// under a paragraph (a heading, an item and a table are in quote-dashes-above.test.ts, the dashes
// between two quotes in quote-dashes-between.test.ts). Each row either keeps the file as it was (in words, or asking to make the edit
// untracked) or takes the quote mark away so that every invariant of the suite holds and micromark
// reads the same text, lists, rules and headings as before, out of the quote.
import { describe, expect, it } from 'vitest';
import { backspaceAboveDashes } from './quote-dashes-cases.ts';
import { runScript } from './script.ts';

backspaceAboveDashes(['', 'Above.⏎⏎'], 'under nothing or a paragraph');

describe('Backspace at the start of a quote above dashes: the file (#1979)', () => {
  // Byte for byte, Track Changes off: the lazy line escaped, the rule parted by a blank line.
  it.each([
    ['> ‸two⏎--', 'two⏎\\--'],
    ['> ‸two⏎---', 'two⏎⏎---'],
    ['> ‸two⏎===', 'two⏎\\==='],
    // Lazy text between the quote's line and its dashes (the review of #2085).
    ['> ‸two⏎more⏎--', 'two⏎more⏎\\--'],
    ['> ‸two⏎more⏎---', 'two⏎more⏎⏎---'],
    ['# Above.⏎⏎> ‸two⏎more⏎--', '# Above.⏎⏎two⏎more⏎\\--'],
    ['Above.⏎⏎> ‸two⏎--', 'Above.⏎⏎two⏎\\--'],
    ['> ‸two⏎--⏎> three', 'two⏎\\--⏎three'],
    // One dash is an empty item: a blank line keeps it one, as for a rule (the review of #2033).
    ['> ‸two⏎-', 'two⏎⏎-'],
    ['> > ‸two⏎> ---', '> two⏎>⏎> ---'],
    ['- > ‸two⏎  --', '- two⏎  \\--'],
    ['- > ‸two⏎  ---', '- two⏎⏎  ---'],
    // Dashes between two quotes (#2060): the quote after them stays one.
    ['> ‸one⏎-⏎> two', 'one⏎⏎-⏎> two'],
    ['> ‸one⏎-⏎> two⏎', 'one⏎⏎-⏎> two'],
    ['> ‸one⏎---⏎> two', 'one⏎⏎---⏎> two'],
    ['> ‸one⏎=⏎> two', 'one⏎\\=⏎two'],
    ['> > ‸one⏎> -⏎> > two', '> one⏎>⏎> -⏎> > two'],
  ])('%s', (doc, wanted) => {
    const result = runScript({ name: doc, doc, keys: ['Backspace'], tc: false, expect: {} });
    expect(result.refusals).toEqual([]);
    expect(result.file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
  });
});
