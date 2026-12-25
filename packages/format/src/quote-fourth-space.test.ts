// A quote's text indented one space at a time with Track Changes on (#2323): the fourth space makes
// it indented code, as Track Changes off makes it, and is written as a paragraph's fourth space is,
// not refused in words that name other changes the quote doesn't hold.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound, readAs } from './oracle.ts';
import { context, ada, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView } from './views.ts';

const IDS = Array.from({ length: 40 }, (_, n) => `q${String(n).padStart(2, '0')}z`.slice(0, 4));

/** The body with `count` spaces typed one at a time at the caret (‸), Track Changes on. */
function typeSpaces(body: string, count: number, eol: string): string {
  let text = file(body.replace('‸', '').replace(/\n/g, eol), {});
  let ids = IDS;
  for (let n = 0; n < count; n++) {
    // The caret is in front of the text's newest `alpha`: a substitution holds the old one first,
    // in its opener.
    const at = text.lastIndexOf('alpha');
    text = applyChanges(
      text,
      trackedEdit(text, { from: at, to: at, insert: ' ' }, context(ada, ids)),
    );
    ids = ids.slice(4);
  }
  return text;
}

const shapes = [
  'Intro.\n\n> ‸alpha more\n\nAfter.\n',
  'Intro.\n\n> Para.\n>\n> ‸alpha more\n\nAfter.\n',
  'Intro.\n\n> > ‸alpha more\n\nAfter.\n',
];

describe('a quote indented one space at a time, Track Changes on (#2323)', () => {
  for (const shape of shapes)
    for (const eol of ['\n', '\r\n'])
      for (const count of [1, 2, 3, 4, 5])
        it(`${JSON.stringify(shape)}, ${count} space(s), ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
          const text = typeSpaces(shape, count, eol);
          expectSound(shape, text);
          const plain = shape.replace('‸', ' '.repeat(count));
          // It reads as Track Changes off writes it (a closer's line may leave a blank quote line).
          const body = (t: string) => t.replace(/\r\n/g, '\n').split('\n\n<!-- redlines')[0]!;
          expect(readAs(body(newestView(text).text))).toBe(readAs(plain));
        });
});
