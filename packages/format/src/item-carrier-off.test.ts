// A list item whose text a pending change or a comment starts, edited at its marker with Track
// Changes off (#1948): the mark's opener stands alone after the marker, and the text is on the next
// line at the marker's column (format §3.3). When the marker is typed over, or text is typed in
// front of the opener, that column moves, and the line of the text moves with it, wherever the
// item stands in its list. Every order of deciding the marks reads as its newest view does, to
// micromark.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context } from './test-helpers.ts';
import { untrackedFormat } from './formatting.ts';
import { trackedEdit } from './track.ts';
import type { Person, TextChange } from './types.ts';
import { untrackedEdit } from './untracked.ts';
import { parse } from './parse.ts';
import { newestView } from './views.ts';

const typed = (doc: string, at: number, insert: string, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, context(by, [id])));
const cut = (doc: string, from: number, to: number, by: Person, id: string) =>
  applyChanges(doc, trackedEdit(doc, { from, to, insert: '' }, context(by, [id])));

/** The edit made with Track Changes off, by Ada. */
const off = (doc: string, edit: TextChange) =>
  applyChanges(doc, untrackedEdit(doc, edit, { author: ada }));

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

/** The marks that start an item's text, each made by the library at `at`, where `Text` starts. */
const MARKS: [string, (doc: string, at: number) => string][] = [
  ["another person's insertion", (doc, at) => typed(doc, at, 'New ', bo, 'k3x9')],
  ['your own insertion', (doc, at) => typed(doc, at, 'New ', ada, 'k3x9')],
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

/** Lists with the item `Text here.`, by where the item stands. */
const LISTS: [string, string][] = [
  ['the first item', '- Text here.\n- two\n'],
  ['a middle item', '- one\n- Text here.\n- three\n'],
  ['the last item', '- one\n- Text here.\n'],
  ['a middle numbered item', '1. one\n2. Text here.\n3. three\n'],
  ['a nested item', '- one\n  - Text here.\n- three\n'],
  ['an item of two lines', '- one\n- Text here.\n  More.\n- three\n'],
  ['an item in a quote', '> - one\n> - Text here.\n> - three\n'],
  ['a middle task', '- [ ] one\n- [ ] Text here.\n- [ ] three\n'],
  ['the first task', '- [ ] Text here.\n- [ ] two\n'],
  ['an item of a loose list', '- one\n\n- Text here.\n\n- three\n'],
  ['a task of a loose list', '- [ ] one\n\n- [ ] Text here.\n\n- [ ] three\n'],
  ['an item under a paragraph', 'Para.\n- Text here.\n- two\n'],
  ['a wide numbered item under a bullet', '- one\n10. Text here.\n- three\n'],
];

/** The list marker of the line the first marker is on: where it starts, and its length with the
 * white space after it. */
function markerOf(doc: string): { at: number; length: number } {
  const line = doc.lastIndexOf('\n', doc.indexOf('<!--')) + 1;
  const found = /^([ >]*)((?:[-*+]|\d+[.)]) +)/.exec(doc.slice(line))!;
  return { at: line + found[1]!.length, length: found[2]!.length };
}

/** Where the text under the first opener's line starts. */
const textStart = (doc: string) =>
  doc.indexOf('\n', doc.indexOf('<!--')) +
  1 +
  /^[ >]*/.exec(doc.slice(doc.indexOf('\n', doc.indexOf('<!--')) + 1))![0].length;

/** The edits at an item's marker, each for a document whose first marker starts the item's text. */
const EDITS: [string, (doc: string) => TextChange][] = [
  [
    '`1. ` over the marker',
    (doc) => {
      const marker = markerOf(doc);
      return { from: marker.at, to: marker.at + marker.length, insert: '1. ' };
    },
  ],
  [
    '`10. ` over the marker',
    (doc) => {
      const marker = markerOf(doc);
      return { from: marker.at, to: marker.at + marker.length, insert: '10. ' };
    },
  ],
  [
    '`- ` over the marker',
    (doc) => {
      const marker = markerOf(doc);
      return { from: marker.at, to: marker.at + marker.length, insert: '- ' };
    },
  ],
  [
    '`- ` in front of the opener',
    (doc) => ({ from: doc.indexOf('<!--'), to: doc.indexOf('<!--'), insert: '- ' }),
  ],
  [
    'a space in front of the opener',
    (doc) => ({ from: doc.indexOf('<!--'), to: doc.indexOf('<!--'), insert: ' ' }),
  ],
  [
    'a space at the start of the text',
    (doc) => ({ from: textStart(doc), to: textStart(doc), insert: ' ' }),
  ],
];

