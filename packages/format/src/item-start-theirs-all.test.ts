// Return right after another person's deletion at an item's text start (#2406, #2539). Where text
// follows it, which goes down with their change, the split goes in front of their opener (#2406).
// Where their change is all of the item's text, nothing after it but markers, the split goes after
// it and their deletion stays in its item (#2539): it wrote the split in front, which moved Bo's
// deletion to the new item.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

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

/** Folded on the Epic before this change and after it, with or without #2406's rule (#2586). */
const FOLDED: [string, string][] = [
  ['(b) spaces after it', '- <!--del cq29 pw-->‸   \n- next\n'],
  ['(d) text after it', '- <!--del cq29 pw-->‸ more\n- next\n'],
];

function press(body: string, nl: string): { doc: string; after: string } {
  const text = body.replaceAll('\n', nl);
  const at = text.indexOf('‸');
  const doc = file(text.replace('‸', ''), { cq29: 'bo', cq2a: 'bo', cq2b: 'bo' }, THREAD);
  const { changes } = trackedEdits(
    doc,
    [{ from: at, to: at, insert: `${nl}- ` }],
    context(ada, ['zbb9', 'p2bd', 'k3x7']),
  );
  return { doc, after: applyChanges(doc, changes) };
}

describe('Return right after another person’s deletion at an item’s text start (#2406, #2539)', () => {
  for (const nl of ['\n', '\r\n']) {
    const eol = nl === '\n' ? 'LF' : 'CRLF';
    for (const [row, body, written] of ROWS)
      it(`${row}, ${eol}`, () => {
        const { doc, after } = press(body, nl);
        expect(bodyOf(after)).toBe(written.replaceAll('\n', nl));
        const parsed = parse(after);
        expect(parsed.warnings).toEqual([]);
        expect(after).not.toContain('<!-\\-');
        // Each mark decided alone: no throw, and Bo's deletion is a mark in every file left.
        for (const mark of parsed.marks) {
          if (mark.kind === 'cmt') continue;
          for (const decide of [accept, reject]) {
            const left = applyChanges(after, decide(after, mark.id));
            if (mark.id !== 'cq29')
              expect(parse(left).marks.some((m) => m.id === 'cq29')).toBe(true);
          }
        }
        // Rejecting Ada's split gives the file back.
        expect(bodyOf(applyChanges(after, reject(after, 'zbb9')))).toBe(bodyOf(doc));
      });
    for (const [row, body] of FOLDED)
      it.fails(`${row}, ${eol}: Bo's deletion stays a mark (#2586)`, () => {
        const { after } = press(body, nl);
        expect(after).not.toContain('<!-\\-');
      });
  }
});
