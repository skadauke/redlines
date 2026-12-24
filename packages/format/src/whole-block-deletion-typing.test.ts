// Text typed with Track Changes off at another person's deletion of a whole paragraph
// (`Before.⏎⏎<!--del cq29 pw-->⏎⏎After.`), whose opener's carrier takes the blank line after it
// (format §3.3): the text goes behind the opener and its carrier, at the start of the next
// paragraph's text, as the newest view has it (#2547). It went in front of the opener, and the blank
// line after it went: the letter joined the paragraph after, and rejecting the deletion brought
// `pw` back in that paragraph (`xpwAfter.`). A space was written twice; now white space typed
// there is left out, as at an item's text (§3.2).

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
        for (const typed of ['x', 'pq']) {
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

describe('white space typed at a deletion of a whole block, Track Changes off (#2547)', () => {
  const NESTED: [string, string][] = [
    ['a paragraph', '\n\nAfter.'],
    ['an item with a nested list', '\n\n- After.\n  - Nested.'],
    ['a task', '\n\n- [ ] After.'],
    ['a numbered item with a nested list', '\n\n1. After.\n   - Nested.'],
    ['an item in a quote with a nested list', '\n\n> - After.\n>   - Nested.'],
  ];
  for (const [what, after] of NESTED)
    for (const nl of ['\n', '\r\n'])
      for (const typed of [' ', '\t', '  '])
        it(`${what}${nl === '\r\n' ? ', CRLF' : ''}, ${JSON.stringify(typed)}: nothing is written`, () => {
          const text = file(`Before.\n\n${DEL}${after}`, { cq29: 'bo' }).replaceAll('\n', nl);
          const marker = text.indexOf(DEL);
          for (const at of [marker, marker + DEL.length]) {
            // (twice: a second space at the opener is left out as the first was)
            let written = text;
            for (let n = 0; n < 2; n++)
              written = applyChanges(
                written,
                untrackedEdit(written, { from: at, to: at, insert: typed }),
              );
            expect(written).toBe(text);
          }
        });
  it('text with white space in front: the white space is left out', () => {
    const text = file(`Before.\n\n${DEL}\n\n- After.\n  - Nested.`, { cq29: 'bo' });
    const at = text.indexOf(DEL);
    const written = applyChanges(text, untrackedEdit(text, { from: at, to: at, insert: ' x' }));
    expect(bodyOf(written).trimEnd()).toBe(`Before.\n\n${DEL}\n\n- xAfter.\n  - Nested.`);
  });
});

// In front of other block syntax the letter is not placed at the block's text: the old write stands,
// which joins the block to the deletion (#2565). These rows are what #2565 is to write, the letter as
// a paragraph of its own.
describe('a letter at a deletion of a whole block before other block syntax (#2565)', () => {
  for (const [what, block] of [
    ['a callout', '> [!NOTE]\n> After.'],
    ['a footnote', '[^1]: After.'],
    ['a link definition', '[a]: https://example.org'],
    ['math', '$$\nx\n$$'],
    ['a div', '::: note\nAfter.\n:::'],
  ] as const)
    it.fails(`${what} (#2565)`, () => {
      const text = file(`Before.\n\n${DEL}\n\n${block}`, { cq29: 'bo' });
      const at = text.indexOf(DEL) + DEL.length;
      const written = applyChanges(text, untrackedEdit(text, { from: at, to: at, insert: 'x' }));
      expect(bodyOf(written).trimEnd()).toBe(`Before.\n\n${DEL}\n\nx\n\n${block}`);
    });
  // Not into the block's syntax, at any rate.
  for (const block of [
    '> [!NOTE]\n> After.',
    '[^1]: After.',
    '[a]: https://example.org',
    '$$\nx\n$$',
    '::: note\nAfter.\n:::',
  ])
    it(`not into ${JSON.stringify(block.split('\n')[0])}`, () => {
      const text = file(`Before.\n\n${DEL}\n\n${block}`, { cq29: 'bo' });
      const at = text.indexOf(DEL) + DEL.length;
      const written = applyChanges(text, untrackedEdit(text, { from: at, to: at, insert: 'x' }));
      expect(bodyOf(written)).not.toContain(`\n\nx${block}`);
      expect(bodyOf(written)).not.toMatch(/> x\[!NOTE\]/);
    });
});
