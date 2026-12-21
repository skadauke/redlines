// @vitest-environment happy-dom
// A paste of list items goes in in steps, joined into one step to undo: after a bare marker, the
// space and then the items; over a selection, the deletion and then the items; and what followed
// the list after the items. Each is probed before the first step, but a later step can still have
// no plan, or be refused, on the state the steps before it made. There what it was to write goes in
// as text: nothing pasted is dropped (#2107). The plans are made to fail here as they would.
import { afterEach, describe, expect, it, vi } from 'vitest';

/** How a plan fails: no plan, a refusal, or a question (a refusal the person is asked about). */
type How = 'none' | 'refused' | 'asked';

/** Which call of each plan fails, and how. */
const failing = {
  list: { call: 0, how: 'none' as How },
  rest: { call: 0, how: 'none' as How },
};
const calls = { list: 0, rest: 0 };

vi.mock('./paste.ts', async (importOriginal) => {
  const paste = await importOriginal<typeof import('./paste.ts')>();
  const fail = <T extends object>(plan: T | null, which: 'list' | 'rest'): T | null => {
    calls[which]++;
    if (calls[which] !== failing[which].call || !plan) return plan;
    const how = failing[which].how;
    if (how === 'none') return null;
    const refused = { ...plan, refusal: 'This edit is refused.' };
    return how === 'refused' ? refused : { ...refused, untracked: plan };
  };
  return {
    ...paste,
    planListPaste: (...args: Parameters<typeof paste.planListPaste>) =>
      fail(paste.planListPaste(...args), 'list'),
    planRest: (...args: Parameters<typeof paste.planRest>) => fail(paste.planRest(...args), 'rest'),
  };
});

import { createEditor, type Editor } from '../index.ts';
import { pasteListItems } from './keys.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
  failing.list = { call: 0, how: 'none' };
  failing.rest = { call: 0, how: 'none' };
  calls.list = 0;
  calls.rest = 0;
});

function paste(doc: string, from: number, to: number, text: string, tracking: boolean) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking,
  });
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: from, head: to } });
  const taken = pasteListItems(editor.view, text);
  // The newest text, without the marks and the ledger.
  const newest = editor
    .getDoc()
    .replace(/\n*<!-- redlines[^]*$/, '')
    .replace(/<!--del [^]*?-->|<!--sub [^]*?-->|<!--\/?[a-z0-9 ]*-->/g, '');
  return { taken, newest };
}

const TEXT = '- pqa\n- pqb\n\npqc';

describe('what followed the list, where its plan is not made (#2107)', () => {
  // Not at the caret, which has the rest of the item's text after it with Track Changes on: after
  // the last pasted item's line. Asked about, it goes there too: a question in the middle of a paste
  // would leave the items made and the rest to an answer.
  for (const how of ['refused', 'asked'] as const) {
    for (const [where, offset] of [
      ['start', 0],
      ['middle', 1],
      ['end', 3],
    ] as const) {
      for (const tracking of [true, false]) {
        it(`${how}, at an item's ${where}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
          failing.rest = { call: 1, how };
          const doc = '- one\n- two\n- three\n';
          const at = doc.indexOf('two') + offset;
          const { taken, newest } = paste(doc, at, at, TEXT, tracking);
          expect(taken).toBe(true);
          expect(newest).toMatch(/pqa[^]*pqb[^]*\n\npqc\n/);
          // The item's text stays whole in its item, and nothing is glued to the rest.
          expect(newest).toMatch(where === 'middle' ? /- t[^]*wo/ : /- (?:pqb)?two|two\n/);
          expect(newest).not.toMatch(/pqc[a-z]/);
        });
      }
    }
  }
});

describe('a later step of a list paste that writes nothing (#2107)', () => {
  for (const how of ['none', 'refused'] as const) {
    it(`after a bare marker's space, the items (${how}): the paste goes in as text`, () => {
      // The probe's plan is the first call, the real one the second.
      failing.list = { call: 2, how };
      const doc = '- one\n-';
      const { taken, newest } = paste(doc, doc.length, doc.length, TEXT, true);
      expect(taken).toBe(true);
      // All of it, in order, after the space (the tracked write puts its opener under the bullet).
      expect(newest).toMatch(/^- one\n- [^]*- pqa\n- pqb\n\npqc$/);
    });

    it(`over a selection, the items (${how}): the paste goes in as text`, () => {
      failing.list = { call: 2, how };
      const doc = '- one two\n- three\n';
      const from = doc.indexOf('two');
      const { taken, newest } = paste(doc, from, from + 3, TEXT, false);
      expect(taken).toBe(true);
      expect(newest).toBe(`- one ${TEXT}\n- three\n`);
    });

    for (const tracking of [false, true]) {
      it(`what followed the list (${how}, Track Changes ${tracking ? 'on' : 'off'}): it goes in as text`, () => {
        failing.rest = { call: 1, how };
        const doc = '- one\n- two\n- three\n';
        const at = doc.indexOf('two') + 3;
        const { taken, newest } = paste(doc, at, at, TEXT, tracking);
        expect(taken).toBe(true);
        expect(newest).toContain('- two\n- pqa\n- pqb');
        expect(newest).toContain('pqc');
      });
    }
  }
});
