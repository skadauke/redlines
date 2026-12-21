// An item with no text in a list whose type changes (#1601, "An item with no text"): with Track
// Changes off its marker changes with the items around it, as typing the new marker over it does.
// Tracked, the marker has no text to hold the change: the list is replaced where a unit holds it,
// and otherwise the refusal stays for the editor to ask about.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import type { BlockType } from './format-ops.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context } from './test-helpers.ts';
import { addComment } from './comments.ts';
import { trackedEdit } from './track.ts';
import type { Person } from './types.ts';
import { newestView } from './views.ts';

const NOT_A_TYPE =
  "This block can't change type: Markdown writes it in a way a change couldn't give back. Change it in Plain.";

const block = (to: BlockType) => ({ kind: 'block', to }) as const;

/** All of the body selected and changed to `to` with Track Changes off. */
const off = (text: string, to: BlockType, from = 0, end = bodyOf(text).length) =>
  applyChanges(text, untrackedFormat(text, { from, to: end }, block(to), { author: ada }));

const tracked = (text: string, to: BlockType, from = 0, end = bodyOf(text).length) =>
  applyChanges(
    text,
    trackedFormat(text, { from, to: end }, block(to), context(ada, ['p4q8'])).changes,
  );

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

describe('an item with no text in a list that changes type (#1601)', () => {
  it('changes its marker with the list, with Track Changes off', () => {
    expect(off('- a\n- \n- c\n', 'ol')).toBe('1. a\n1. \n1. c\n');
    expect(off('1. a\n2. \n3. c\n', 'ul')).toBe('- a\n- \n- c\n');
    // A marker with no space after it gets one, as the new marker is written.
    expect(off('- a\n-\n- c\n', 'ol')).toBe('1. a\n1. \n1. c\n');
    // First, last, two together, after a blank line, `*` and `)`.
    expect(off('- \n- b\n', 'ol')).toBe('1. \n1. b\n');
    expect(off('- a\n- b\n- \n', 'ol')).toBe('1. a\n1. b\n1. \n');
    expect(off('- a\n- \n- \n- d\n', 'ol')).toBe('1. a\n1. \n1. \n1. d\n');
    expect(off('- a\n\n- \n\n- c\n', 'ol')).toBe('1. a\n\n1. \n\n1. c\n');
    expect(off('* a\n* \n* c\n', 'ol')).toBe('1. a\n1. \n1. c\n');
    expect(off('1) a\n2) \n3) c\n', 'ul')).toBe('- a\n- \n- c\n');
    // The empty item alone.
    expect(off('- a\n- \n- c\n', 'ol', 4, 5)).toBe('- a\n1. \n- c\n');
    for (const doc of ['- a\n- \n- c\n', '- \n- b\n', '- a\n\n- \n\n- c\n']) {
      expectSound(doc, off(doc, 'ol'));
    }
  });

  it("writes beside another person's pending change in the list", () => {
    const base = '- ab\n- \n- cd\n';
    const doc = applyChanges(
      base,
      trackedEdit(base, { from: 3, to: 4, insert: 'x' }, context(bo, ['k3x9'])),
    );
    const after = off(doc, 'ol');
    expect(bodyOf(after)).toBe('1. a<!--sub k3x9 b-->x<!--/k3x9-->\n1. \n1. cd');
    expectSound('beside a replacement', after);
  });

  it('stays refused where an empty item is no item, or no task', () => {
    // An empty `- [ ]` is no task box: micromark reads it as the text `[ ]`.
    expect(refusal(() => off('- a\n- \n- c\n', 'task'))).toBe(NOT_A_TYPE);
    // An empty item can't interrupt a paragraph: `- a⏎  - ` is a setext heading in the item.
    expect(refusal(() => off('- a\n  - \n  - c\n- d\n', 'ol', 6, 15))).toBe(NOT_A_TYPE);
    // Nor go to a paragraph, a heading or a quote: there is no text to be one.
    for (const to of ['p', 'h2', 'quote'] as const) {
      expect(
        refusal(() => off('- a\n- \n- c\n', to)),
        to,
      ).toBeDefined();
    }
  });

  it('is a replacement of the list tracked where a unit holds it, and refused where none does', () => {
    const alone = tracked('- a\n- \n- c\n', 'ol', 4, 5);
    expect(bodyOf(alone)).toBe('<!--sub p4q8 - a\\n- \\n- c-->\n- a\n1. \n- c<!--/p4q8-->');
    expectSound('the empty item alone, tracked', alone);
    expect(newestView(alone).text).toBe('- a\n1. \n- c\n');
    // The whole list: no unit holds the change, and the editor asks to make it without tracking.
    expect(refusal(() => tracked('- a\n- \n- c\n', 'ol'))).toBe(NOT_A_TYPE);
  });
});

