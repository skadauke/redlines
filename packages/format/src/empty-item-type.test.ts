// An item with no text in a list whose type changes (#1601, "An item with no text"): with Track
// Changes off its marker changes with the items around it, as typing the new marker over it does.
// Tracked, the marker has no text to hold the change: the list is replaced, whole, as a unit.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import type { BlockType } from './format-ops.ts';
import { fineFormat, trackedFormat, untrackedFormat, untrackedWhat } from './formatting.ts';
import { TAKES_IN } from './format-blocks.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { parse } from './parse.ts';
import { accept } from './decide.ts';
import { addComment } from './comments.ts';
import { addHighlight } from './highlights.ts';
import { trackedEdit } from './track.ts';
import type { Person } from './types.ts';
import { newestView } from './views.ts';

const NOT_A_TYPE =
  "This block can't change type: Markdown writes it in a way a change couldn't give back. Change it in Plain.";

/** Ids for the marks a widened change tries before the one it writes. */
const SPARE = ['m7w2', 'h3k9', 'z5x8', 'q6r4', 't8v3', 'w2n6', 'g9s4', 'c3d7'];

const block = (to: BlockType) => ({ kind: 'block', to }) as const;

/** All of the body selected and changed to `to` with Track Changes off. */
const off = (text: string, to: BlockType, from = 0, end = bodyOf(text).length) =>
  applyChanges(text, untrackedFormat(text, { from, to: end }, block(to), { author: ada }));

