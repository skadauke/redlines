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
import { EditError } from './errors.ts';
import { ada, bodyOf, context, file, problemsOf } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';

/** Bo's note on his comment `c8d2`, where a row has it. */
const THREAD = ['  c8d2:', '    by: bo', '    at: 2026-10-13T22:31Z', '    text: Another note.'];

/** [row, the body with the caret ‸, what Return writes] */
const ROWS: [string, string, string][] = [
  [
    '(a) nothing after it',
    '- <!--del cq29 pw-->‸\n- next\n',
    '- <!--del cq29 pw--><!--split zbb9-->\n- \n- next\n',
  ],
  // Their changes are all of the item's text, nothing but markers after them: the split goes after
  // them (#2539), as the Epic writes it. The earlier pin held an invalid id (`cq2a`), no mark at all.
  [
    '(c) another deletion of theirs after it',
    '- <!--del cq29 pw-->‸<!--del cq2f qq-->\n- next\n',
    '- <!--del cq29 pw--><!--del cq2f qq--><!--split zbb9-->\n- \n- next\n',
  ],
  [
    '(c) an empty insertion after it',
    '- <!--del cq29 pw-->‸<!--ins cq2b--><!--/cq2b-->\n- next\n',
    '- <!--del cq29 pw--><!--ins cq2b--><!--/cq2b--><!--split zbb9-->\n- \n- next\n',
  ],
  // As above: the split after their changes (#2539). The earlier pin held an invalid id (`c1`).
  [
    '(c) a comment’s anchor after it',
    '- <!--del cq29 pw-->‸<!--cmt c8d2--><!--/c8d2-->\n- next\n',
    '- <!--del cq29 pw--><!--cmt c8d2--><!--/c8d2--><!--split zbb9-->\n- \n- next\n',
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
  // Typed inside the spaces after their markers, in a task: the split where it was typed (#2595).
  [
    '(d) text after it, in a task, the caret between the spaces',
    '- [ ] <!--del cq29 pw--> ‸ more\n- [ ] next\n',
    '- [ ] ',
    '- [ ] <!--del cq29 pw--> <!--split zbb9-->\n- [ ]  more\n- [ ] next\n',
    false,
  ],
  [
    '(d) text after it, in a task, the caret after the spaces (as the Epic writes it)',
    '- [ ] <!--del cq29 pw-->  ‸more\n- [ ] next\n',
    '- [ ] ',
    '- [ ] <!--del cq29 pw-->  <!--split zbb9-->\n- [ ] more\n- [ ] next\n',
    false,
  ],
  // Another person's mark far from the edit, a block before and a block after: kept, entry and all.
  [
    '(d) text after it, their marks far before and after',
    'A <!--ins cq2c-->far<!--/cq2c--> line.\n\n- <!--del cq29 pw-->‸ more\n- next\n\nZ <!--del cq2d gone--> end.\n',
    '- ',
    'A <!--ins cq2c-->far<!--/cq2c--> line.\n\n- <!--del cq29 pw--> <!--split zbb9-->\n- more\n- next\n\nZ <!--del cq2d gone--> end.\n',
    false,
  ],
  [
    '(d) text after it, in a task, their marks far before and after',
    'A <!--ins cq2c-->far<!--/cq2c--> line.\n\n- [ ] <!--del cq29 pw--> ‸ more\n- [ ] next\n\nZ <!--del cq2d gone--> end.\n',
    '- [ ] ',
    'A <!--ins cq2c-->far<!--/cq2c--> line.\n\n- [ ] <!--del cq29 pw--> <!--split zbb9-->\n- [ ]  more\n- [ ] next\n\nZ <!--del cq2d gone--> end.\n',
    false,
  ],
];

/** Written as without #2586's rule (refused, or another write that keeps no break past their
 * text): [row, body, next]. */
const NOT_MOVED: [string, string, string][] = [
  // Their marker holds text: the break never goes past it (review of #2593, finding 1).
  [
    'their substitution, nested',
    '- top\n  - ‸<!--sub cq29 pw-->QQ<!--/cq29--> more\n  - next\n',
    '  - ',
  ],
  ['their insertion, nested', '- top\n  - ‸<!--ins cq2b-->QQ<!--/cq2b--> more\n  - next\n', '  - '],
  ['their highlight', '- ‸<!--hl cq2b-->QQ<!--/cq2b--> more\n- next\n', '- '],
  ['their comment', '- ‸<!--cmt c8d2-->QQ<!--/c8d2--> more\n- next\n', '- '],
  // Their empty insertion outside a task (finding 2), and a tab in a quote (finding 3).
  ['their empty insertion', '- <!--ins cq2b--><!--/cq2b-->‸ more\n- next\n', '- '],
  ['a tab after their deletion, in a quote', '> - <!--del cq29 pw-->‸\t\n> - next\n', '> - '],
  [
    'a tab and text after their deletion, in a quote',
    '> - <!--del cq29 pw-->‸\tmore\n> - next\n',
    '> - ',
  ],
  // The #2595 write, one space left and one space right of where it applies.
  ['between the spaces, outside a task', '- <!--del cq29 pw--> ‸ more\n- next\n', '- '],
  [
    'between the spaces in a task, no text after',
    '- [ ] <!--del cq29 pw--> ‸ \n- [ ] next\n',
    '- [ ] ',
  ],
];

function press(body: string, nl: string, next = '- '): { doc: string; after: string } {
  const text = body.replaceAll('\n', nl);
  const at = text.indexOf('‸');
  const start = text.replace('‸', '');
  const ids = [
    ...new Set([...start.matchAll(/<!--(?:ins|del|sub|hl|cmt) (\w+)/g)].map((m) => m[1]!)),
  ];
  const doc = file(
    start,
    Object.fromEntries(ids.filter((id) => !id.startsWith('c8')).map((id) => [id, 'bo'])),
    ids.includes('c8d2') ? THREAD : [],
  );
  // Every id of the row is a mark of Bo's, and the file has no problems: a row pins his marks.
  const parsed = parse(doc);
  expect([ids, problemsOf(parsed)]).toEqual([
    ids.filter((id) => parsed.marks.some((m) => m.id === id)),
    [],
  ]);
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
  // No entry of anyone's lost (#2598).
  expect(problemsOf(parse(after)).filter((p) => !problemsOf(parse(doc)).includes(p))).toEqual([]);
  // Each mark decided alone: no throw, and Bo's marks are marks in every file left.
  for (const mark of parsed.marks) {
    if (mark.kind === 'cmt') continue;
    for (const decide of [accept, reject]) {
      const left = applyChanges(after, decide(after, mark.id));
      for (const id of ['cq29', 'cq2b', 'cq2c', 'cq2d', 'cq2f', 'c8d2'])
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
    expect(readAs(originalView(left).text)).toBe(readAs(originalView(doc).text));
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

  for (const nl of ['\n', '\r\n'])
    for (const [row, body, next] of NOT_MOVED)
      it(`${row}, ${nl === '\n' ? 'LF' : 'CRLF'}: not moved past their markers (#2593)`, () => {
        let after: string;
        try {
          ({ after } = press(body, nl, next));
        } catch (error) {
          expect(error).toBeInstanceOf(EditError);
          return;
        }
        // Where it is written, the split stands nowhere past their visible text or the white
        // space after their markers.
        const split = after.indexOf('<!--split zbb9-->');
        const line = after.slice(after.lastIndexOf('\n', split) + 1, split);
        expect(line).not.toMatch(/(?:QQ<!--\/\w+-->|-->[ \t]+)$/);
      });

  // Their empty insertion, the caret between the spaces after it, in a task: every write found
  // either leaves Ada's split one that can't be rejected, or one space more in a view (#2595).
  for (const nl of ['\n', '\r\n'])
    it.fails(
      `their empty insertion, the caret between the spaces, ${nl === '\n' ? 'LF' : 'CRLF'} (#2595)`,
      () =>
        expectSound(
          '- [ ] <!--ins cq2b--><!--/cq2b--> ‸ more\n- [ ] next\n',
          nl,
          '- [ ] ',
          '- [ ] <!--ins cq2b--><!--/cq2b--> <!--split zbb9-->\n- [ ]  more\n- [ ] next\n',
          false,
        ),
    );
});
