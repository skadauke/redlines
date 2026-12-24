// Whether a deletion's write leaves a decision that empties a list item (#1509): read on the
// edit's lines, CRLF ones too.
import { describe, expect, it } from 'vitest';
import { emptiesItemInDecisions } from './emptied-item.ts';

describe('the lines a deletion is read on', () => {
  it('reads a change that ends between a CRLF’s two characters, and never throws (#2476)', () => {
    const text = '> - a<!--del q7c2 x-->\r\n>   b\r\n';
    const at = text.indexOf('a<!--');
    const end = text.indexOf('\n');
    expect(() =>
      emptiesItemInDecisions(
        text,
        [{ from: at, to: at + 1, insert: '' }],
        [{ from: at, to: end, insert: '<!--sub p2bd a<!-\\-del q7c2 x-\\->-->z<!--/p2bd-->\r' }],
      ),
    ).not.toThrow();
  });
});
