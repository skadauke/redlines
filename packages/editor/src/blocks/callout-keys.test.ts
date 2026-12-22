// @vitest-environment happy-dom
// ⇧↩ at the end of a callout's head, and ⇧↩ and Return above a Quarto div's closing fence (#2189):
// the key writes in the callout and leaves its head and its fence as they are. With Track Changes on,
// nothing is refused, the newest view is the file Track Changes off writes, accepting every change
// gives that file, rejecting every change gives the start back byte for byte, and every invariant of
// the script suite holds.
import { accept, applyChanges, newestView, parse, reject } from '@redlines/format';
import { describe, expect, it } from 'vitest';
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
