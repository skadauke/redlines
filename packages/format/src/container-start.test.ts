// Return at an item's text start in a list whose items hold a blank line with only its indentation
// (#2558). The read of the stretch around the edit goes up from an indented paragraph to the
// container's own line (`containerStart`, widen.ts). From under such a blank line it stepped back
// only over the line breaks, stopped inside the blank line, and `blankBefore` gave that blank line
// itself, which ends where it started: the loop never moved, and the key froze the editor. Found
// by draw 30 of seed 2406 in `item-return-theirs-random.test.ts`.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const CRLF =
  '- w0a w0b text\r\n  \r\n  more 0\r\n\r\n- w1a <!--ins b7c4-->Z<!--/b7c4-->w1b text\r\n  \r\n  more 1\r\n\r\n- w2a <!--del b7cb w-->2b text\r\n  - sub 2\r\n';
const lf = (s: string) => s.replaceAll('\r\n', '\n');
const tab = (s: string) => s.replaceAll('  \r\n', '\t\r\n');
const nested = (s: string) => s.replace('- w0a w0b text\r\n', '- w0a w0b text\r\n  - sub 0\r\n');
/** What Return at `sub 2`'s text start writes: Ada's split, at the end of the line above. */
const written = (s: string) =>
  s.replace('2b text\r\n  - sub 2', '2b text<!--split p2bd-->\r\n  - \r\n  - sub 2');

/** [row, body, the text whose start the caret is at, what is written there, or undefined] */
const ROWS: [string, string, string, string | undefined][] = [
  ['a blank line of spaces, CRLF (the draw)', CRLF, 'sub 2', written(CRLF)],
  ['a blank line of spaces, LF', lf(CRLF), 'sub 2', lf(written(CRLF))],
  ['a blank line of a tab, CRLF', tab(CRLF), 'sub 2', tab(written(CRLF))],
  ['a blank line of a tab, LF', lf(tab(CRLF)), 'sub 2', lf(tab(written(CRLF)))],
  ['the nested item under the first item, CRLF', nested(CRLF), 'sub 0', undefined],
  ['the nested item under the first item, LF', lf(nested(CRLF)), 'sub 0', undefined],
];

describe('Return in a list whose items hold a blank line of indentation (#2558)', () => {
  for (const [row, body, caret, after] of ROWS)
    it(`${row}: written at once, Bo's and Cy's marks kept`, () => {
      const doc = file(body, { b7c4: 'bo', b7cb: 'cy' });
      const at = doc.indexOf(caret);
      const insert = body.includes('\r') ? '\r\n  - ' : '\n  - ';
      const result = applyChanges(
        doc,
        trackedEdits(doc, [{ from: at, to: at, insert }], context(ada, ['p2bd', 'g4tz', 'k3x7']))
          .changes,
      );
      if (after !== undefined) expect(bodyOf(result)).toBe(after);
      expect(
        parse(result)
          .marks.filter((mark) => mark.entry.by !== 'ada')
          .map((mark) => `${mark.id} ${mark.kind} ${mark.entry.by}`),
      ).toEqual(['b7c4 ins bo', 'b7cb del cy']);
      expect(result).not.toContain('<!-\\-');
    }, 2_000);
});
