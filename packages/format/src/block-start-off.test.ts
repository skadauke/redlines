// A block's type changed with Track Changes off where a pending change or a comment starts the
// block's text (#1601, rows `type-at-start` and `type-at-start-own`): the mark stays where it is,
// the new syntax goes in front of its opener, and the carrier after the opener is written as the
// new type has it (format §3.3). Every order of deciding the marks reads as its newest view does,
// to micromark, and each view is the view before with the block's type changed.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { EditError } from './errors.ts';
import type { BlockType } from './format-ops.ts';
import { trackedFormat, untrackedFormat, untrackedWhat } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, expectBlocksAs } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import type { Person } from './types.ts';
import { newestView, originalView } from './views.ts';

const block = (to: BlockType) => ({ kind: 'block', to }) as const;
const TYPES: BlockType[] = ['p', 'h1', 'ul', 'ol', 'task', 'quote'];

/** The message of the refusal, or undefined where `run` is written. */
const refusal = (run: () => unknown): string | undefined => {
  try {
    run();
  } catch (error) {
    if (error instanceof EditError) return error.message;
    throw error;
  }
  return undefined;
};

/** The block at `word` changed to `to` with Track Changes off. */
function off(text: string, word: string, to: BlockType): string {
  const at = text.indexOf(word);
  return applyChanges(
    text,
    untrackedFormat(text, { from: at, to: at }, block(to), { author: ada }),
  );
}

const typed = (doc: string, at: number, insert: string, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, context(by, [id])));
const cut = (doc: string, from: number, to: number, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from, to, insert: '' }, context(by, [id])));

/** The marks that can start a block's text, each made by the library at `at`, where `Text` starts. */
const MARKS: [string, (doc: string, at: number) => string][] = [
  ["another person's insertion", (doc, at) => typed(doc, at, 'New ', bo, 'k3x9')],
  ['your own insertion', (doc, at) => typed(doc, at, 'New ', ada, 'k3x9')],
  ["another person's deletion", (doc, at) => cut(doc, at, at + 5, bo, 'k3x9')],
  ['your own deletion', (doc, at) => cut(doc, at, at + 5, ada, 'k3x9')],
  [
    "another person's replacement",
    (doc, at) =>
      applyChanges(
        doc,
        trackedEdit(doc, { from: at, to: at + 4, insert: 'Words' }, context(bo, ['k3x9'])),
      ),
  ],
  [
    'a comment',
    (doc, at) =>
      applyChanges(
        doc,
        addComment(doc, { from: at, to: at + 4 }, 'Hm', context(bo, ['k3x9'])).changes,
      ),
  ],
  [
    "another person's format change",
    (doc, at) =>
      applyChanges(
        doc,
        trackedFormat(
          doc,
          { from: at, to: at + 4 },
          { kind: 'inline', format: 'bold', on: true },
          context(bo, ['k3x9']),
        ).changes,
      ),
  ],
  [
    'your own format change',
    (doc, at) =>
      applyChanges(
        doc,
        trackedFormat(
          doc,
          { from: at, to: at + 4 },
          { kind: 'inline', format: 'bold', on: true },
          context(ada, ['k3x9']),
        ).changes,
      ),
  ],
  [
    'a deletion and an insertion',
    (doc, at) => {
      const deleted = cut(doc, at, at + 5, bo, 'k3x9');
      return typed(deleted, deleted.indexOf('here'), 'New ', ada, 'm7w2');
    },
  ],
  [
    'a comment and an insertion',
    (doc, at) => {
      const commented = applyChanges(
        doc,
        addComment(doc, { from: at, to: at + 4 }, 'Hm', context(bo, ['k3x9'])).changes,
      );
      return typed(commented, commented.indexOf('Text'), 'New ', ada, 'm7w2');
    },
  ],
  [
    'an insertion with a comment on it',
    (doc, at) => {
      const inserted = typed(doc, at, 'New ', bo, 'k3x9');
      const from = inserted.indexOf('New');
      return applyChanges(
        inserted,
        addComment(inserted, { from, to: inserted.indexOf('here') }, 'Hm', context(bo, ['m7w2']))
          .changes,
      );
    },
  ],
];

