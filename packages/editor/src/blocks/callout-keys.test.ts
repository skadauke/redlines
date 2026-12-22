// @vitest-environment happy-dom
// ⇧↩ at the end of a callout's head, and ⇧↩ and Return above a Quarto div's closing fence (#2189):
// the key writes in the callout and leaves its head and its fence as they are. With Track Changes on,
// nothing is refused, the newest view is the file Track Changes off writes, accepting every change
// gives that file, rejecting every change gives the start back byte for byte, and every invariant of
// the script suite holds.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { accept, applyChanges, newestView, parse, reject } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { createEditor } from '../index.ts';
import { invariantProblems, runScript, type Step } from './script.ts';

const X: Step = { type: 'x' };

/** The file with every mark decided one way. */
function decided(text: string, decide: typeof reject): string {
  let now = text;
  for (let n = 0; n < 20; n++) {
    const mark = parse(now).marks.find((found) => found.kind !== 'cmt');
    if (!mark) break;
    now = applyChanges(now, decide(now, mark.id));
  }
  return now;
}
/** A file's text before its ledger, with no line breaks at its end. */
const body = (text: string) => text.split('\n\n<!-- redlines')[0]!.replace(/\n+$/, '');

/** The name of a row: its keys, the typed letter as `x`. */
const named = (doc: string, keys: readonly Step[]) =>
  `${doc}, ${keys.map((key) => (typeof key === 'string' ? key : 'x')).join(' ')}`;

/** The file Track Changes off writes, after checking that Track Changes on writes the same. */
function alike(doc: string, keys: Step[], dialect: 'gfm' | 'pandoc'): string {
  const off = runScript({ name: doc, doc, keys, tc: false, dialect, expect: {} });
  const on = runScript({ name: doc, doc, keys, tc: true, dialect, expect: {} });
  expect(off.refusals).toEqual([]);
  expect(on.refusals).toEqual([]);
  expect(newestView(on.file).text, 'newest view, Track Changes on').toBe(off.file);
  expect(decided(on.file, reject), 'every change rejected').toBe(on.start);
  expect(body(decided(on.file, accept)), 'every change accepted').toBe(body(off.file));
  const problems = Object.entries(invariantProblems(on)).filter(([, found]) => found.length > 0);
  expect(problems, 'every invariant').toEqual([]);
  return off.file;
}

describe("⇧↩ at the end of a callout's head opens a paragraph in the callout", () => {
  for (const [doc, head] of [
    ['> [!NOTE]‸⏎> text', '> [!NOTE]'],
    ['> [!NOTE] A title‸⏎> text', '> [!NOTE] A title'],
    ['> [!tip]‸⏎> one⏎> two', '> [!tip]'],
  ] as const) {
    it(named(doc, ['Shift-Enter', X]), () => {
      const file = alike(doc, ['Shift-Enter', X], 'gfm');
      // The head's line as it was, no backslash after it, and the letter a paragraph of its own.
      expect(file.split('\n')[0]).toBe(head);
      expect(file).toContain('\n>\n> x\n>\n> ');
    });
    it(named(doc, ['Shift-Enter']), () => {
      // Nothing typed: the empty paragraph is no part of the file.
      expect(alike(doc, ['Shift-Enter'], 'gfm')).toBe(doc.replace('‸', '').replaceAll('⏎', '\n'));
    });
  }
});

describe("⇧↩ and Return above a Quarto div's closing fence write above the fence", () => {
  for (const doc of [
    '::: {.callout-note}⏎text‸⏎:::⏎⏎After.',
    '::: {.callout-note}⏎one⏎text‸⏎:::⏎⏎After.',
    '::: {.callout-warning}⏎## Title⏎⏎text‸⏎:::',
  ]) {
    for (const [keys, written] of [
      [['Shift-Enter', X], 'text\\\nx\n:::'],
      [['Enter', X], 'text\n\nx\n:::'],
    ] as const) {
      it(named(doc, keys), () => {
        const file = alike(doc, [...keys], 'pandoc');
        // The fence's line is `:::` alone, so the div still closes there.
        expect(file).toContain(written);
      });
    }
  }
});

describe("Over a selection at the end of a Quarto div's text, Shift-Return writes as with Track Changes off", () => {
  // After the selection's deletion a space ends the text: Return's paragraph, with Track Changes on
  // too, where the deleted word is still in the file, hidden.
  it(named('::: {.callout-note}⏎text [here]⏎:::', ['Shift-Enter', X]), () => {
    const file = alike('::: {.callout-note}⏎text [here]⏎:::', ['Shift-Enter', X], 'pandoc');
    expect(file).toBe('::: {.callout-note}\ntext \n\nx\n:::');
  });
});

describe("Above a Quarto div's closing fence in a list, a quote, or a div in an item (the review of #2282)", () => {
  for (const [doc, keys, file] of [
    // The list in the div: a new item, the fence on its own line under it (I4, C1).
    [
      '::: {.callout-note}⏎- text here‸⏎:::',
      ['Enter', X],
      '::: {.callout-note}\n- text here\n- x\n:::',
    ],
    [
      '::: {.callout-note}⏎- text ‸⏎:::⏎⏎After.',
      ['Shift-Enter', X],
      '::: {.callout-note}\n- text \n- x\n:::\n\nAfter.',
    ],
    [
      '::: {.callout-note}⏎- text [here]⏎:::⏎⏎After.',
      ['Shift-Enter', X],
      '::: {.callout-note}\n- text \n- x\n:::\n\nAfter.',
    ],
    // The div in an item: an empty paragraph in the div, never a new item (I4, C1).
    [
      '- item⏎⏎  ::: {.callout-note}⏎  text here‸⏎  :::',
      ['Enter', X],
      '- item\n\n  ::: {.callout-note}\n  text here\n\n  x\n  :::',
    ],
    [
      '- item⏎⏎  ::: {.callout-note}⏎  text [here]⏎  :::⏎⏎After.',
      ['Shift-Enter', X],
      '- item\n\n  ::: {.callout-note}\n  text \n\n  x\n  :::\n\nAfter.',
    ],
    // A quote in the div, the fence a lazy line of its text (I4).
    [
      '::: {.callout-note}⏎> text here‸⏎:::',
      ['Enter', X],
      '::: {.callout-note}\n> text here\n>\n> x\n:::',
    ],
  ] as const) {
    it(named(doc, [...keys]), () => {
      expect(alike(doc, [...keys], 'pandoc')).toBe(file);
    });
  }
});