describe('a list item that a mark starts, edited at its marker with Track Changes off (#1948)', () => {
  it("writes the text at the new marker's column in a middle item, as in the first", () => {
    const middle = typed('- one\n- Text here.\n- three\n', 8, 'New ', bo, 'k3x9');
    expect(bodyOf(middle)).toBe('- one\n- <!--ins k3x9-->\n  New <!--/k3x9-->Text here.\n- three');
    // The text stayed at the bullet's column, outside the numbered item: an empty item and a
    // paragraph to a Markdown reader.
    const numbered = off(middle, { from: 6, to: 8, insert: '1. ' });
    expect(bodyOf(numbered)).toBe(
      '- one\n1. <!--ins k3x9-->\n   New <!--/k3x9-->Text here.\n- three',
    );
    expectSound('a middle item, numbered', numbered);

    const first = typed('- Text here.\n- two\n', 2, 'New ', bo, 'k3x9');
    expect(bodyOf(off(first, { from: 0, to: 2, insert: '1. ' }))).toBe(
      '1. <!--ins k3x9-->\n   New <!--/k3x9-->Text here.\n- two',
    );
  });

  it('writes it for a nested item, an item in a quote and a wide number', () => {
    const nested = typed('- one\n  - Text here.\n- three\n', 10, 'New ', bo, 'k3x9');
    const numbered = off(nested, { from: 8, to: 10, insert: '1. ' });
    expect(bodyOf(numbered)).toBe(
      '- one\n  1. <!--ins k3x9-->\n     New <!--/k3x9-->Text here.\n- three',
    );
    expectSound('a nested item, numbered', numbered);

    const quoted = typed('> - one\n> - Text here.\n> - three\n', 12, 'New ', bo, 'k3x9');
    const wide = off(quoted, { from: 10, to: 12, insert: '10. ' });
    expect(bodyOf(wide)).toBe(
      '> - one\n> 10. <!--ins k3x9-->\n>     New <!--/k3x9-->Text here.\n> - three',
    );
    expectSound('an item in a quote, numbered wide', wide);
  });

  it('writes it where a bullet is typed in front of the opener', () => {
    const middle = typed('- one\n- Text here.\n- three\n', 8, 'New ', bo, 'k3x9');
    const deeper = off(middle, { from: 8, to: 8, insert: '- ' });
    expect(bodyOf(deeper)).toBe(
      '- one\n- - <!--ins k3x9-->\n    New <!--/k3x9-->Text here.\n- three',
    );
    expectSound('a bullet in front of the opener', deeper);
  });

  it('leaves out a space typed at the start of the text where a mark starts it', () => {
    const task = typed('- [ ] one\n- [ ] Text here.\n- [ ] three\n', 16, 'New ', bo, 'k3x9');
    expect(bodyOf(task)).toBe(
      '- [ ] one\n- [ ] <!--ins k3x9-->\n  New <!--/k3x9-->Text here.\n- [ ] three',
    );
    const item = typed('- one\n- Text here.\n- three\n', 8, 'New ', bo, 'k3x9');
    // In front of the opener, and at the start of the text under it: no view shows the space
    // (format §3.2). In the file it stood on the marker's line, apart from the text: after a box
    // it was read as no text, and after a bullet it moved the item's column.
    for (const doc of [task, item]) {
      for (const at of [doc.indexOf('<!--'), doc.indexOf('New')]) {
        for (const insert of [' ', '  ', ' \t']) {
          expect(untrackedEdit(doc, { from: at, to: at, insert }, { author: ada })).toEqual([]);
        }
      }
    }
    // And in front of the openers of a task in a loose list, which stand on the line of its box.
    const boxed =
      '- one\n\n- [ ] <!--del k3x9 Text --><!--ins m7w2-->\n  New <!--/m7w2-->here.\n\n- three\n';
    const loose = cut('- one\n\n- [ ] Text here.\n\n- three\n', 13, 18, bo, 'k3x9');
    const two = typed(loose, loose.indexOf('here'), 'New ', ada, 'm7w2');
    const onBoxLine = two.replace('-->\n  <!--ins', '--><!--ins');
    expect(bodyOf(onBoxLine) + '\n').toBe(boxed);
    expectSound('a task with its openers on the line of its box', onBoxLine);
    for (const at of [onBoxLine.indexOf('<!--'), onBoxLine.indexOf('New')]) {
      expect(untrackedEdit(onBoxLine, { from: at, to: at, insert: ' ' }, { author: ada })).toEqual(
        [],
      );
    }
    // A word typed there is text: the opener no longer starts the item's text.
    const at = task.indexOf('<!--');
    const worded = off(task, { from: at, to: at, insert: 'A ' });
    expect(bodyOf(worded)).toBe(
      '- [ ] one\n- [ ] A <!--ins k3x9-->New <!--/k3x9-->Text here.\n- [ ] three',
    );
    expectSound('a word after the box', worded);
    // A task with no mark keeps a space typed after its box, as before.
    expect(off('- [ ] Text here.\n', { from: 6, to: 6, insert: ' ' })).toBe('- [ ]  Text here.\n');
  });

  it('reads as its newest view in every order, wherever the item stands and whatever starts it', () => {
    let written = 0;
    const refused = new Map<string, number>();
    for (const [where, base] of LISTS) {
      for (const [mark, make] of MARKS) {
        const doc = make(base, base.indexOf('Text'));
        // A task of a loose list under two openers reads as two paragraphs as tracked typing
        // writes it, before any edit here (#1969).
        if (where === 'a task of a loose list' && mark === 'a deletion and an insertion') continue;
        // The opener is alone after the item's marker, with its carrier after it.
        expect(bodyOf(doc), `${where}, ${mark}`).toMatch(/-->\r?\n/);
        for (const [what, edit] of EDITS) {
          const label = `${where}, ${mark}, ${what}`;
          let after: string;
          try {
            after = off(doc, edit(doc));
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            refused.set(error.message, (refused.get(error.message) ?? 0) + 1);
            continue;
          }
          written++;
          expectSound(label, after);
          // A space changes no view; any other edit is the same edit of the newest view, which
          // has the item's marker where the file has it.
          const change = edit(doc);
          const view = newestView(doc).text;
          expect(newestView(after).text, label).toBe(
            change.insert.trim() === '' ? view : applyChanges(view, [change]),
          );
        }
      }
    }
    expect(written).toBeGreaterThan(350);
    // What is refused says what to do, and none of it is new: a number other than 1 under a line
    // of text starts no list, so the opener would stand in a line of the paragraph above.
    for (const message of refused.keys()) expect(message).toMatch(/Accept or reject|Track Changes/);
  }, 60_000);

  it('keeps the carrier of an item that is emptied under a line of text (#1509)', () => {
    // The first item of a list right under a paragraph can't be empty in Markdown: the opener of
    // its deleted text keeps the line break after it, with the next item's line after that.
    const doc = cut('Para.\n- Text here.\n- two\n', 8, 18, bo, 'k3x9');
    const before = bodyOf(doc);
    const edited = off(doc, {
      from: doc.indexOf('two'),
      to: doc.indexOf('two') + 3,
      insert: 'deux',
    });
    expect(bodyOf(edited)).toBe(before.replace('two', 'deux'));
    expect(refusal(() => off(doc, { from: 0, to: 4, insert: 'Text' }))).toBeUndefined();
  });
});