/** The blocks whose text a mark's opener stands in front of, on a line of its own. */
const BLOCKS: [string, string][] = [
  ['a paragraph', 'Text here.\n\nAfter.\n'],
  ['a paragraph of two lines', 'Text here\nand more.\n\nAfter.\n'],
  ['the first item of a list', '- Text here.\n- two\n'],
  ['an item in the middle of a list', '- one\n- Text here.\n- three\n'],
  ['an item of two lines', '- Text here\n  and more.\n- two\n'],
  ['a nested item', '- one\n  - Text here.\n- three\n'],
  ['a numbered item', '1. Text here.\n1. two\n'],
  ['a task', '- [ ] Text here.\n- [ ] two\n'],
  ['a heading', '### Text here.\n\nAfter.\n'],
  ['an item of a loose list', '- one\n\n- Text here.\n\n- three\n'],
  ['a numbered item of a loose list', '1. one\n\n1. Text here.\n\n1. three\n'],
  ['a task of a loose list', '- [ ] one\n\n- [ ] Text here.\n\n- [ ] three\n'],
  ['a numbered item before one numbered on', '1. one\n2. Text here.\n3. three\n'],
  ['a quote', '> Text here.\n\nAfter.\n'],
  ['a quote of two lines', '> Text here\n> and more.\n\nAfter.\n'],
];

/** A tracked write that is refused in words the editor asks about ("… Make the edit without
 * tracking?"), with no mark folded into a replacement. */
function expectAsked(write: () => unknown): void {
  let message = '';
  try {
    write();
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    message = error.message;
  }
  expect(untrackedWhat(message), message).toBeDefined();
}

