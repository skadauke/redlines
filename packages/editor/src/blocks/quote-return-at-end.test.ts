// @vitest-environment happy-dom
// ⌘Return twice at the end of a quote (#1962): the second leaves the quote, as Return in the empty
// paragraph does (and as Return in an empty item leaves the list), taking the first one's empty
// paragraph back. Before, it left `>` and `> ` in the file under the quote's text.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript, type Step } from './script.ts';

const TYPED: Step = { type: 'x' };

describe('⌘Return twice at the end of a quote leaves it (#1962)', () => {
  it.each([
    ['> one⏎> two‸⏎⏎after', '> one⏎> two⏎⏎x⏎⏎after'],
    ['> one⏎> two‸', '> one⏎> two⏎⏎x'],
    ['Above.⏎⏎> two‸⏎⏎after', 'Above.⏎⏎> two⏎⏎x⏎⏎after'],
  ])('%s, Track Changes off: the file', (doc, wanted) => {
    const result = runScript({
      name: doc,
      doc,
      keys: ['Mod-Enter', 'Mod-Enter', TYPED],
      tc: false,
      expect: {},
    });
    expect(result.refusals).toEqual([]);
    expect(result.file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
    // One quote, and the paragraph under it.
    const html = micromark(result.file);
    expect(html.match(/<blockquote>/g)).toHaveLength(1);
    expect(html).toMatch(/<\/blockquote>\n<p>x<\/p>/);
  });

  for (const doc of [
    '> one⏎> two‸⏎⏎after',
    '> one⏎> two‸',
    'Above.⏎⏎> two‸⏎⏎after',
    '> > two‸⏎⏎after',
    '- item⏎⏎  > two‸⏎⏎after',
    // A quote whose last line is lazy, at the file's end: with Track Changes on, the ledger the
    // first ⌘Return adds took the open paragraph's line with it (#2047).
    '> two‸⏎after',
    '> two‸⏎after⏎',
    '> one⏎two‸',
  ]) {
    for (const tc of [false, true]) {
      it(`${doc}, Track Changes ${tc ? 'on' : 'off'}: as Return does there`, () => {
        const pressed = runScript({
          name: doc,
          doc,
          keys: ['Mod-Enter', 'Mod-Enter', TYPED],
          tc,
          expect: {},
        });
        const returned = runScript({
          name: doc,
          doc,
          keys: ['Mod-Enter', 'Enter', TYPED],
          tc,
          expect: {},
        });
        expect(pressed.refusals).toEqual([]);
        expect(newestView(pressed.file).text).toBe(newestView(returned.file).text);
        expect(newestView(pressed.file).text).not.toMatch(/^>[ \t]*$/m);
        const problems = Object.entries(invariantProblems(pressed)).filter(
          ([, found]) => found.length > 0,
        );
        expect(problems, 'every invariant').toEqual([]);
      });
    }
  }
});

describe('⌘Return at the end of a quote whose last line is lazy, at the file’s end (#2047)', () => {
  // The first ⌘Return opens the empty paragraph and writes nothing, Track Changes on as off; the
  // second leaves the quote; the letter typed is a paragraph under it.
  for (const tc of [false, true]) {
    it(`Track Changes ${tc ? 'on' : 'off'}`, () => {
      const doc = '> two‸⏎after';
      const once = runScript({ name: doc, doc, keys: ['Mod-Enter'], tc, expect: {} });
      expect(once.file).toBe(once.start);
      const typed = runScript({
        name: doc,
        doc,
        keys: ['Mod-Enter', 'Mod-Enter', TYPED],
        tc,
        expect: {},
      });
      expect(newestView(typed.file).text).toBe('> two\nafter\n\nx');
      if (!tc) expect(typed.file).toBe('> two\nafter\n\nx');
    });
  }
});
