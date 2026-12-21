// A task in a loose list whose text two marks start, one after the other, typed with Track Changes
// on (#1969). The second opener on a line of its own under the box would end the box's paragraph:
// it goes up to the box's line, after the first, as the block type commands write it (format §2.6).
import { describe, expect, it } from 'vitest';
import { addComment } from './comments.ts';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import type { Person } from './types.ts';
import { newestView } from './views.ts';

const typed = (doc: string, at: number, insert: string, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, context(by, [id])));
const cut = (doc: string, from: number, to: number, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from, to, insert: '' }, context(by, [id])));
const noted = (doc: string, from: number, to: number) =>
  applyChanges(doc, addComment(doc, { from, to }, 'Hm', context(bo, ['k3x9'])).changes);

/** The lists, each with `Text here.` in a task, and whether the list is loose. */
const LISTS: [string, string, boolean][] = [
  ['a bulleted list', '- one\n\n- [ ] Text here.\n\n- three\n', true],
  ['a numbered list', '1. one\n\n2. [ ] Text here.\n\n3. three\n', true],
  ['a list in a quote', '> - one\n>\n> - [ ] Text here.\n', true],
  ['a nested list', '- one\n\n  - [ ] two\n\n  - [ ] Text here.\n\n- three\n', true],
  ['the first item', '- [ ] Text here.\n\n- [ ] two\n', true],
  ['a tight list', '- one\n- [ ] Text here.\n- three\n', false],
];

/** Two marks that start the item's text, the second made after the first. */
const STACKS: [string, (doc: string) => string][] = [
  [
    "Bo's deletion, then Ada's insertion",
    (doc) => {
      const at = doc.indexOf('Text');
      const deleted = cut(doc, at, at + 5, bo, 'k3x9');
      return typed(deleted, deleted.indexOf('here'), 'New ', ada, 'm7w2');
    },
  ],
  [
    "Bo's comment, then Ada's insertion",
    (doc) => {
      const at = doc.indexOf('Text');
      const commented = noted(doc, at, at + 4);
      return typed(commented, commented.indexOf('Text'), 'New ', ada, 'm7w2');
    },
  ],
];

describe('a task whose text two marks start, typed (#1969)', () => {
  it('reads as its newest view in every order, loose or tight', () => {
    for (const [where, base, loose] of LISTS) {
      for (const [stack, make] of STACKS) {
        const label = `${where}, ${stack}`;
        const doc = make(base);
        expectSound(label, doc);
        expect(newestView(doc).text, label).toContain('New ');
        const body = bodyOf(doc);
        if (loose) {
          // Both openers on the box's line, and the second carries the line break.
          expect(body, label).toMatch(/\[ \] <!--[^\n]*?--><!--ins m7w2-->\r?\n/);
        } else {
          // In a tight list an opener's line ends no paragraph: one opener to a line, as before.
          expect(body, label).toMatch(/\[ \] <!--[^\n]*?-->\n {2}<!--ins m7w2-->\n/);
        }
      }
    }
  }, 60_000);

  it('writes the issue form so (#1969)', () => {
    const base = '- one\n\n- [ ] Text here.\n\n- three\n';
    const at = base.indexOf('Text');
    const deleted = cut(base, at, at + 5, bo, 'k3x9');
    const doc = typed(deleted, deleted.indexOf('here'), 'New ', ada, 'm7w2');
    expect(bodyOf(doc)).toBe(
      '- one\n\n- [ ] <!--del k3x9 Text --><!--ins m7w2-->\n  New <!--/m7w2-->here.\n\n- three',
    );
  });
});
