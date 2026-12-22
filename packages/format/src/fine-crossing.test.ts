import { describe, expect, it } from 'vitest';
import { crossesIntoBlockAbove } from './fine-crossing.ts';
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

  it('is one where the marker goes for the columns of a parent item’s paragraph', () => {
    const text = '- One\n\n- Harbor log\n  ---\n';
    const write = {
      from: 5,
      to: 15,
      insert: '<!--sub k3x9 \\n\\n- Harbor-->\n\n  Harbor<!--/k3x9-->',
    };
    expect(crossesIntoBlockAbove(text, [{ from: 7, to: 8, insert: ' ' }], [write])).toBe(true);
  });

  it('is one for a numbered item and an item in a quote, and not a task item', () => {
    const numbered = 'Intro.\n\n1. Harbor log\n   ---\n';
    expect(
      crossesIntoBlockAbove(
        numbered,
        [{ from: 8, to: 11, insert: '' }],
        [{ from: 6, to: 17, insert: '<!--sub k3x9 \\n\\n1. Harbor-->\n\nHarbor<!--/k3x9-->' }],
      ),
    ).toBe(true);
    const task = 'Intro.\n\n- [ ] Harbor log\n';
    expect(
      crossesIntoBlockAbove(
        task,
        [{ from: 8, to: 14, insert: '' }],
        [{ from: 6, to: 20, insert: '<!--sub k3x9 x-->\n\nHarbor<!--/k3x9-->' }],
      ),
    ).toBe(false);
    const quoted = '> Intro.\n>\n> - Harbor log\n';
    expect(
      crossesIntoBlockAbove(
        quoted,
        [{ from: 13, to: 15, insert: '' }],
        [{ from: 8, to: 21, insert: '<!--sub k3x9 x-->\n>\n> Harbor<!--/k3x9-->' }],
      ),
    ).toBe(true);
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
