import { describe, expect, it } from 'vitest';
import { parse } from './parse.ts';
import { unitsOf } from './widen-units.ts';

/** The top-level units' kinds, and the last line each takes. */
const top = (text: string) =>
  unitsOf(text, parse(text)).map(
    (unit) => `${unit.kind}:${text.slice(unit.lineFrom, unit.to).split('\n').at(-1)}`,
  );

describe('a line right after a quote, with no quote marker', () => {
  it('goes on the quote’s paragraph, as a lazy line', () => {
    expect(top('> Intro.\nmore\n')).toEqual(['quote:more']);
  });

  it('is a block of its own after a setext heading, an ATX heading or a rule that ends the quote (#2202)', () => {
    // A replacement's closer after a quote that ends in a setext heading: no paragraph is open, and
    // the closer goes with the quote (a line of closers goes with the block before it).
    expect(top('> Harbor log\n>   ---\n<!--/k3x9-->\nAfter.\n')).toEqual([
      'quote:<!--/k3x9-->',
      'block:After.',
    ]);
    expect(top('> Harbor log\n> ===\nAfter.\n').at(0)).toBe('quote:> ===');
    expect(top('> # Harbor log\nAfter.\n').at(0)).toBe('quote:> # Harbor log');
    expect(top('> Intro.\n>\n> ***\nAfter.\n').at(0)).toBe('quote:> ***');
    // In a quote in a quote.
    expect(top('> > Harbor log\n> >   ---\n<!--/k3x9-->\nAfter.\n')).toEqual([
      'quote:<!--/k3x9-->',
      'block:After.',
    ]);
  });

  it('is read by what the line before it is: a rule after a blank line, and `===`, which is text there', () => {
    // `---` after a blank line is a rule, which ends the quote's paragraph all the same.
    expect(top('> ---\nAfter.\n').at(0)).toBe('quote:> ---');
    // `===` after a blank line is text: the line after it goes on it.
    expect(top('> Intro.\n>\n> ===\nmore\n')).toEqual(['quote:more']);
  });
});
