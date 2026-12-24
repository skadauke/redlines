// #2002: Quote taken off a paragraph inside the new text of another person's replacement. The unit
// is the whole quote, and its replacement took the heading above the paragraph in too, with the
// other person's own words in it, which then read as the author's. The lines that stay as they were
// now stay in front of the replacement, in the other person's text (`leadKept`).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { newestView } from './views.ts';

const IDS = ['bcdf', 'bcdg', 'bcdh', 'bcdj', 'bcdk', 'bcdm'];

/** Bo's replacement of a heading and Ada's quoted paragraph, which quotes both, his word in it. */
const HELD =
  '<!--sub b9xx # u000 u001\\n\\n> <!-\\-fmt qqq2 was=p-\\->\\n>\\n> u002 u003<!-\\-/qqq2-\\->-->\n\n' +
  '> # u000 eb000 u001\n>\n> u002 u003<!--/b9xx-->\n';

function quoteOff(body: string, marks: Record<string, string>, caret: string): string {
  const text = file(body, marks);
  const at = text.lastIndexOf(caret) + 1;
  const done = trackedFormat(
    text,
    { from: at, to: at },
    { kind: 'quote', on: false },
    context(ada, IDS),
  );
  return applyChanges(text, done.changes);
}

describe('Quote off inside another person’s replacement (#2002)', () => {
  it('replaces the paragraph’s lines, and leaves the heading in Bo’s text', () => {
    const after = quoteOff(HELD, { b9xx: 'bo', qqq2: 'ada' }, 'u003');
    expect(bodyOf(after)).toBe(
      '<!--sub b9xx # u000 u001\\n\\n> <!-\\-fmt qqq2 was=p-\\->\\n>\\n> u002 u003<!-\\-/qqq2-\\->-->\n\n' +
        '> # u000 eb000 u001\n<!--sub bcdf >\\n> u002 u003-->\n\nu002 u003<!--/bcdf--><!--/b9xx-->\n',
    );
    // Bo's word is in no change of Ada's.
    const ada = parse(after).marks.find((mark) => mark.id === 'bcdf')!;
    expect(ada.payload).not.toContain('eb000');
    expect(newestView(after).text).toContain('> # u000 eb000 u001\n');
    expectSound('quote off', after);
  });

  it('keeps two lines in front where both stay', () => {
    const held =
      '<!--sub b9xx # u000 u001\\n\\nu002 u003-->\n\n> # u000 eb000 u001\n>\n> Line two.\n>\n> u002 u003<!--/b9xx-->\n';
    const after = quoteOff(held, { b9xx: 'bo' }, 'u003');
    expect(bodyOf(after)).toContain('> # u000 eb000 u001\n>\n> Line two.<!--sub bcdf ');
    expectSound('two lines', after);
  });

  it('leaves a quote that is nobody else’s new text as it was written', () => {
    const after = quoteOff('> # Head word\n>\n> Body text.\n', {}, 'Body');
    expect(bodyOf(after)).toMatch(/^<!--sub bcdf > # Head word/);
  });
});
