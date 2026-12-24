// Return right after another person's deletion at an item's text start (#2406, #2539). Where text
// follows it, which goes down with their change, the split goes in front of their opener (#2406).
// Where their change is all of the item's text, nothing after it but markers, the split goes after
// it and their deletion stays in its item (#2539): it wrote the split in front, which moved Bo's
// deletion to the new item. With white space after their markers, the break goes past it (#2586).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const THREAD = ['  c1:', '    by: bo', '    at: 2026-10-13T22:30Z', '    text: A note.'];

/** [row, the body with the caret ‸, what Return writes] */
const ROWS: [string, string, string][] = [
  [
    '(a) nothing after it',
    '- <!--del cq29 pw-->‸\n- next\n',
    '- <!--del cq29 pw--><!--split zbb9-->\n- \n- next\n',
  ],
  [
    '(c) another deletion of theirs after it',
    '- <!--del cq29 pw-->‸<!--del cq2a qq-->\n- next\n',
    '- <!--del cq29 pw--><!--split zbb9-->\n- <!--del cq2a qq-->\n- next\n',
  ],
  [
    '(c) an empty insertion after it',
    '- <!--del cq29 pw-->‸<!--ins cq2b--><!--/cq2b-->\n- next\n',
    '- <!--del cq29 pw--><!--ins cq2b--><!--/cq2b--><!--split zbb9-->\n- \n- next\n',
  ],
  [
    '(c) a comment’s anchor after it',
    '- <!--del cq29 pw-->‸<!--cmt c1--><!--/c1-->\n- next\n',
    '- <!--del cq29 pw--><!--split zbb9-->\n- <!--cmt c1--><!--/c1-->\n- next\n',
  ],
  [
    '(e) the own-line form, the caret after the carrier',
    '- <!--del cq29 pw-->\n  ‸more\n- next\n',
    '- <!--split zbb9-->\n- <!--del cq29 pw-->\n  more\n- next\n',
  ],
  [
    '(e) the own-line form, the caret in front of the opener',
    '- ‸<!--del cq29 pw-->\n  more\n- next\n',
    '- <!--split zbb9-->\n- <!--del cq29 pw-->\n  more\n- next\n',
  ],
];

/** [row, the body with the caret ‸, the next item's bullet, what Return writes] (#2586): white space
 * after their markers, which the newest view reads as the item's prefix, where no marker stands.
 * The break goes past it; it folded their deletion into a replacement of the list. In a task, whose
 * box starts the item's text, the break goes in front of their opener where text follows, the white
 * space and the text going down with their change, as typed. */
const SPACED: [string, string, string, string, boolean?][] = [
  [
    '(b) spaces after it',
    '- <!--del cq29 pw-->‸   \n- next\n',
    '- ',
    '- <!--del cq29 pw-->   <!--split zbb9-->\n- \n- next\n',
  ],
  [
    '(b) spaces after it, the caret in front of the opener',
    '- ‸<!--del cq29 pw-->   \n- next\n',
    '- ',
    '- <!--del cq29 pw-->   <!--split zbb9-->\n- \n- next\n',
  ],
  [
    '(d) text after it',
    '- <!--del cq29 pw-->‸ more\n- next\n',
    '- ',
    '- <!--del cq29 pw--> <!--split zbb9-->\n- more\n- next\n',
    false,
  ],
  [
    '(d) text after it, in a quote',
    '> - <!--del cq29 pw-->‸ more\n> - next\n',
    '> - ',
    '> - <!--del cq29 pw--> <!--split zbb9-->\n> - more\n> - next\n',
    false,
  ],
  [
    '(d) text after it, in a task',
    '- [ ] <!--del cq29 pw-->‸ more\n- [ ] next\n',
    '- [ ] ',
    '- [ ] <!--split zbb9-->\n- [ ] <!--del cq29 pw--> more\n- [ ] next\n',
  ],
  [
    '(d) text after it, in a task, the caret in front of the opener',
    '- [ ] ‸<!--del cq29 pw--> more\n- [ ] next\n',
    '- [ ] ',
    '- [ ] <!--split zbb9-->\n- [ ] <!--del cq29 pw--> more\n- [ ] next\n',
  ],
  [
    '(d) text after their empty insertion, in a task',
    '- [ ] <!--ins cq2b--><!--/cq2b-->‸ more\n- [ ] next\n',
    '- [ ] ',
    '- [ ] <!--split zbb9-->\n- [ ] <!--ins cq2b--><!--/cq2b--> more\n- [ ] next\n',
  ],
];

function press(body: string, nl: string, next = '- '): { doc: string; after: string } {
  const text = body.replaceAll('\n', nl);
  const at = text.indexOf('‸');
  const doc = file(text.replace('‸', ''), { cq29: 'bo', cq2a: 'bo', cq2b: 'bo' }, THREAD);
  const { changes } = trackedEdits(
    doc,
    [{ from: at, to: at, insert: `${nl}${next}` }],
    context(ada, ['zbb9', 'p2bd', 'k3x7']),
  );
  return { doc, after: applyChanges(doc, changes) };
}

/** `sameBytes`: rejecting Ada's split gives the start file's bytes back; otherwise (a start file the
 * format doesn't write, their opener and text on one line, which a renderer reads as raw HTML) its
 * newest view reads as the start file's, which the rejection writes in the format's form, their text
 * on the next line. */
function expectSound(body: string, nl: string, next: string, written: string, sameBytes = true) {
  const { doc, after } = press(body, nl, next);
  expect(bodyOf(after)).toBe(written.replaceAll('\n', nl));
  const parsed = parse(after);
  const codes = (text: string) =>
    parse(text)
      .warnings.map((warning) => warning.code)
      .filter((code) => !code.startsWith('orphan-'));
  // No warning that the start file didn't have.
  expect(codes(after).filter((code) => !codes(doc).includes(code))).toEqual([]);
  expect(after).not.toContain('<!-\\-');
  // Each mark decided alone: no throw, and Bo's marks are marks in every file left.
  for (const mark of parsed.marks) {
    if (mark.kind === 'cmt') continue;
    for (const decide of [accept, reject]) {
      const left = applyChanges(after, decide(after, mark.id));
      for (const id of ['cq29', 'cq2b'])
        if (mark.id !== id && after.includes(` ${id}`)) {
          expect(parse(left).marks.some((m) => m.id === id)).toBe(true);
        }
    }
  }
  // Rejecting Ada's split gives the file back.
  const back = bodyOf(applyChanges(after, reject(after, 'zbb9')));
  if (sameBytes) expect(back).toBe(bodyOf(doc));
  else {
    const left = applyChanges(after, reject(after, 'zbb9'));
    expect(readAs(newestView(left).text)).toBe(readAs(newestView(doc).text));
  }
}

describe('Return right after another person’s deletion at an item’s text start (#2406, #2539)', () => {
  for (const nl of ['\n', '\r\n']) {
    const eol = nl === '\n' ? 'LF' : 'CRLF';
    for (const [row, body, written] of ROWS)
      it(`${row}, ${eol}`, () => expectSound(body, nl, '- ', written));
    for (const [row, body, next, written, sameBytes] of SPACED)
      it(`${row}, ${eol} (#2586)`, () => expectSound(body, nl, next, written, sameBytes));
  }
});
