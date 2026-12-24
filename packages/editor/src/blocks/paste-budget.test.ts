// @vitest-environment happy-dom
// One paste of list items waits for the parser at most once, for one budget in all (#2091): every
// step of the paste (whether the list holds tasks, the items' plan, the plan again after a space,
// what followed the list) takes from the same time. Here the parser never finishes: a stand-in
// for it spends the time it is given on a clock of the test's, and the list is read from its lines.
import { afterEach, describe, expect, it, vi } from 'vitest';

const clock = { now: 0, given: [] as number[] };

vi.mock('@codemirror/language', async (importOriginal) => {
  const language = await importOriginal<typeof import('@codemirror/language')>();
  return {
    ...language,
    ensureSyntaxTree: (...args: Parameters<typeof language.ensureSyntaxTree>) => {
      const timeout = args[2] ?? 50;
      // A reader that waits for the parse through its block (`treeThrough`, #2115) gets it: it
      // has no budget to take from the paste's.
      if (timeout === Infinity) return language.ensureSyntaxTree(...args);
      clock.given.push(timeout);
      clock.now += timeout;
      return null;
    },
  };
});

import { createEditor, type Editor } from '../index.ts';
import { pasteListItems } from './keys.ts';
import { PARSE_BUDGET } from './paste.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function paste(doc: string, caret: number, text: string, tracking: boolean) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking,
  });
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: caret } });
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  clock.now = 1000;
  clock.given = [];
  const pasted = pasteListItems(editor.view, text);
  return { pasted, doc: editor.view.state.doc.toString(), spent: clock.now - 1000 };
}

describe('one paste, one budget for the parser (#2091)', () => {
  const doc = '- one\n- two\n- three\n\nAfter.\n';
  for (const tracking of [false, true]) {
    it(`a list and a paragraph after it, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const {
        pasted,
        doc: after,
        spent,
      } = paste(doc, doc.indexOf('two') + 3, '- pqa\n- pqb\n\npqc', tracking);
      // The paste's own waits come to the budget at most; each of the editor's other readers of the
      // tree with a budget gives the parser at most 50 ms.
      const own = clock.given.filter((ms) => ms !== 50);
      expect(own.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(PARSE_BUDGET);
      expect(own.slice(1).every((ms) => ms === 0)).toBe(true);
      expect(spent).toBeLessThanOrEqual(
        PARSE_BUDGET + 50 * clock.given.filter((ms) => ms === 50).length,
      );
      // The items went in as items, and what followed them right after them, the rest of the list
      // after it (#2342): no text pasted as it is.
      expect(pasted).toBe(true);
      expect(after.replace(/<!--[^]*?-->/g, '')).toContain(
        '- two\n- pqa\n- pqb\n\npqc\n\n- three\n\nAfter.',
      );
    });
  }
});
