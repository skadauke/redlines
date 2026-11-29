// @vitest-environment happy-dom
// Tab and Shift-Tab with Track Changes on, at any speed, in a document that already reads wrongly
// somewhere else (#1372): Test Drive step 10.1 met "under the empty item above" on a list whose item
// above had text, because another person's pending deletion that empties an item, in another
// section, made every edit of the file "read worse". The keys are written, fine or widened to the
// list, and the refusal is met only under an item that is empty.
import type { Editor } from '../index.ts';
import { describe, expect, it } from 'vitest';
import { fuzzCount, seeded } from '../../../format/src/random-docs.ts';
import { invariantProblems, runScript, scriptRows, type Script, type Step } from './script.ts';
import { readsWorse } from './read-check.ts';
import { planTab } from './tab.ts';

const READS_OTHERWISE =
  "This item can't go under the empty item above it: Markdown ends an empty item at a blank line, so the file would read it as nested and the text as not. Type in that item first.";

/** Build 22's "Caret" and "Outdent" sections: Bo's pending deletion empties an item of the second. */
const caret = (list: string) =>
  `## Caret⏎⏎${list}⏎⏎## Outdent⏎⏎- Alpha⏎  - Beta⏎  - <del Gamma>⏎⏎## Owners⏎⏎Last.⏎`;
const LIST =
  '- First item, to indent with Tab⏎- Second item, to indent and outdent⏎- Third item, to indent and outdent';

/** Tab, a letter, Shift-Tab, a letter, `n` times: his keys. */
const his = (n: number): Step[] =>
  Array.from({ length: n }, (_, i): Step[] => [
    'Tab',
    { type: String.fromCharCode(97 + i) },
    'Shift-Tab',
    { type: String.fromCharCode(110 + i) },
  ]).flat();

describe('a file that reads wrongly elsewhere is no reason to refuse (#1372)', () => {
  it('reads an edit elsewhere as no worse, and a new problem as worse', () => {
    const ledger = (ids: string) =>
      `\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n${ids}-->\n`;
    // An emptied first child reads as a setext heading under its parent (#1509). (After a sibling
    // item, as in the Test Drive's Outdent section, it reads right since #1445.)
    const file = `- Alpha\n  - <!--del c8hx Gamma-->\n\n## Owners\n\nLast.\n${ledger('  c8hx: {by: bo, at: 2026-11-19T14:06Z}\n')}`;
    expect(readsWorse(file, file.replace('Last.', 'Last, and more.')), 'an edit elsewhere').toBe(
      false,
    );
    // A pending deletion that empties another item: a second place that reads wrongly.
    const more = file
      .replace('Last.', '- One\n  - <!--del d9jk Two-->\n\nLast.')
      .replace('  c8hx:', '  d9jk: {by: bo, at: 2026-11-19T14:06Z}\n  c8hx:');
    expect(readsWorse(file, more), 'a new place that reads wrongly').toBe(true);
  });

  scriptRows(
    [
      ['‸Second', 'at the start of the item'],
      ['Sec‸ond', 'in the middle of the item'],
      ['Second item, to indent and outdent‸', 'at the end of the item'],
    ].map(([at, where]): Script => ({
      name: `his keys on the Caret list, ${where}, are never refused`,
      doc: caret(LIST.replace(at!.replace('‸', ''), at!)),
      keys: his(3),
      tc: true,
      others: 'bo',
      expect: {},
    })),
    60_000,
  );
});

