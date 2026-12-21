// A list's `*` bullet is no emphasis delimiter (#1961). The checks that send an edit beside a
// delimiter to the replacement of its unit (`atDelimiter`, `delimiterBesideBreak`, #265, #299) took
// it for one: the Return that leaves a `*` list, right after the author's own split, was written as a
// replacement of the whole list. A `*` with a space or the line's end after it, at the start of a
// line's text, can neither open emphasis nor close it.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { TIME, ada, bodyOf, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { atDelimiter, delimiterBesideBreak } from './widen.ts';

/** The edit that the second Return makes at the end of a list: the empty item's line becomes the
 * empty paragraph's, after the split the first Return wrote. */
function leaving(bullet: string, quote = '') {
  const body = `${quote}${bullet} one\n${quote}${bullet} two<!--split k3x9-->\n${quote}${bullet} `;
  const text = file(body, { k3x9: 'ada' });
  const from = body.indexOf('-->') + 3;
  const insert = quote ? `\n${quote.trimEnd()}\n${quote.trimEnd()}` : '\n\n';
  return { text, edits: [{ from, to: body.length, insert }] };
}

describe('a list’s * bullet beside a split', () => {
  for (const bullet of ['*', '-', '+', '* [ ]', '1.']) {
    for (const quote of ['', '> ']) {
      it(`${quote}${bullet}: no delimiter, and the Return is written at its grain`, () => {
        const { text, edits } = leaving(bullet, quote);
        expect(atDelimiter(text, edits)).toBe(false);
        expect(delimiterBesideBreak(text, edits)).toBe(false);
        let drawn = 0;
        const written = applyChanges(
          text,
          trackedEdits(text, edits, {
            author: ada,
            time: TIME,
            random: (n) => Uint8Array.from({ length: n }, () => (drawn++ * 7 + 3) % 19),
          }).changes,
        );
        // The list's lines as they were, the split at the end of its last item: no replacement.
        expect(bodyOf(written)).not.toContain('<!--sub');
        expect(bodyOf(written)).toContain(`${quote}${bullet} one\n${quote}${bullet} two<!--split`);
      });
    }
  }

  it('still finds a delimiter of emphasis at a line’s start, and in a line', () => {
    const around = (body: string, at: string, insert: string) => {
      const text = file(body, { k3x9: 'ada' });
      const from = body.indexOf(at);
      return [{ from, to: from + at.length, insert }].map((edit) => ({ text, edit }))[0]!;
    };
    // Emphasis opened at the start of a line: the `*` has a letter after it.
    const opened = around('One<!--split k3x9-->\n*word* two', 'word', 'w');
    expect(atDelimiter(opened.text, [opened.edit])).toBe(true);
    // A `*` typed at the end of a line of text, beside the split.
    const typed = around('One<!--split k3x9-->\nmore', 'more', 'more*');
    expect(atDelimiter(typed.text, [typed.edit])).toBe(true);
    // A `*` typed right after the split's marker.
    const split = typed.text.indexOf('-->') + 3;
    expect(delimiterBesideBreak(typed.text, [{ from: split, to: split, insert: '*' }])).toBe(true);
  });
});