const typed = (doc: string, at: number, insert: string, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, context(by, [id])));
const cut = (doc: string, from: number, to: number, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from, to, insert: '' }, context(by, [id])));

/** Marks that start an item's text, made at `at`, where `Text` starts. */
const MARKS: [string, (doc: string, at: number) => string][] = [
  ["another person's insertion", (doc, at) => typed(doc, at, 'New ', bo, 'k3x9')],
  ["another person's deletion", (doc, at) => cut(doc, at, at + 5, bo, 'k3x9')],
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
    'a deletion and an insertion',
    (doc, at) => {
      const deleted = cut(doc, at, at + 5, bo, 'k3x9');
      return typed(deleted, deleted.indexOf('here'), 'New ', ada, 'm7w2');
    },
  ],
];

const LISTS: [string, string][] = [
  ['the first item', '- Text here.\n- two\n'],
  ['a middle item', '- one\n- Text here.\n- three\n'],
  ['a numbered item', '1. one\n2. Text here.\n3. three\n'],
  ['a nested item', '- one\n  - Text here.\n- three\n'],
  ['an item of two lines', '- one\n- Text here.\n  More.\n- three\n'],
  ['an item in a quote', '> - one\n> - Text here.\n> - three\n'],
  ['a task', '- [ ] one\n- [ ] Text here.\n- [ ] three\n'],
];

describe('a list item that a mark starts, selected from its first line (#1601)', () => {
  it('changes as it does with the caret in its text, in every order alike', () => {
    let written = 0;
    for (const [where, base] of LISTS) {
      for (const [mark, make] of MARKS) {
        const doc = make(base, base.indexOf('Text'));
        const at = doc.indexOf('here');
        // The item's first line: the line of the first opener.
        const line = doc.lastIndexOf('\n', doc.indexOf('<!--')) + 1;
        for (const to of ['p', 'h2', 'ul', 'ol', 'task', 'quote'] as const) {
          const label = `${where}, ${mark}, to ${to}`;
          const caret = refusal(() => off(doc, to, at, at));
          for (const [from, end] of [
            [line, line],
            [line, at],
          ] as const) {
            const selected = refusal(() => off(doc, to, from, end));
            // Refused both ways (a selection from the line of a quote's item is refused for the
            // quote), or the same bytes.
            expect(selected === undefined, `${label}, ${from}..${end}`).toBe(caret === undefined);
            if (caret !== undefined) continue;
            expect(off(doc, to, from, end), `${label}, ${from}..${end}`).toBe(off(doc, to, at, at));
            written++;
          }
          if (caret === undefined) expectSound(label, off(doc, to, at, at));
        }
      }
    }
    expect(written).toBeGreaterThan(200);
  }, 60_000);

  it('changes the whole list, selected, where a mark starts an item', () => {
    const doc = typed('- one\n- Text here.\n- three\n', 8, 'New ', bo, 'k3x9');
    const after = off(doc, 'ol');
    expect(bodyOf(after)).toBe(
      '1. one\n1. <!--ins k3x9-->\n   New <!--/k3x9-->Text here.\n1. three',
    );
    expectSound('the whole list', after);
  });

  it('moves the carrier of a nested item with the item, where the marker above gets wider', () => {
    // The space that moves the line under the nested item is no typing: typed at the start of the
    // carrier, it would go after the opener, and the text would stand short of its item.
    const doc = typed('- one\n  - Text here.\n- three\n', 10, 'New ', bo, 'k3x9');
    for (const [from, to] of [
      [0, bodyOf(doc).length],
      [0, 3],
    ] as const) {
      const after = off(doc, 'ol', from, to);
      expect(bodyOf(after).split('\n').slice(0, 3)).toEqual([
        '1. one',
        '   - <!--ins k3x9-->',
        '     New <!--/k3x9-->Text here.',
      ]);
      expectSound(`${from}..${to}`, after);
    }
    const tracked4 = tracked(doc, 'ol', 0, 3);
    expectSound('tracked', tracked4);
  });

  it('keeps the box off a heading that a mark starts, whose underline is an empty item', () => {
    // `- a⏎  - ` is a heading in the item: a box in front of Bo's opener would put the carrier's
    // line break in the heading, which the newest view reads without it.
    const base = '- a\n  - \n  - c\n- d\n';
    const doc = applyChanges(
      base,
      trackedEdit(base, { from: 2, to: 3, insert: 'x' }, context(bo, ['k3x9'])),
    );
    for (const [from, to] of [
      [0, 0],
      [0, 3],
      [doc.indexOf('x<!--/'), doc.indexOf('x<!--/')],
    ] as const) {
      expect(
        refusal(() => off(doc, 'task', from, to)),
        `${from}..${to}`,
      ).toMatch(/^A pending change or a comment starts this block/);
    }
  });
});
