import { describe, expect, it } from 'vitest';
import { crossesIntoBlockAbove, itemMarkerLine, marksAround } from './fine-crossing.ts';
import type { TextChange } from './types.ts';

// Backspace at `- ‸Harbor log` under `Intro.`: the key takes `- ` out, and the fine write's
// replacement starts at the end of `Intro.` (#2202).
const TEXT = 'Intro.\n\n- Harbor log\n  ---\n\nAfter.\n';
const KEY: TextChange = { from: 8, to: 10, insert: '' };
const CROSSING: TextChange = {
  from: 6,
  to: 16,
  insert: '<!--sub k3x9 \\n\\n- Harbor-->\n\nHarbor<!--/k3x9-->',
};

describe('crossesIntoBlockAbove (#2202)', () => {
  it('is a fine write whose replacement reaches back over the item’s line break', () => {
    expect(crossesIntoBlockAbove(TEXT, [KEY], [CROSSING])).toBe(true);
  });

  it('is not one for an item under an item, nor for an item whose text reads as no heading', () => {
    // The item goes into the paragraph of the item above: a replacement would take the list in.
    const text = '- One\n\n- Harbor log\n  ---\n';
    const write = {
      from: 5,
      to: 15,
      insert: '<!--sub k3x9 \\n\\n- Harbor-->\n\n  Harbor<!--/k3x9-->',
    };
    expect(crossesIntoBlockAbove(text, [{ from: 7, to: 8, insert: ' ' }], [write])).toBe(false);
    // A plain item: its fine write is a format change, or, with an item after it, stays.
    const plain = 'Intro.\n\n- Harbor log\n- Next\n';
    expect(crossesIntoBlockAbove(plain, [KEY], [CROSSING])).toBe(false);
  });

  it('is one for an item whose text is an ATX heading', () => {
    const atx = 'Intro.\n\n- # Harbor log\n';
    expect(crossesIntoBlockAbove(atx, [KEY], [CROSSING])).toBe(true);
  });

  it('is not one for a long list', () => {
    const long = `Intro.\n\n- Harbor log\n  ---\n${'- An item of the list\n'.repeat(120)}`;
    expect(crossesIntoBlockAbove(long, [KEY], [CROSSING])).toBe(false);
  });

  it('is one for a numbered item, a task item and an item in a quote, where the text is a heading', () => {
    const numbered = 'Intro.\n\n1. Harbor log\n   ---\n';
    expect(
      crossesIntoBlockAbove(
        numbered,
        [{ from: 8, to: 11, insert: '' }],
        [{ from: 6, to: 17, insert: '<!--sub k3x9 \\n\\n1. Harbor-->\n\nHarbor<!--/k3x9-->' }],
      ),
    ).toBe(true);
    // A task item: the box goes with the marker. Its underline under the box's column is code's
    // indent once the box is out, and no heading: its fine write stays.
    const taskWrite = { from: 6, to: 20, insert: '<!--sub k3x9 x-->\n\nHarbor<!--/k3x9-->' };
    const task = 'Intro.\n\n- [ ] Harbor log\n  ---\n';
    expect(crossesIntoBlockAbove(task, [{ from: 8, to: 14, insert: '' }], [taskWrite])).toBe(true);
    const deep = 'Intro.\n\n- [ ] Harbor log\n      ---\n';
    expect(crossesIntoBlockAbove(deep, [{ from: 8, to: 14, insert: '' }], [taskWrite])).toBe(false);
    // In a quote, past a blank line of the quote; the underline is read past the quote's marker.
    const quoteWrite = { from: 8, to: 21, insert: '<!--sub k3x9 x-->\n>\n> Harbor<!--/k3x9-->' };
    const quoted = '> Intro.\n>\n> - Harbor log\n>   ---\n';
    expect(crossesIntoBlockAbove(quoted, [{ from: 13, to: 15, insert: '' }], [quoteWrite])).toBe(
      true,
    );
    const nested = '> > Intro.\n> >\n> > - Harbor log\n> >   ---\n';
    const at = nested.indexOf('- Harbor');
    expect(
      crossesIntoBlockAbove(
        nested,
        [{ from: at, to: at + 2, insert: '' }],
        [{ from: at - 5, to: at + 8, insert: quoteWrite.insert }],
      ),
    ).toBe(true);
    // An underline with no quote marker is a lazy line, no heading's; and an item right under the
    // quote's paragraph goes on that paragraph.
    const lazy = '> Intro.\n>\n> - Harbor log\n  ---\n';
    expect(crossesIntoBlockAbove(lazy, [{ from: 13, to: 15, insert: '' }], [quoteWrite])).toBe(
      false,
    );
    const tight = '> Intro.\n> - Harbor log\n>   ---\n';
    expect(
      crossesIntoBlockAbove(
        tight,
        [{ from: 11, to: 13, insert: '' }],
        [{ from: 8, to: 19, insert: '<!--sub k3x9 x-->\n> Harbor<!--/k3x9-->' }],
      ),
    ).toBe(false);
  });

  it('is not a write that starts on the item’s own line', () => {
    const own = { from: 8, to: 16, insert: '<!--sub k3x9 - Harbor-->Harbor<!--/k3x9-->' };
    expect(crossesIntoBlockAbove(TEXT, [KEY], [own])).toBe(false);
  });

  it('is not a format change, an insertion or the ledger', () => {
    const fmt = { from: 8, to: 10, insert: '<!--fmt k3x9 was=ul-->\n\n' };
    expect(crossesIntoBlockAbove(TEXT, [KEY], [fmt])).toBe(false);
    const ins = { from: 6, to: 16, insert: '<!--ins k3x9-->x<!--/k3x9-->\n\nHarbor' };
    expect(crossesIntoBlockAbove(TEXT, [KEY], [ins])).toBe(false);
    const ledger = { from: 36, to: 36, insert: '\n<!-- redlines\nmarks:\n  k3x9: {by: ada}\n-->' };
    expect(crossesIntoBlockAbove(TEXT, [KEY], [ledger])).toBe(false);
  });

  it('is not a key that takes text, not a marker, or that types', () => {
    const word = { from: 10, to: 17, insert: '' };
    expect(crossesIntoBlockAbove(TEXT, [word], [CROSSING])).toBe(false);
    const typed = { from: 8, to: 10, insert: 'x' };
    expect(crossesIntoBlockAbove(TEXT, [typed], [CROSSING])).toBe(false);
    const point = { from: 10, to: 10, insert: '' };
    expect(crossesIntoBlockAbove(TEXT, [point], [CROSSING])).toBe(false);
  });

  it('is not one where a mark stands in the stretch a replacement would take in', () => {
    // Another person's insertion in the item: a replacement of the unit would fold it.
    const text = 'Intro.\n\n- Harbor <!--ins bcdf-->log<!--/bcdf-->\n  ---\n\nAfter.\n';
    expect(crossesIntoBlockAbove(text, [KEY], [CROSSING])).toBe(false);
    // In the block above, and in the next item of the list.
    const above = 'In<!--ins bcdf-->x<!--/bcdf-->.\n\n- Harbor log\n  ---\n';
    const at = above.indexOf('- Harbor');
    const write = { from: at - 2, to: at + 8, insert: CROSSING.insert };
    expect(crossesIntoBlockAbove(above, [{ from: at, to: at + 2, insert: '' }], [write])).toBe(
      false,
    );
    const next = 'Intro.\n\n- Harbor log\n  ---\n\n- Next <!--ins bcdf-->x<!--/bcdf-->\n\nAfter.\n';
    expect(crossesIntoBlockAbove(next, [KEY], [CROSSING])).toBe(false);
    // Past the end of the list, a mark is no part of it.
    const after = 'Intro.\n\n- Harbor log\n  ---\n\nAfter <!--ins bcdf-->x<!--/bcdf-->.\n';
    expect(crossesIntoBlockAbove(after, [KEY], [CROSSING])).toBe(true);
  });

  it('is not an item on the file’s first line', () => {
    const first = '- Harbor log\n';
    expect(
      crossesIntoBlockAbove(
        first,
        [{ from: 0, to: 2, insert: '' }],
        [{ from: 0, to: 8, insert: '<!--sub k3x9 - Harbor-->Harbor<!--/k3x9-->' }],
      ),
    ).toBe(false);
  });
});

