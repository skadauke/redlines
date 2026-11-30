// The underline of an insertion that holds line breaks runs under its text, never under a line's
// indentation, quote markers or bullet (#1567: a paste of sub-items drew segments of it in the
// empty space in front of the bullets).
import { describe, expect, it } from 'vitest';
import { withoutLinePrefixes } from './decorations.ts';

const pieces = (text: string, from: number, to: number) =>
  withoutLinePrefixes(text, from, to).map(({ from: a, to: b }) => text.slice(a, b));

describe('the pieces an insertion underlines', () => {
  it('one line: all of it', () => {
    expect(pieces('- one two', 2, 9)).toEqual(['one two']);
  });

  it('nested items: each line without its indentation and bullet', () => {
    const text = '- a\n  - Ship\n    - Collect\n  - Write';
    expect(pieces(text, 3, text.length)).toEqual(['\n', 'Ship\n', 'Collect\n', 'Write']);
  });

  it('a quote, a number, and a line of text under an item', () => {
    const text = 'x\n> 1. one\n   more';
    expect(pieces(text, 1, text.length)).toEqual(['\n', 'one\n', 'more']);
  });

  it('a range that ends inside a prefix stops there', () => {
    const text = 'a\n  - b';
    expect(pieces(text, 0, 4)).toEqual(['a\n']);
  });
});