const tracked = (text: string, to: BlockType, from = 0, end = bodyOf(text).length) =>
  applyChanges(
    text,
    trackedFormat(text, { from, to: end }, block(to), context(ada, ['p4q8', ...SPARE])).changes,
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
    // First, last, two together, after a blank line, `*` and `)`, and after an item of more than
    // one line: its own lines, a line it takes lazily, a line under a blank one, and a line that a
    // pending change makes of its text (#2026 review).
    expect(off('- alpha\n  more\n- \n- gamma\n', 'ol')).toBe('1. alpha\n  more\n1. \n1. gamma\n');
    expect(off('- alpha\nmore\n- \n- gamma\n', 'ol')).toBe('1. alpha\nmore\n1. \n1. gamma\n');
    expect(off('- a\n\n  more\n- \n- c\n', 'ol', 12, 14)).toBe('- a\n\n  more\n1. \n- c\n');
    expect(off('- a\n  - b\n    more\n  - \n- d\n', 'ol')).toBe(
      '1. a\n   - b\n     more\n   - \n1. d\n',
    );
    expect(off('- \n- b\n', 'ol')).toBe('1. \n1. b\n');
    expect(off('- a\n- b\n- \n', 'ol')).toBe('1. a\n1. b\n1. \n');
    expect(off('- a\n- \n- \n- d\n', 'ol')).toBe('1. a\n1. \n1. \n1. d\n');
    expect(off('- a\n\n- \n\n- c\n', 'ol')).toBe('1. a\n\n1. \n\n1. c\n');
    expect(off('* a\n* \n* c\n', 'ol')).toBe('1. a\n1. \n1. c\n');
    expect(off('1) a\n2) \n3) c\n', 'ul')).toBe('- a\n- \n- c\n');
    // The empty item alone.
    expect(off('- a\n- \n- c\n', 'ol', 4, 5)).toBe('- a\n1. \n- c\n');
    // After an item with another bullet, a list of its own.
    expect(off('- a\n* \n- c\n', 'ol', 4, 5)).toBe('- a\n1. \n- c\n');
    for (const doc of [
      '- a\n- \n- c\n',
      '- \n- b\n',
      '- a\n\n- \n\n- c\n',
      '- alpha\n  more\n- \n- gamma\n',
      '- alpha\nmore\n- \n- gamma\n',
    ]) {
      expectSound(doc, off(doc, 'ol'));
    }
    for (const [doc, from, to] of [['- a\n* \n- c\n', 4, 5]] as const) {
      expectSound(doc, off(doc, 'ol', from, to));
    }
  });

  it('changes after an item that a pending change starts, on two lines (#2026 review)', () => {
    const base = '- alpha\n- \n- gamma\n';
    const doc = applyChanges(
      base,
      trackedEdit(base, { from: 2, to: 4, insert: 'XY' }, context(bo, ['k3x9', ...SPARE])),
    );
    expect(bodyOf(doc)).toBe('- <!--sub k3x9 al-->\n  XY<!--/k3x9-->pha\n- \n- gamma');
    const after = off(doc, 'ol');
    expect(bodyOf(after)).toBe('1. <!--sub k3x9 al-->\n   XY<!--/k3x9-->pha\n1. \n1. gamma');
    expectSound('after a two-line item', after);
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

  it('writes the box of an empty item, and takes it away (C3 of #1899’s sweep)', () => {
    // Micromark reads an empty `- [ ]` as the text `[ ]`, and the editor draws a box: Checkboxes
    // writes it as typing would, and the item is a task once it has text. Bulleted List and
    // Numbered List take it away. The item alone, and the whole list.
    expect(off('- a\n- \n- c\n', 'task', 4, 5)).toBe('- a\n- [ ] \n- c\n');
    expect(off('- a\n- \n- c\n', 'task')).toBe('- [ ] a\n- [ ] \n- [ ] c\n');
    expect(off('1. a\n2. \n', 'task', 5, 8)).toBe('1. a\n- [ ] \n');
    expect(off('- [ ] a\n- [ ] \n- [ ] c\n', 'ul', 8, 13)).toBe('- [ ] a\n- \n- [ ] c\n');
    expect(off('- [ ] a\n- [ ] \n- [ ] c\n', 'ol', 8, 13)).toBe('- [ ] a\n1. \n- [ ] c\n');
    // A numbered item after an empty one starts a list of its own: it can't be read into text.
    expect(off('1. a\n2. \n3. c\n', 'ul', 5, 8)).toBe('1. a\n- \n3. c\n');
  });

  it('writes the new marker tracked as the list’s replacement, LF and CRLF (C3)', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const [doc, to, from, end, newest] of [
        ['- a\n- \n- c\n', 'task', 4, 5, '- a\n- [ ] \n- c'],
        ['1. a\n2. \n3. c\n', 'ul', 5, 8, '1. a\n- \n3. c'],
        ['- [ ] a\n- [ ] \n- [ ] c\n', 'ul', 8, 13, '- [ ] a\n- \n- [ ] c'],
        ['- [ ] a\n- [ ] \n- [ ] c\n', 'ol', 8, 13, '- [ ] a\n1. \n- [ ] c'],
      ] as const) {
        const text = doc.replaceAll('\n', eol);
        const shift = eol === '\n' ? 0 : 1;
        const on = tracked(text, to, from + shift, end + shift);
        expect(on, `${doc} ${to}`).toMatch(/<!--sub p4q8 /);
        expectSound(`${doc} ${to}`, on);
        expect(newestView(on).text.replace(/\r\n/g, '\n').trimEnd(), `${doc} ${to}`).toBe(newest);
      }
    }
  });

  it('keeps the refusal, tracked, where the list holds a pending change (C3)', () => {
    // The replacement would take Bo's insertion, or your own, into its old text: the editor asks
    // to make it without tracking instead (your own: as any block command's, #2170).
    for (const who of [bo, ada]) {
      const base = '- ab\n- \n- cd\n';
      const doc = applyChanges(
        base,
        trackedEdit(base, { from: 3, to: 4, insert: 'x' }, context(who, ['k3x9'])),
      );
      const at = doc.indexOf('\n- \n') + 3;
      for (const to of ['task', 'ol'] as const) {
        expect(
          refusal(() => tracked(doc, to, at, at)),
          `${who.handle} ${to}`,
        ).toBe(who === ada ? TAKES_IN : NOT_A_TYPE);
        expectSound(`${who.handle} ${to}, off`, off(doc, to, at, at));
      }
    }
  });

  it("never folds another person's mark, a selection from an item with text (#2179 review)", () => {
    // A selection that reaches the empty item and an item with text: the list's replacement would
    // take Bo's mark or comment into its old text. Refused, as the caret on the empty item is.
    for (const eol of ['\n', '\r\n'])
      for (const base of [
        '- alpha\n- \n- gamma\n',
        '1. alpha\n2. \n3. gamma\n',
        '- [ ] alpha\n- [ ] \n- [ ] gamma\n',
      ])
        for (const mark of ['ins', 'del', 'cmt'] as const) {
          const text = base.replaceAll('\n', eol);
          const word = mark === 'ins' ? 'alpha' : 'gamma';
          const at = text.indexOf(word) + 2;
          const doc = applyChanges(
            text,
            mark === 'cmt'
              ? addComment(text, { from: at, to: at + 2 }, 'Hm', context(bo, ['k3x9'])).changes
              : trackedEdit(
                  text,
                  mark === 'ins'
                    ? { from: at, to: at, insert: 'Z' }
                    : { from: at, to: at + 1, insert: '' },
                  context(bo, ['k3x9']),
                ),
          );
          const empty = doc.search(/^(?:- (?:\[ \] )?|2\. )\r?$/m);
          const lineEnd = doc.indexOf('\n', empty);
          for (const [from, to] of [
            [0, bodyOf(doc).trimEnd().length],
            [doc.indexOf('al'), lineEnd - (eol === '\r\n' ? 1 : 0)],
          ] as const)
            for (const kind of ['ul', 'ol', 'task'] as const) {
              const label = `${JSON.stringify(base)} ${mark} ${from}-${to} ${kind} ${JSON.stringify(eol)}`;
              let after: string | undefined;
              try {
                after = tracked(doc, kind, from, to);
              } catch (error) {
                if (!(error instanceof EditError)) throw error;
                continue;
              }
              if (after === doc) continue;
              expect(
                parse(after).marks.some((m) => m.id === 'k3x9'),
                `${label}: ${after}`,
              ).toBe(true);
              expect(after, label).not.toContain('<!-\\-');
            }
        }
  });

  it('never folds a mark that spans items, the caret in the empty item (#2179, second look)', () => {
    // A comment from the first character of the first item's text to the end of the last's: the
    // list's new `<!--sub` and the comment's `<!--cmt` share their `<!--`, so the diffed change
    // started inside the comment's opener and the comment seemed to hold the replacement. Its
    // siblings: a highlight, an insertion and a deletion, over all items or some, starting or
    // ending in the empty item, by Bo or by Ada. Written only where every mark stays live.
    let written = 0;
    let refused = 0;
    for (const eol of ['\n', '\r\n'])
      for (const base of [
        '- alpha\n- \n- gamma\n',
        '1. alpha\n2. \n3. gamma\n',
        '- [ ] alpha\n- [ ] \n- [ ] gamma\n',
        'Intro.\n\n- alpha\n- \n- gamma\n\nAfter.\n',
      ]) {
        const text = base.replaceAll('\n', eol);
        const a = text.indexOf('alpha');
        const g = text.indexOf('gamma');
        const empty = text.search(/^(?:- (?:\[ \] )?|2\. )\r?$/m);
        const emptyEnd = text.indexOf(eol, empty);
        const spans: [string, number, number][] = [
          ['all items', a, g + 5],
          ['to the middle of the last', a, g + 3],
          ['from the middle of the first', a + 2, g + 5],
          ['from the empty item', emptyEnd, g + 5],
          ['to the empty item', a, emptyEnd],
        ];
        for (const [span, from, to] of spans)
          for (const kind of ['cmt', 'hl', 'ins', 'del'] as const)
            for (const who of [bo, ada]) {
              const ctx = context(who, ['k3x9']);
              let doc: string;
              try {
                doc = applyChanges(
                  text,
                  kind === 'cmt'
                    ? addComment(text, { from, to }, 'Hm', ctx).changes
                    : kind === 'hl'
                      ? addHighlight(text, { from, to }, ctx).changes
                      : kind === 'del'
                        ? trackedEdit(text, { from, to, insert: '' }, ctx)
                        : trackedEdit(text, { from, to: from, insert: 'Z' }, ctx),
                );
              } catch (error) {
                if (!(error instanceof EditError)) throw error;
                continue;
              }
              const caret = doc.search(/^(?:- (?:\[ \] )?|2\. )(?:<!--[^>]*-->)*\r?$/m);
              if (caret === -1) continue;
              const at = doc.indexOf(eol, caret);
              for (const to of ['ul', 'ol', 'task'] as const) {
                const label = `${JSON.stringify(base)} ${kind} ${who.handle} ${span} ${to} ${JSON.stringify(eol)}`;
                let after: string;
                try {
                  after = tracked(doc, to, at, at);
                } catch (error) {
                  if (!(error instanceof EditError)) throw error;
                  refused++;
                  continue;
                }
                if (after === doc) continue;
                written++;
                expect(
                  parse(after).marks.some((mark) => mark.id === 'k3x9'),
                  `${label}: ${after}`,
                ).toBe(true);
                expect(after, label).not.toContain('<!-\\-');
                expectSound(label, after);
              }
            }
      }
    expect(refused, 'refused').toBeGreaterThan(0);
    expect(written + refused, 'rows').toBeGreaterThan(100);
  });

  it('writes inside a replacement the list is already in, yours or theirs (#2179 review)', () => {
    // The Epic wrote these soundly: the new marker's replacement nested in the pending one, which
    // stays live. Not a mark the change takes in.
    for (const eol of ['\n', '\r\n'])
      for (const who of [bo, ada]) {
        const base = `- ${eol}- beta${eol}- gamma${eol}`;
        const g = base.indexOf('gamma') + 1;
        const doc = applyChanges(
          base,
          trackedFormat(base, { from: g, to: g }, block('h2'), context(who, ['wc7b', ...SPARE]))
            .changes,
        );
        const at = doc.indexOf(`-->${eol}- `) + 3 + eol.length + 2;
        for (const to of ['ol', 'task'] as const) {
          const label = `${who.handle} ${to} ${JSON.stringify(eol)}`;
          const after = tracked(doc, to, at, at);
          // Theirs: a replacement of its own inside; yours: your replacement's new text written.
          if (who === bo) expect(after, label).toMatch(/<!--sub (?!wc7b)\w{4} /);
          expect(newestView(after).text, label).toMatch(
            to === 'ol' ? /^1\. \r?$/m : /^- \[ \] \r?$/m,
          );
          expect(
            parse(after).marks.some((mark) => mark.id === 'wc7b'),
            label,
          ).toBe(true);
          expectSound(label, after);
        }
      }
  });

  it('stays refused where an empty item is no item', () => {
    // An empty item can't interrupt a paragraph: `- a⏎  - ` is a setext heading in the item.
    expect(refusal(() => off('- a\n  - \n  - c\n- d\n', 'ol', 6, 15))).toBe(NOT_A_TYPE);
    // Nor under a paragraph, which would take it as its underline.
    expect(refusal(() => off('Text\n- \n- c\n', 'ol', 5, 6))).toBe(NOT_A_TYPE);
    // Nor go to a paragraph, a heading or a quote: there is no text to be one.
    for (const to of ['p', 'h2', 'quote'] as const) {
      expect(
        refusal(() => off('- a\n- \n- c\n', to)),
        to,
      ).toBeDefined();
    }
  });

  it('is a replacement of the list tracked, the empty item alone or the whole list', () => {
    const alone = tracked('- a\n- \n- c\n', 'ol', 4, 5);
    expect(bodyOf(alone)).toBe('<!--sub p4q8 - a\\n- \\n- c-->\n- a\n1. \n- c<!--/p4q8-->');
    expectSound('the empty item alone, tracked', alone);
    expect(newestView(alone).text).toBe('- a\n1. \n- c\n');
    // The whole list selected reaches the same unit, the list, as the empty item or the first two
    // items do (#2026 review): it was asked about, to be made without tracking.
    const doc = '- a\n- \n- c\n';
    const whole = tracked(doc, 'ol');
    expect(bodyOf(whole)).toBe('<!--sub p4q8 - a\\n- \\n- c-->\n1. a\n1. \n1. c<!--/p4q8-->');
    expectSound('the whole list, tracked', whole);
    // The list between paragraphs, a numbered one to bullets, and a list with no empty item: the
    // list selected is replaced, and reads as it would with Track Changes off.
    for (const [text, to] of [
      ['Before.\n\n- a\n- \n- c\n\nAfter.\n', 'ol'],
      ['1. a\n2. \n3. c\n', 'ul'],
      ['- a\n- b\n- c\n', 'ol'],
    ] as const) {
      const from = text.search(/^(?:-|1\.) a/m);
      const end = text.indexOf('c\n') + 1;
      const after = tracked(text, to, from, end);
      expectSound(text, after);
      expect(newestView(after).text, text).toBe(off(text, to, from, end));
    }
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
  ['a nested item with an item in it', '- one\n  - Text here.\n    - c\n- three\n'],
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

  it('reads an item nested in one that two marks start as an item, tracked or not (#2026 review)', () => {
    // Under two openers one after another, the nested item is no line of the text above it.
    const base = '- a\n  - Text here.\n    - c\n- d\n';
    const [, make] = MARKS.find(([name]) => name === 'a deletion and an insertion')!;
    const doc = make(base, base.indexOf('Text'));
    const child = doc.indexOf('- c') + 2;
    for (const [from, to] of [
      [0, bodyOf(doc).length],
      [child, child],
    ] as const) {
      const untracked = off(doc, 'task', from, to);
      expectSound(`${from}..${to}, off`, untracked);
      // Tracked, written where no mark of your own is taken into a replacement, else asked about
      // (C3 of #1899's sweep).
      let on: string;
      try {
        on = tracked(doc, 'task', from, to);
      } catch (error) {
        expect(untrackedWhat((error as Error).message), `${from}..${to}`).toBeDefined();
        continue;
      }
      expect(newestView(untracked).text, `${from}..${to}`).toBe(newestView(on).text);
    }
    expect(newestView(off(doc, 'task', child, child)).text).toBe(
      '- a\n  - New here.\n    - [ ] c\n- d\n',
    );
  });

  it('writes nothing for an item already of the type, empty but for marks (#2026 review)', () => {
    for (const [base, to] of [
      ['- alpha\n- beta\n- gamma\n', 'ul'],
      ['1. alpha\n2. beta\n3. gamma\n', 'ol'],
      ['- [ ] alpha\n- [ ] beta\n- [ ] gamma\n', 'task'],
    ] as const) {
      const at = base.indexOf('beta');
      const noted = applyChanges(
        base,
        addComment(base, { from: at, to: at + 4 }, 'Hm', context(bo, ['k3x9'])).changes,
      );
      const doc = cut(noted, noted.indexOf('beta'), noted.indexOf('beta') + 4, bo, 'm7w2');
      const line = doc.indexOf('\n') + 1;
      for (const caret of [line, doc.indexOf('<!--cmt')]) {
        const changes = untrackedFormat(doc, { from: caret, to: caret }, block(to), {
          author: ada,
        });
        expect(changes, `${to}, ${caret}`).toEqual([]);
      }
    }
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

  it('keeps the tracked box off a heading whose underline is an empty item (#2027)', () => {
    // The change's own opener would stand after the box, and its carrier's line break in the
    // heading, which the newest view reads without it: the fine form is refused, in words true
    // where no pending change is, and the change is the replacement of the list that holds it
    // (format §3.12).
    for (const eol of ['\n', '\r\n']) {
      const doc = '- a\n  - \n  - c\n- d\n'.replaceAll('\n', eol);
      for (const [from, to] of [
        [0, 0],
        [0, 1],
        [0, 3],
        [2, 3],
      ] as const) {
        const range = { from, to };
        expect(
          refusal(() => fineFormat(doc, range, block('task'), context(ada, ['p4q8']))),
          `${from}..${to}`,
        ).toBe(
          "This item's text is a heading, read so from the line under it: a box in front of it can't be tracked.",
        );
        const after = tracked(doc, 'task', from, to);
        expect(bodyOf(after).replaceAll('\r\n', '\n').trimEnd()).toBe(
          '<!--sub p4q8 - a\\n  - \\n  - c\\n- d-->\n- [ ] a\n  - \n  - c\n- d<!--/p4q8-->',
        );
        expectSound(`${from}..${to}`, after);
      }
      // Untracked, it is the box in the heading's text, which the file and its views read alike.
      expect(off(doc, 'task', 0, 1)).toBe('- [ ] a\n  - \n  - c\n- d\n'.replaceAll('\n', eol));
    }
  });

  it('replaces both lists where the new task joins the list after it (#2157 review)', () => {
    // `1. a` made `- [ ] a` joins the bullets under it: the replacement of the numbered list alone
    // reads otherwise, that of both lists alike, so it is written before the editor asks.
    for (const eol of ['\n', '\r\n']) {
      const doc = '1. a\n   - \n- d\n'.replaceAll('\n', eol);
      for (const [from, to] of [
        [0, 0],
        [3, 4],
      ] as const) {
        const after = tracked(doc, 'task', from, to);
        // The bullets under the item move with its marker's text, two columns in (#2477).
        expect(
          bodyOf(after)
            .replaceAll('\r\n', '\n')
            .trimEnd()
            .replace(/[a-z0-9]{4}(?=-->| )/g, 'ID'),
        ).toBe('<!--sub ID 1. a\\n   - \\n- d-->\n- [ ] a\n  - \n- d<!--/ID-->');
        expectSound(`${from}..${to}`, after);
      }
    }
  });

  it("never takes another person's change beside the heading into the replacement (#2157 review)", () => {
    // The replacement's old text would hold Bo's change, and its new text have it as plain text:
    // accepting the replacement would accept it for Bo, or give it back after Bo rejected it.
    // Where the list holds Bo's change, the box is refused in the same words, and the editor asks
    // to make it without tracking; or written as it was before #2157.
    const marks: [string, string][] = [
      ['ins', '<!--ins k3x9-->Z<!--/k3x9-->'],
      ['del', '<!--del k3x9 Z-->'],
      ['sub', '<!--sub k3x9 Y-->Z<!--/k3x9-->'],
      ['cmt', '<!--cmt k3x9-->Z<!--/k3x9-->'],
    ];
    const threads = [
      '  k3x9:',
      '    by: bo',
      '    at: 2026-10-31T09:00Z',
      '    text: |-',
      '      Why?',
    ];
    for (const eol of ['\n', '\r\n']) {
      for (const [kind, mark] of marks) {
        for (const [where, body] of [
          ['sibling', `- a\n  - \n  - c\n- d${mark}`],
          ['nested line', `- a\n  - \n  - c${mark}\n- d`],
          ['numbered, sibling', `1. a\n   - \n- d${mark}`],
          ['---, sibling', `- a\n  ---\n- d${mark}`],
        ] as const) {
          const label = `${kind} in the ${where} ${JSON.stringify(eol)}`;
          const doc = file(
            body,
            kind === 'cmt' ? {} : { k3x9: 'bo' },
            kind === 'cmt' ? threads : [],
          ).replaceAll('\n', eol);
          let after: string;
          try {
            after = tracked(doc, 'task', 0, 1);
          } catch (error) {
            expect(error, label).toBeInstanceOf(EditError);
            expect((error as Error).message, label).toBe(
              "This item's text is a heading, read so from the line under it: a box in front of it can't be tracked.",
            );
            continue;
          }
          expectSound(label, after);
          // Bo's change is still Bo's own, before and after Ada's are accepted.
          expect(
            parse(after).marks.map((one) => one.id),
            label,
          ).toContain('k3x9');
          let decided = after;
          for (const own of parse(after).marks.filter((one) => one.entry.by === 'ada')) {
            decided = applyChanges(decided, accept(decided, own.id));
          }
          expect(
            parse(decided).marks.map((one) => one.id),
            label,
          ).toContain('k3x9');
        }
      }
    }
  });
});