/**
 * The loose task whose text Bo's deletion and Ada's insertion start, made from a loose bulleted
 * list with Track Changes off: the two openers stand one after the other on the box's line, with
 * the carrier after the last (format §2.6), since an opener's line under the box would end the
 * box's paragraph. What is written later keeps them so (#1993's review).
 */
describe("the openers on a loose task's box line, after later edits (#1993)", () => {
  const CHAINED =
    '- one\n\n- [ ] <!--del k3x9 Text --><!--ins m7w2-->\n  New <!--/m7w2-->here.\n\n- three';
  const chained = (() => {
    const base = '- one\n\n- Text here.\n\n- three\n';
    const deleted = cut(base, 9, 14, bo, 'k3x9');
    const both = typed(deleted, deleted.indexOf('here'), 'New ', ada, 'm7w2');
    const at = both.indexOf('here');
    return applyChanges(
      both,
      untrackedFormat(both, { from: at, to: at }, { kind: 'block', to: 'task' }, { author: ada }),
    );
  })();
  const decide = (doc: string, how: typeof accept, id: string) => applyChanges(doc, how(doc, id));
  const box = (doc: string) => doc.indexOf('[ ] ') + 4;

  it('is the form the change of type writes', () => {
    expect(bodyOf(chained)).toBe(CHAINED);
    expectSound('chained', chained);
  });

  it('keeps the openers on the box line when a letter typed in front of them is rejected', () => {
    const typedZ = typed(chained, box(chained), 'Z', ada, 'p9q8');
    expectSound('a letter typed', typedZ);
    const rejected = decide(typedZ, reject, 'p9q8');
    expect(bodyOf(rejected)).toBe(CHAINED);
    expectSound('rejected', rejected);
    const accepted = decide(typedZ, accept, 'p9q8');
    expect(bodyOf(accepted)).toBe(
      '- one\n\n- [ ] Z<!--del k3x9 Text --><!--ins m7w2-->New <!--/m7w2-->here.\n\n- three',
    );
    expectSound('accepted', accepted);
  });

  it('keeps them there when a letter typed at the text start is accepted or rejected', () => {
    const at = chained.indexOf('New');
    const typedZ = typed(chained, at, 'Z', ada, 'p9q8');
    expectSound('a letter typed', typedZ);
    for (const how of [accept, reject]) {
      const decided = decide(typedZ, how, 'm7w2');
      expect(bodyOf(decided)).toMatch(/^- one\n\n- \[ \] <!--del k3x9 Text -->\n {2}/);
      expectSound(how.name, decided);
    }
  });

  it("keeps a deletion's opener on the box line when Ada's insertion before it is rejected", () => {
    const at = chained.indexOf('here');
    const deleted = cut(chained, at, at + 1, ada, 'p9q8');
    expectSound('h deleted', deleted);
    const rejected = decide(deleted, reject, 'm7w2');
    expect(bodyOf(rejected)).toBe(
      '- one\n\n- [ ] <!--del k3x9 Text --><!--del p9q8 h-->\n  ere.\n\n- three',
    );
    expectSound('rejected', rejected);
  });

  it('leaves out a space typed at the text start, with Track Changes on and off', () => {
    const at = chained.indexOf('New');
    expect(trackedEdit(chained, { from: at, to: at, insert: ' ' }, context(ada, ['p9q8']))).toEqual(
      [],
    );
    expect(untrackedEdit(chained, { from: at, to: at, insert: ' ' }, { author: ada })).toEqual([]);
  });
});

