// #2367: an edit inside the prefix of the line after the author's own split, in her own insertion
// (`<split>⏎   1. ‸- ‸`, the item's marker replaced), cancels the split and types again what stays
// of its break and prefix around what is typed, as text replaced in the break does (#419). It was
// moved past the prefix: the marker it replaced stayed, and what was typed went after it
// (`1. - - x`), or the insertion was lost.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';

const BODY = '1. a<!--ins zcb9--><!--split zdb9-->\n   1. - <!--/zcb9-->\n\nAfter.\n';

describe('#2367: the marker after the author’s own split, replaced in her own insertion', () => {
  for (const eol of ['\n', '\r\n']) {
    for (const [name, at, length, insert] of [
      ['`1. - ` by `- x`', 3, 5, '- x'],
      ['`1.` by `-`', 3, 2, '-'],
      ['`- ` by `* y`', 6, 2, '* y'],
      ['the line from its start, `   1. - ` by `   - x`', 0, 8, '   - x'],
    ] as const) {
      it(`${name}, ${JSON.stringify(eol)}: the newest view is the edit, the original as it was`, () => {
        const text = file(BODY, { zcb9: 'ada', zdb9: 'ada' }).replace(/\r?\n/g, eol);
        const line = text.indexOf('   1. - ');
        const from = line + at;
        const to = from + length;
        const { changes } = trackedEdits(
          text,
          [{ from, to, insert }],
          context(ada, ['m2bd', 'n8fx', 'p4hw']),
        );
        const written = applyChanges(text, changes);
        const asked = text.slice(0, from) + insert + text.slice(to);
        const norm = (s: string) => s.replace(/\r\n/g, '\n').trim();
        expect(norm(newestView(written).text)).toBe(norm(newestView(asked).text));
        expect(norm(originalView(written).text)).toBe(norm(originalView(text).text));
        expectEveryOrderRead(name, written);
      });
    }
  }

  it('`1. ` taken away, nothing typed: said no to as the Epic does (a split right next to the insertion)', () => {
    const text = file(BODY, { zcb9: 'ada', zdb9: 'ada' });
    const from = text.indexOf('   1. - ') + 3;
    expect(() =>
      trackedEdits(text, [{ from, to: from + 3, insert: '' }], context(ada, ['m2bd', 'n8fx'])),
    ).toThrow(
      "This edit would leave your line break right next to your insertion, so it can't be tracked.",
    );
  });
});