describe("Above a Quarto div's closing fence in a pending change across it (the review of #2282)", () => {
  const ledger = (by: string, ...ids: string[]) =>
    `⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada}⏎  bo: {name: Bo}⏎marks:⏎${ids
      .map((id) => `  ${id}: {by: ${by}, at: 2026-11-01T10:00Z}`)
      .join('⏎')}⏎-->⏎`;
  // Ada's own pasted callout, still her pending insertion.
  const pasted =
    'Before.<!--ins kbbm--><!--split kcbm-->⏎⏎::: {.callout-note}⏎text here‸⏎:::⏎<!--/kbbm-->⏎⏎After.' +
    ledger('ada', 'kbbm', 'kcbm');

  it('Track Changes off: refused as before, the file unchanged (C2)', () => {
    const off = runScript({
      name: pasted,
      doc: pasted,
      keys: ['Enter', X],
      tc: false,
      dialect: 'pandoc',
      expect: {},
    });
    expect(off.refusals.join(' ')).toMatch(/^Text can't be typed here with Track Changes off/);
    expect(newestView(off.file).text).not.toMatch(/x:::/);
  });

  it("Track Changes on, the author's own change: an empty paragraph above the fence", () => {
    const on = runScript({
      name: pasted,
      doc: pasted,
      keys: ['Enter', X],
      tc: true,
      dialect: 'pandoc',
      expect: {},
    });
    expect(on.refusals).toEqual([]);
    expect(newestView(on.file).text).toContain('text here\n\nx\n:::\n');
    const problems = Object.entries(invariantProblems(on)).filter(([, found]) => found.length > 0);
    expect(problems).toEqual([]);
  });

  // Bo's replacement of the whole callout: the key never writes into it; it asks to accept it first
  // (I3). Make Edit accepts it and makes the key; Cancel leaves the file as it was.
  const theirs =
    '<!--sub kbbm ::: {.callout-note}\\ntext here\\n:::\\n-->⏎⏎::: {.callout-note}⏎word here⏎:::⏎<!--/kbbm-->⏎After.' +
    ledger('bo', 'kbbm');
  for (const answer of ['make', 'cancel'] as const) {
    for (const shift of [false, true]) {
      it(`Track Changes on, another person's change: asked, ${answer} (${shift ? '⇧↩' : '↩'})`, async () => {
        const text = theirs.replaceAll('⏎', '\n');
        const asked: string[] = [];
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, {
          doc: text,
          author: { handle: 'ada', name: 'Ada' },
          tracking: true,
          dialect: 'pandoc',
          askUntracked: {
            ask: (reason: string) => {
              asked.push(reason);
              return Promise.resolve(answer);
            },
            skip: () => false,
          },
        } as never);
        try {
          forceParsing(editor.view, text.length, 5000);
          editor.view.dispatch({
            selection: { anchor: text.indexOf('word here') + 'word here'.length },
          });
          const key = new KeyboardEvent('keydown', {
            key: 'Enter',
            shiftKey: shift,
            cancelable: true,
          });
          runScopeHandlers(editor.view, key, 'editor');
          for (let n = 0; n < 10; n++) await new Promise((done) => setTimeout(done, 20));
          expect(asked).toEqual(['accept-pending']);
          const file = editor.getDoc();
          if (answer === 'cancel') {
            expect(file).toBe(text);
          } else {
            // Bo's replacement accepted whole, the fence on its own line.
            expect(file).not.toContain('kbbm');
            expect(file).toContain('word here\n:::');
          }
        } finally {
          editor.destroy();
          parent.remove();
        }
      });
    }
  }
});

describe("⇧↩ at the end of an alert's head whose text a comment starts (the review of #2282, M5)", () => {
  // The comment's marker starts an HTML block, so the head is a paragraph of its own; the key still
  // opens the empty paragraph under the head, never a backslash that would end the alert.
  const doc =
    '> [!NOTE]‸⏎> <!--cmt c7q2-->text<!--/c7q2--> here⏎⏎After.⏎⏎<!-- redlines⏎version: 1⏎comments:⏎  c7q2:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';
  it('Track Changes off: a paragraph under the head', () => {
    const off = runScript({ name: doc, doc, keys: ['Shift-Enter', X], tc: false, expect: {} });
    expect(off.refusals).toEqual([]);
    expect(body(off.file)).toBe(
      '> [!NOTE]\n>\n> x\n>\n> <!--cmt c7q2-->text<!--/c7q2--> here\n\nAfter.',
    );
  });
  it("Track Changes on: no backslash, Bo's comment as it was", () => {
    const on = runScript({ name: doc, doc, keys: ['Shift-Enter', X], tc: true, expect: {} });
    expect(on.file).not.toContain('\\');
    expect(on.file).toContain('> [!NOTE]\n');
    expect(on.file).toContain('> <!--cmt c7q2-->text<!--/c7q2--> here');
  });
});