describe("a block's type where a mark starts its text, with Track Changes off (#1601)", () => {
  it('changes exactly where the block without the mark changes, and reads alike in every order', () => {
    let written = 0;
    /** Where the block with the mark is refused and the block without it changes. */
    const held: string[] = [];
    for (const [what, base] of BLOCKS) {
      for (const [mark, make] of MARKS) {
        const before = make(base, base.indexOf('Text'));
        // The opener is alone after the block's syntax, with its carrier after it; in a heading
        // it stands in the line.
        if (!base.startsWith('#')) expect(bodyOf(before), `${what}, ${mark}`).toMatch(/-->\r?\n/);
        const newest = newestView(before).text;
        const original = originalView(before).text;
        for (const to of TYPES) {
          const label = `${what}, ${mark}, to ${to}: ${JSON.stringify(bodyOf(before))}`;
          // The mark changes nothing about whether the block can change: the reason is the
          // block's own, as it reads with the mark accepted.
          const plain = refusal(() => off(newest, 'here', to));
          const marked = refusal(() => off(before, 'here', to));
          if (marked !== plain) {
            expect(plain, label).toBeUndefined();
            held.push(`${what}, ${mark}, to ${to}: ${marked}`);
            continue;
          }
          if (plain !== undefined) continue;
          const after = off(before, 'here', to);
          if (after === before) {
            expect(off(newest, 'here', to), label).toBe(newest);
            continue;
          }
          written++;
          // No marker is touched, and none is left where a reader would take it for text.
          expect(parse(after).warnings, label).toEqual([]);
          expect(
            parse(after).marks.map((m) => m.id),
            label,
          ).toEqual(parse(before).marks.map((m) => m.id));
          expectSound(label, after);
          // Each view is the view before, with the block changed.
          expect(newestView(after).text, label).toBe(off(newest, 'here', to));
          expectBlocksAs(label, newestView(after).text, newest, block(to), 1);
          // The word the caret is in may be gone from the original (a deleted `Text `), never `here`.
          expect(originalView(after).text, label).toBe(off(original, 'here', to));
        }
      }
    }
    // Before the change all but the heading's were refused.
    expect(written).toBeGreaterThan(450);
    // In a loose list an item's lines are paragraphs, and the line of a second opener under a
    // task's box ends the box's paragraph: the openers are written on the box's line there. Where
    // the last of them is a comment's, deleting the comment would take the line break from the
    // opener before it, so that one is refused, with what to do.
    expect(held).toEqual([
      "an item of a loose list, an insertion with a comment on it, to task: This formatting can't be written next to these pending changes: deciding them could leave stray syntax. Accept or reject them first.",
    ]);
  }, 60_000);

  it("writes a task's openers on the line of its box in a loose list, where a line of their own reads otherwise", () => {
    // Review of #1949: `- [ ] <!--del …-->⏎  <!--ins …-->⏎  New here.` in a loose list is read as
    // two paragraphs, `[ ]` and the text, where the view shows one.
    let doc = cut('- one\n\n- Text here.\n\n- three\n', 9, 14, bo, 'k3x9');
    doc = typed(doc, doc.indexOf('here'), 'New ', ada, 'm7w2');
    expect(bodyOf(doc)).toBe(
      '- one\n\n- <!--del k3x9 Text -->\n  <!--ins m7w2-->\n  New <!--/m7w2-->here.\n\n- three',
    );
    const task = off(doc, 'here', 'task');
    expect(bodyOf(task)).toBe(
      '- one\n\n- [ ] <!--del k3x9 Text --><!--ins m7w2-->\n  New <!--/m7w2-->here.\n\n- three',
    );
    expectSound('loose, stacked, to task', task);
    expect(parse(task).warnings).toEqual([]);
    expect(newestView(task).text).toBe('- one\n\n- [ ] New here.\n\n- three\n');
    expect(originalView(task).text).toBe('- one\n\n- [ ] Text here.\n\n- three\n');
    // Back to a bullet from that form, each opener on a line of its own again; and to other types.
    expect(off(task, 'here', 'ul')).toBe(doc);
    for (const to of ['ol', 'p', 'h2', 'quote'] as const)
      expectSound(`loose task on the box's line, to ${to}`, off(task, 'here', to));
    // Any other type of list, and a heading, keep each opener on a line of its own.
    for (const to of ['ol', 'h2'] as const)
      expectSound(`loose, stacked, to ${to}`, off(doc, 'here', to));
    // So does the same item in a tight list, whose lines are no paragraphs.
    const tight = doc.replace('- one\n\n', '- one\n').replace('here.\n\n- three', 'here.\n- three');
    const tightTask = off(tight, 'here', 'task');
    expect(bodyOf(tightTask)).toBe(
      '- one\n- [ ] <!--del k3x9 Text -->\n  <!--ins m7w2-->\n  New <!--/m7w2-->here.\n- three',
    );
    expectSound('tight, stacked, to task', tightTask);
    // With Track Changes on the list's replacement would take your own insertion into its old
    // text, and rejecting it alone would lose it (C3 of #1899's sweep): refused, and the editor
    // asks to make it without tracking, which writes the form above.
    const at = doc.indexOf('here');
    expectAsked(() =>
      trackedFormat(doc, { from: at, to: at }, block('task'), context(ada, ['p4q8'])),
    );
  });

  it('reads a heading under two openers as the heading it is, tracked too', () => {
    // One marker was read past and the second taken for a line that starts a block of its own:
    // "a line of it would start a block of its own", for a heading that changes without them.
    let doc = cut('# Text here.\n\nAfter.\n', 2, 7, bo, 'k3x9');
    doc = typed(doc, doc.indexOf('here'), 'New ', ada, 'm7w2');
    expect(bodyOf(doc)).toBe(
      '# <!--del k3x9 Text --><!--ins m7w2-->New <!--/m7w2-->here.\n\nAfter.',
    );
    expect(bodyOf(off(doc, 'here', 'ul'))).toBe(
      '- <!--del k3x9 Text -->\n  <!--ins m7w2-->\n  New <!--/m7w2-->here.\n\nAfter.',
    );
    // Tracked, a replacement would take your own insertion in (C3 of #1899's sweep): a change of
    // type is written where its fine form is, else asked about.
    const at = doc.indexOf('here');
    for (const to of ['p', 'ul', 'ol', 'task', 'quote', 'h2'] as const) {
      let tracked: string;
      try {
        tracked = applyChanges(
          doc,
          trackedFormat(doc, { from: at, to: at }, block(to), context(ada, ['p4q8'])).changes,
        );
      } catch (error) {
        expect(error, to).toBeInstanceOf(EditError);
        expect(untrackedWhat((error as Error).message), to).toBeDefined();
        continue;
      }
      expectSound(`a heading under two openers, tracked, to ${to}`, tracked);
      expect(
        parse(tracked).marks.map((mark) => mark.id),
        to,
      ).toEqual(expect.arrayContaining(['k3x9', 'm7w2']));
      expect(newestView(tracked).text, to).toBe(off(newestView(doc).text, 'here', to));
    }
  });

  it('writes the carrier as the new type has it', () => {
    const para = typed('Text here.\n\nAfter.\n', 0, 'New ', bo, 'k3x9');
    expect(bodyOf(para)).toBe('<!--ins k3x9-->\n\nNew <!--/k3x9-->Text here.\n\nAfter.');
    expect(bodyOf(off(para, 'here', 'h2'))).toBe(
      '## <!--ins k3x9-->New <!--/k3x9-->Text here.\n\nAfter.',
    );
    expect(bodyOf(off(para, 'here', 'ul'))).toBe(
      '- <!--ins k3x9-->\n  New <!--/k3x9-->Text here.\n\nAfter.',
    );
    expect(bodyOf(off(para, 'here', 'ol'))).toBe(
      '1. <!--ins k3x9-->\n   New <!--/k3x9-->Text here.\n\nAfter.',
    );
    expect(bodyOf(off(para, 'here', 'task'))).toBe(
      '- [ ] <!--ins k3x9-->\n  New <!--/k3x9-->Text here.\n\nAfter.',
    );
    expect(bodyOf(off(para, 'here', 'quote'))).toBe(
      '> <!--ins k3x9-->\n>\n> New <!--/k3x9-->Text here.\n\nAfter.',
    );
    // And back: an item, a quote and a heading to a paragraph.
    for (const to of ['ul', 'quote', 'h2'] as const) {
      expect(off(off(para, 'here', to), 'here', 'p'), to).toBe(para);
    }
  });

  it("gives the text of an item in the middle of a list the new marker's column", () => {
    // Typed over the bullet, `1. ` left the text two columns in, under a marker of three: the
    // text was no part of the item to a Markdown reader.
    const list = typed('- one\n- Text here.\n- three\n', 8, 'New ', bo, 'k3x9');
    expect(bodyOf(off(list, 'here', 'ol'))).toBe(
      '- one\n1. <!--ins k3x9-->\n   New <!--/k3x9-->Text here.\n- three',
    );
    const nested = typed('- one\n  - Text here.\n- three\n', 10, 'New ', bo, 'k3x9');
    expect(bodyOf(off(nested, 'here', 'ol'))).toBe(
      '- one\n  1. <!--ins k3x9-->\n     New <!--/k3x9-->Text here.\n- three',
    );
    const numbered = typed('1. one\n1. Text here.\n1. three\n', 10, 'New ', bo, 'k3x9');
    expect(bodyOf(off(numbered, 'here', 'ul'))).toBe(
      '1. one\n- <!--ins k3x9-->\n  New <!--/k3x9-->Text here.\n1. three',
    );
  });

  it('keeps the line endings of the file', () => {
    const para = typed('Text here.\r\n\r\nAfter.\r\n', 0, 'New ', bo, 'k3x9');
    expect(bodyOf(para)).toContain('<!--ins k3x9-->\r\n\r\nNew ');
    const quote = off(para, 'here', 'quote');
    expect(bodyOf(quote)).toContain('> <!--ins k3x9-->\r\n>\r\n> New <!--/k3x9-->Text here.\r\n');
    expect(bodyOf(off(quote, 'here', 'ol'))).toContain(
      '1. <!--ins k3x9-->\r\n   New <!--/k3x9-->Text here.\r\n',
    );
    expect(off(quote, 'here', 'p')).toBe(para);
  });

  it('changes every block of a selection, the ones a mark starts among them', () => {
    let doc = typed('One here.\n\nTwo there.\n\nThree.\n', 11, 'New ', bo, 'k3x9');
    doc = cut(doc, 0, 4, bo, 'm7w2');
    const body = bodyOf(doc);
    expect(body).toBe(
      '<!--del m7w2 One -->\n\nhere.\n\n<!--ins k3x9-->\n\nNew <!--/k3x9-->Two there.\n\nThree.',
    );
    const range = { from: doc.indexOf('here'), to: doc.indexOf('Three') + 2 };
    const after = applyChanges(doc, untrackedFormat(doc, range, block('ul'), { author: ada }));
    expect(bodyOf(after)).toBe(
      '- <!--del m7w2 One -->\n  here.\n\n- <!--ins k3x9-->\n  New <!--/k3x9-->Two there.\n\n- Three.',
    );
    expectSound('three paragraphs to a list', after);
  });

  it('still refuses a block that a pending change holds whole, or whose type is pending', () => {
    // An inserted heading's syntax is the insertion's: the block is no paragraph to change.
    const heading = typed('Text here.\n\nAfter.\n', 0, '# ', bo, 'k3x9');
    expect(bodyOf(heading)).toBe('<!--ins k3x9-->\n\n# <!--/k3x9-->Text here.\n\nAfter.');
    expect(refusal(() => off(heading, 'here', 'quote'))).toMatch(/starts this block/);
    // Another person's pending change of the block's type is decided first.
    const at = 'Text here.\n\nAfter.\n'.indexOf('here');
    const pending = applyChanges(
      'Text here.\n\nAfter.\n',
      trackedFormat(
        'Text here.\n\nAfter.\n',
        { from: at, to: at },
        block('h2'),
        context(bo, ['k3x9']),
      ).changes,
    );
    expect(refusal(() => off(pending, 'here', 'quote'))).toMatch(/starts this block/);
  });

  it('changes your own pending change of the type in place, as with Track Changes on', () => {
    // Row `type-own-first`: "Accept or reject your other change to this block first." before.
    for (const base of [
      'Text here.\n\nAfter.\n',
      '### Text here.\n\nAfter.\n',
      '> Text here.\n\nAfter.\n',
    ]) {
      const at = base.indexOf('here');
      const pending = applyChanges(
        base,
        trackedFormat(base, { from: at, to: at }, block('h2'), context(ada, ['k3x9'])).changes,
      );
      expect(parse(pending).marks.map((m) => m.id)).toEqual(['k3x9']);
      const here = pending.indexOf('here');
      for (const to of ['h1', 'ul', 'ol', 'task', 'quote', 'p', 'h3'] as const) {
        const label = `${JSON.stringify(bodyOf(pending))} to ${to}`;
        const tracked = refusal(() =>
          trackedFormat(pending, { from: here, to: here }, block(to), context(ada, [])),
        );
        if (tracked !== undefined) continue;
        const after = off(pending, 'here', to);
        // The same bytes as with Track Changes on: one change, with the first old type.
        expect(after, label).toBe(
          applyChanges(
            pending,
            trackedFormat(pending, { from: here, to: here }, block(to), context(ada, [])).changes,
          ),
        );
        expectSound(label, after);
        const old = base.startsWith('#') ? 'h3' : base.startsWith('>') ? 'quote' : 'p';
        // Back to the type it had, the change goes; otherwise it is still the one change.
        expect(
          parse(after).marks.map((m) => m.id),
          label,
        ).toEqual(to === old ? [] : ['k3x9']);
        if (to === old) expect(after, label).toBe(base);
      }
    }
  });

  it('still asks for your own change first where the selection holds other blocks too', () => {
    const base = 'Text here.\n\nAfter.\n';
    const at = base.indexOf('here');
    const pending = applyChanges(
      base,
      trackedFormat(base, { from: at, to: at }, block('h2'), context(ada, ['k3x9'])).changes,
    );
    const range = { from: pending.indexOf('here'), to: pending.indexOf('After') + 2 };
    expect(refusal(() => untrackedFormat(pending, range, block('quote'), { author: ada }))).toBe(
      'Accept or reject your other change to this block first.',
    );
  });
});
