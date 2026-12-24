import { describe, expect, it } from 'vitest';
import { blankAfter, blankBefore } from './blank-lines.ts';

describe('blank lines between blocks, in LF and CRLF', () => {
  for (const eol of ['\n', '\r\n']) {
    const name = eol === '\n' ? 'LF' : 'CRLF';
    const text = ['One.', '', 'Two.', ' \t', 'Three.'].join(eol);
    const two = text.indexOf('Two.');
    const three = text.indexOf('Three.');
    it(`finds the one before and after, ${name}`, () => {
      expect(blankBefore(text, two)).toEqual({ from: 4, to: two });
      expect(blankAfter(text, two)).toEqual({ from: two + 4, to: three });
      expect(blankBefore(text, three)?.to).toBe(three);
    });
    it(`finds none past the ends, ${name}`, () => {
      expect(blankBefore(text, 2)).toBeUndefined();
      expect(blankAfter(text, three)).toBeUndefined();
    });
  }
  it('takes no line with text for a blank one', () => {
    expect(blankAfter('a\nb\nc', 0)).toBeUndefined();
    expect(blankBefore('a\r\nb\r\nc', 6)).toBeUndefined();
  });
});