describe('itemMarkerLine and marksAround, where the fine write is refused under a fence (#2202)', () => {
  const FENCED = '```\ncode\n```\n\n- [ ] Harbor log\n';
  const TIGHT = '```\ncode\n```\n- Harbor log\n';

  it('takes a task item’s box as a marker, with the fine write refused or not', () => {
    // Whether its text is a heading then is `becomesHeading`'s: under the box's column, no.
    const box: TextChange = { from: 14, to: 20, insert: '' };
    expect(itemMarkerLine(FENCED, box)).toBe(14);
    expect(itemMarkerLine(FENCED, box, true)).toBe(14);
  });

  it('takes the break above an item with its marker only where the fine write is refused', () => {
    const joined: TextChange = { from: 12, to: 15, insert: '\n\n' };
    expect(itemMarkerLine(TIGHT, joined)).toBe(null);
    expect(itemMarkerLine(TIGHT, joined, true)).toBe(13);
    expect(itemMarkerLine(TIGHT, { ...joined, insert: '\nx' }, true)).toBe(null);
  });

  it('is no item line for text that is not a marker, typed text or the first line', () => {
    expect(itemMarkerLine(FENCED, { from: 20, to: 26, insert: '' }, true)).toBe(null);
    expect(itemMarkerLine(FENCED, { from: 14, to: 16, insert: 'x' }, true)).toBe(null);
    expect(itemMarkerLine('- Harbor\n', { from: 0, to: 2, insert: '' }, true)).toBe(null);
  });

  it('sees a mark from the block above to the end of the list', () => {
    expect(marksAround(FENCED, 14)).toBe(false);
    expect(marksAround('```\ncode\n```\n\n- Harbor <!--ins bcd2-->log<!--/bcd2-->\n', 14)).toBe(
      true,
    );
    expect(marksAround('Intro.\n\n- Harbor\n\nAfter <!--ins bcd2-->x<!--/bcd2-->\n', 8)).toBe(
      false,
    );
  });
});
