// #2002: Quote taken off a paragraph inside the new text of another person's replacement. The unit
// is the whole quote, and its replacement took the heading above the paragraph in too, with the
// other person's own words in it, which then read as the author's. The lines that stay as they were
// now stay in front of the replacement, in the other person's text (`leadKept`).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat } from './formatting.ts';
import { withoutLeadKept } from './lead-kept.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';

function quoteOff(body: string, caret: string, eol = '\n'): { before: string; after: string } {
  let text = file(body, { b9xx: 'bo', qqq2: 'ada' });
  if (eol !== '\n') text = text.replaceAll('\n', eol);
  const at = text.lastIndexOf(caret) + 1;
  const done = trackedFormat(
    text,
    { from: at, to: at },
    { kind: 'quote', on: false },
    context(ada, ['zcxq']),
  );
  return { before: text, after: applyChanges(text, done.changes) };
}

/** Every one of Bo's marks is still a mark of the file, and none is in a payload of Ada's. */
function bosStand(before: string, after: string): void {
  const bo = (text: string) =>
    parse(text)
      .marks.filter((mark) => mark.entry.by === 'bo')
      .map((mark) => `${mark.id} ${mark.kind}`);
  expect(bo(after)).toEqual(bo(before));
  expect(after).not.toMatch(/<!-\\-(?:ins|sub) b9xx/);
}

// [name, Bo's change holding the quote, the caret's text, the body Ada's Quote off writes]
const KEPT: [string, string, string, string][] = [
  [
    'the issue’s file: the heading stays in Bo’s text',
    '<!--sub b9xx # u000 u001\\n\\n> <!-\\-fmt qqq2 was=p-\\->\\n>\\n> u002 u003<!-\\-/qqq2-\\->-->\n\n> # u000 eb000 u001\n>\n> u002 u003<!--/b9xx-->\n',
    'u003',
    '<!--sub b9xx # u000 u001\\n\\n> <!-\\-fmt qqq2 was=p-\\->\\n>\\n> u002 u003<!-\\-/qqq2-\\->-->\n\n> # u000 eb000 u001\n<!--sub zcxq >\\n> u002 u003-->\n\nu002 u003<!--/zcxq--><!--/b9xx-->\n',
  ],
  [
    'two lines kept, the opener at the end of the last of them',
    '<!--sub b9xx # u000 u001\\n\\nu002 u003-->\n\n> # u000 eb000 u001\n>\n> Line two.\n>\n> u002 u003<!--/b9xx-->\n',
    'u003',
    '<!--sub b9xx # u000 u001\\n\\nu002 u003-->\n\n> # u000 eb000 u001\n>\n> Line two.<!--sub zcxq \\n>\\n> u002 u003-->\n\nu002 u003<!--/zcxq--><!--/b9xx-->\n',
  ],
  [
    'a quote two levels deep',
    '<!--sub b9xx Old text.-->\n\n> > # u000 eb000 u001\n> >\n> > u002 u003<!--/b9xx-->\n',
    'u003',
    '<!--sub b9xx Old text.-->\n\n> > # u000 eb000 u001\n> <!--sub zcxq >\\n> > u002 u003-->\n>\n> u002 u003<!--/zcxq--><!--/b9xx-->\n',
  ],
  [
    'a quote in a list item',
    '<!--sub b9xx Old text.-->\n\n- Item.\n\n  > # u000 eb000 u001\n  >\n  > u002 u003<!--/b9xx-->\n',
    'u003',
    '<!--sub b9xx Old text.-->\n\n- Item.\n\n  > # u000 eb000 u001\n  <!--sub zcxq >\\n  > u002 u003-->\n\n  u002 u003<!--/zcxq--><!--/b9xx-->\n',
  ],
  [
    'the end-of-line form after a line ending in two spaces',
    '<!--sub b9xx Old text.-->\n\n> # u000 eb000 u001\n>\n> Line two.  \n>\n> u002 u003<!--/b9xx-->\n',
    'u003',
    '<!--sub b9xx Old text.-->\n\n> # u000 eb000 u001\n>\n> Line two.  <!--sub zcxq \\n>\\n> u002 u003-->\n\nu002 u003<!--/zcxq--><!--/b9xx-->\n',
  ],
];

describe('Quote off inside another person’s replacement (#2002)', () => {
  for (const [name, body, caret, written] of KEPT) {
    it(`${name}: the lines kept stay Bo's`, () => {
      const { before, after } = quoteOff(body, caret);
      expect(bodyOf(after)).toBe(written);
      bosStand(before, after);
      expectSound(name, after);
    });
  }

  it('in a CRLF file, the same', () => {
    const { before, after } = quoteOff(
      '<!--sub b9xx Old text.-->\n\n> # u000 eb000 u001\n>\n> u002 u003<!--/b9xx-->\n',
      'u003',
      '\r\n',
    );
    expect(bodyOf(after)).toBe(
      '<!--sub b9xx Old text.-->\r\n\r\n> # u000 eb000 u001\r\n<!--sub zcxq >\\n> u002 u003-->\r\n\r\nu002 u003<!--/zcxq--><!--/b9xx-->\r\n',
    );
    bosStand(before, after);
    expectSound('crlf', after);
  });
});

describe('where no lead is kept, the whole unit’s write stands, byte for byte', () => {
  // [name, body, caret]
  const SAME: [string, string, string][] = [
    // A link reference definition kept in front: the paragraph after it would be a lazy line of
    // nothing it may join, and the checks decline the narrower write.
    [
      'a link reference definition in front',
      '<!--sub b9xx Old text.-->\n\n> [a]: http://x.org\n>\n> u002 u003 [a]<!--/b9xx-->\n',
      'u003',
    ],
    ['a quote that is nobody else’s new text', '> # Head word\n>\n> Body text.\n', 'Body'],
  ];
  for (const [name, body, caret] of SAME) {
    it(name, () => {
      const { after } = quoteOff(body, caret);
      const { after: whole } = withoutLeadKept(() => quoteOff(body, caret));
      expect(after).toBe(whole);
    });
  }

  // Bo's insertion holds the quote with a paragraph above it: the whole unit's write was Bo's
  // whole insertion in the old text of Ada's replacement, Bo's mark folded. A quote level never
  // writes a replacement that holds another person's pending mark (#2423): it asks, kept lead or
  // not (#2002 keeps its step 3 for #2252). Bo's opener stands alone on its line (§3.3), so that the
  // file is well-formed. A narrower write holds here (Ada's opener at the end of the kept heading
  // line, inside his insertion): it is #2533's, a row there.
  it('Bo’s insertion holding a paragraph and the quote: asked, kept lead or not', () => {
    const body =
      'Intro.\n\n<!--ins b9xx-->\nAdded para.\n\n> # u000 eb000 u001\n>\n> u002 u003<!--/b9xx-->\n';
    for (const eol of ['\n', '\r\n']) {
      expect(parse(file(body, { b9xx: 'bo' }).replaceAll('\n', eol)).warnings).toEqual([]);
      expect(() => quoteOff(body, 'u003', eol)).toThrow(/can't be taken out of their quote/);
      expect(() => withoutLeadKept(() => quoteOff(body, 'u003', eol))).toThrow(
        /can't be taken out of their quote/,
      );
    }
  });
});