describe('a walk of Tab, Shift-Tab and typing over three-item lists, Track Changes on', () => {
  const lists = [
    '- one⏎- two⏎- three',
    '1. one⏎2. two⏎3. three',
    '- one⏎  - two⏎- three',
    '- one⏎- ⏎- three',
    '- [ ] one⏎- [ ] two⏎- [ ] three',
    '- one⏎- two⏎  - sub⏎- three',
    '- one⏎  - a⏎  - b⏎- three',
  ];
  const keys: Step[] = ['Tab', 'Shift-Tab', { type: 'x' }];

  /** Whether the item above the caret's line, in the file, is empty: its text only markers. */
  function emptyAbove(editor: Editor): boolean {
    const { state } = editor.view;
    const doc = state.doc;
    let n = doc.lineAt(state.selection.main.head).number - 1;
    // The item's own earlier lines (a marker line of its own, a pending change's line) are passed.
    while (n >= 1 && !/^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(doc.line(n).text)) n--;
    if (n < 1) return false;
    const text = doc
      .line(n)
      .text.replace(/<!--[^]*?-->/g, '')
      .replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?/, '');
    return text.trim() === '';
  }

  it('meets "under the empty item above" only under an empty item, and writes what reads alike', () => {
    const random = seeded(1372);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const wrong: string[] = [];
    for (let run = 0; run < fuzzCount(40); run++) {
      const list = pick(lists);
      const lines = list.split('⏎');
      const line = 1 + Math.floor(random() * (lines.length - 1));
      const text = lines[line]!;
      const marker = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?/.exec(text)![0];
      const col = marker.length + Math.floor(random() * (text.length - marker.length + 1));
      lines[line] = `${text.slice(0, col)}‸${text.slice(col)}`;
      const elsewhere = random() < 0.5;
      const doc = elsewhere ? caret(lines.join('⏎')) : `${lines.join('⏎')}⏎`;
      const steps = Array.from({ length: 4 }, () => pick(keys));
      const name = `${JSON.stringify(doc)} ${JSON.stringify(steps)}`;
      const check = (editor: Editor) => {
        for (const outdent of [false, true]) {
          const plan = planTab(editor.view.state, outdent);
          if (plan?.refusal === READS_OTHERWISE && !emptyAbove(editor)) {
            wrong.push(
              `${name}: ${outdent ? 'Shift-Tab' : 'Tab'} at ${editor.view.state.selection.main.head}`,
            );
          }
        }
      };
      const result = runScript(
        { name, doc, keys: steps, tc: true, others: 'bo', expect: {} },
        { light: true, onStep: (editor) => check(editor) },
      );
      // What the keys wrote reads alike in every order of decisions, and reads no worse than the
      // file did, stretch by stretch (the Outdent section's own difference may stay).
      const problems = invariantProblems(result);
      if (problems.decisions.length > 0) wrong.push(`${name}: decisions ${problems.decisions[0]}`);
      if (readsWorse(result.start, result.file)) wrong.push(`${name}: reads worse`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});

// On a plain three-item list: a Shift-Tab after a letter typed at the start of an item is widened
// to the list, and the caret stays after the letter, where the next one goes.
describe('his keys on a plain list', () => {
  scriptRows(
    [
      {
        name: 'at the start of the second item: every letter where it was typed',
        doc: `${LIST.replace('- Second', '- ‸Second')}⏎`,
        keys: his(2),
        tc: true,
        expect: {
          newest:
            '- First item, to indent with Tab⏎- anboSecond item, to indent and outdent⏎- Third item, to indent and outdent⏎',
        },
      },
      {
        // The widened write re-indents the sub-item after the caret: the caret stays on its line.
        name: 'at the start of an item with a sub-item: every letter where it was typed',
        doc: '- one⏎- ‸two⏎  - child⏎- three⏎',
        keys: his(2),
        tc: true,
        expect: { newest: '- one⏎- anbotwo⏎  - child⏎- three⏎' },
      },
      {
        name: 'at the start of a nested item: every letter where it was typed',
        doc: '- one⏎  - a⏎  - ‸b⏎- three⏎',
        keys: his(2),
        tc: true,
        expect: { newest: '- one⏎  - a⏎  - anbob⏎- three⏎' },
      },
      {
        name: 'in the middle of an item with a sub-item',
        doc: '- one⏎- tw‸o⏎  - child⏎- three⏎',
        keys: his(2),
        tc: true,
        expect: { newest: '- one⏎- twanboo⏎  - child⏎- three⏎' },
      },
    ],
    60_000,
  );
});