describe("a bullet typed after a task's box (#1980)", () => {
  it('is text of the task: the opener after it stands in the line, with no carrier', () => {
    const base = '- [ ] one\n- [ ] Text here.\n- [ ] three\n';
    const at = base.indexOf('Text');
    const inserted = applyChanges(
      base,
      trackedEdit(base, { from: at, to: at, insert: 'New ' }, context(bo, ['k3x9'])),
    );
    const noted = applyChanges(
      base,
      addComment(base, { from: at, to: at + 4 }, 'Hm', context(bo, ['k3x9'])).changes,
    );
    for (const bullet of ['- ', '* ', '1. ']) {
      for (const [mark, doc, line] of [
        ['an insertion', inserted, `- [ ] ${bullet}<!--ins k3x9-->New <!--/k3x9-->Text here.`],
        ['a comment', noted, `- [ ] ${bullet}<!--cmt k3x9-->Text<!--/k3x9--> here.`],
      ] as const) {
        const label = `${bullet.trim()} in front of ${mark}`;
        const opener = doc.indexOf('<!--');
        const after = off(doc, { from: opener, to: opener, insert: bullet });
        expect(bodyOf(after).split('\n')[1], label).toBe(line);
        expectSound(label, after);
        // The scanner reads the same prefix: the opener has text in front of it, and no warning.
        expect(parse(after).warnings, label).toEqual([]);
      }
    }
  });
});
