// @vitest-environment happy-dom
// Tab, a letter, Backspace, then Shift-Tab (or Tab) at an item's start, with Track Changes on
// (#1515). Backspace of the author's own letter leaves the caret right after the item's marker, in
// front of the hidden opener of the item's pending indent, where the view draws it at the item's
// text. The keys read the caret there as at the text, as they do right after it: Shift-Tab takes
// the pending indent back, and no key edits the marker's line as if the item were empty, which ran
// the next item into it. Only a caret right after a bullet or number is so read: after a task's
// box, or at the end of a line of text in front of a highlight or a comment, it stays where it is.
// Every step's file is held to the format's oracle (`expectSound`: it reads as its newest view, in
// every order of decisions), and the script to the suite's invariants.
import { addComment, addHighlight, applyChanges } from '@redlines/format';
import { expect, it } from 'vitest';
import { expectSound } from '../../../format/src/oracle.ts';
import { bo, context } from '../../../format/src/test-helpers.ts';
import { checkInvariants, notation, runScript, type Script, type Step } from './script.ts';

/** Runs a script with Track Changes on, and holds it and every step's file to the checks. */
function check(script: Omit<Script, 'name' | 'tc'>): ReturnType<typeof runScript> {
  const result = runScript({ name: script.doc, tc: true, ...script });
  checkInvariants(result);
  // The oracle reads no task boxes (micromark without GFM's task list): the box of an item whose
  // indent is pending, with its text on the next line, is text there in the file, and in the view
  // on the line of the text. The suite's invariants read the task items; the oracle the others.
  const task = /\[[ xX]\]/.test(script.doc);
  for (const step of task ? [] : result.steps) {
    expectSound(`${script.doc} ${JSON.stringify(step.step)}`, step.after);
  }
  expect(result.refusals).toEqual([]);
  return result;
}

const rows: [doc: string, keys: Step[], newest: string][] = [
  // The issue's two orders.
  ['- one⏎- ‸two⏎- three', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], '- one⏎- two⏎- three'],
  ['- one⏎- ‸two⏎- three', [{ type: 'a' }, 'Tab', 'Backspace', 'Shift-Tab'], '- one⏎- two⏎- three'],
  // Tab again, from the same place.
  [
    '- one⏎  - a⏎- ‸two⏎- three',
    ['Tab', { type: 'x' }, 'Backspace', 'Tab'],
    '- one⏎  - a⏎    - two⏎- three',
  ],
  // A numbered list, and a list in a quote.
  ['1. one⏎2. ‸two⏎3. three', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], ''],
  ['> - one⏎> - ‸two⏎> - three', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], ''],
  // A word, not a letter, and the outdent of an item nested before the keys.
  [
    '- one⏎  - ‸two⏎- three',
    [{ type: 'ab' }, 'Backspace', 'Backspace', 'Shift-Tab'],
    '- one⏎- two⏎- three',
  ],
  // Task items: the caret after the box stays, and the keys work as they did (the review of #1522).
  ['- [ ] one⏎- [ ] ‸two', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], '- [ ] one⏎- [ ] two'],
  ['- [x] one⏎- [x] ‸two', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], '- [x] one⏎- [x] two'],
  [
    '- [ ] one⏎  - [ ] x⏎- [ ] ‸two',
    ['Tab', { type: 'a' }, 'Backspace', 'Tab'],
    '- [ ] one⏎  - [ ] x⏎    - [ ] two',
  ],
  [
    '- [ ] one⏎  - [ ] ‸two',
    ['Shift-Tab', { type: 'a' }, 'Backspace', 'Tab'],
    '- [ ] one⏎  - [ ] two',
  ],
];

for (const [doc, keys, newest] of rows) {
  it(`${doc} ${JSON.stringify(keys)}`, () => {
    check({ doc, keys, expect: newest === '' ? {} : { newest } });
  }, 60_000);
}

it("beside another person's pending insertion in the item", () => {
  const keys: Step[] = ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'];
  check({ doc: '- one⏎- ‸two<ins> more</ins>⏎- three', keys, others: 'bo', expect: {} });
}, 60_000);

/** `text` in the scripts' notation, with the caret in front of Bo's marker of `kind`. */
const caretBefore = (text: string, kind: string) => {
  const at = text.indexOf(`<!--${kind} `);
  return `${notation(text.slice(0, at))}‸${notation(text.slice(at))}`;
};

it('Tab at the end of an item, in front of a highlight that runs into the next, indents that item', () => {
  const base = '- zero\n- one\n- two\n- three\n';
  const range = { from: '- zero\n- one'.length, to: '- zero\n- one\n- tw'.length };
  const text = applyChanges(base, addHighlight(base, range, context(bo, ['zbb9'])).changes);
  const result = check({ doc: caretBefore(text, 'hl'), keys: ['Tab'], expect: {} });
  expect(result.file).toMatch(/^- zero\n {2}- <!--fmt \w+ was=indent=0-->\n {4}one/);
}, 60_000);

it('Tab at the end of a paragraph, in front of a comment that runs into a list, does nothing', () => {
  const base = 'Para.\n- two\n- three\n';
  const range = { from: 'Para.'.length, to: 'Para.\n- tw'.length };
  const made = addComment(base, range, 'A note.', context(bo, ['zbb9']));
  const text = applyChanges(base, made.changes);
  const result = check({ doc: caretBefore(text, 'cmt'), keys: ['Tab'], expect: {} });
  expect(result.file.slice(0, result.file.indexOf('<!-- redlines'))).toBe(
    text.slice(0, text.indexOf('<!-- redlines')),
  );
}, 60_000);
