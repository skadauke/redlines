// Text typed with Track Changes off at another person's deletion of a whole paragraph
// (`Before.⏎⏎<!--del cq29 pw-->⏎⏎After.`), whose opener's carrier takes the blank line after it
// (format §3.3): the text goes behind the opener and its carrier, at the start of the next
// paragraph's text, as the newest view has it (#2547). It went in front of the opener, and the blank
// line after it went: the letter joined the paragraph after, and rejecting the deletion brought
// `pw` back in that paragraph (`xpwAfter.`). A space was written twice.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectAll } from './decide.ts';
import { bodyOf, file } from './test-helpers.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView, originalView } from './views.ts';

const DEL = '<!--del cq29 pw-->';

// [what, the body before the deletion, the body after it]
const SHAPES: [string, string, string][] = [
  ['between two paragraphs', 'Before.\n\n', '\n\nAfter.'],
  ['at the start of the file', '', '\n\nAfter.'],
  ['in a quote', '> Before.\n>\n> ', '\n>\n> After.'],
  ['before a list item', 'Before.\n\n', '\n\n- After.'],
  ['before a numbered item', 'Before.\n\n', '\n\n1. After.'],
  ['before a task', 'Before.\n\n', '\n\n- [ ] After.'],
  ['before a heading', 'Before.\n\n', '\n\n## After.'],
  ['before a quote', 'Before.\n\n', '\n\n> After.'],
  ['before an item in a quote', 'Before.\n\n', '\n\n> - After.'],
  ['after a heading, before a paragraph', '# Before\n\n', '\n\nAfter.'],
];

describe('typing at a deletion of a whole paragraph, Track Changes off (#2547)', () => {
  for (const [what, before, after] of SHAPES)
    for (const nl of ['\n', '\r\n'])
      for (const side of ['in front of', 'after'] as const)
        for (const typed of ['x', ' ', 'pq']) {
          const name = `${what}${nl === '\r\n' ? ', CRLF' : ''}, ${JSON.stringify(typed)} ${side} the marker`;
          it(name, () => {
            const text = file(`${before}${DEL}${after}`, { cq29: 'bo' }).replaceAll('\n', nl);
            const marker = text.indexOf(DEL);
            const at = side === 'after' ? marker + DEL.length : marker;
            const written = applyChanges(
              text,
              untrackedEdit(text, { from: at, to: at, insert: typed }),
            );
            // Bo's deletion stands as it was, the blank line after it kept, the text at the start of
            // the next paragraph's text.
            const next = after.replace(/After\.$/, `${typed}After.`);
            expect(bodyOf(written).trimEnd()).toBe(`${before}${DEL}${next}`.replaceAll('\n', nl));
            // Both views: the letter in the paragraph after, which stays a paragraph of its own.
            const plain = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();
            expect(plain(newestView(written).text)).toBe(
              plain(newestView(text).text).replace(/After\.$/, `${typed}After.`),
            );
            expect(plain(originalView(written).text)).toBe(
              plain(originalView(text).text).replace(/After\.$/, `${typed}After.`),
            );
            const rejected = applyChanges(written, rejectAll(written));
            expect(plain(bodyOf(rejected))).toBe(
              plain(bodyOf(applyChanges(text, rejectAll(text)))).replace(
                /After\.$/,
                `${typed}After.`,
              ),
            );
          });
        }
});
