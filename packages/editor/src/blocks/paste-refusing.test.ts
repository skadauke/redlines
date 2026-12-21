// @vitest-environment happy-dom
// A paste of list items goes in whole or not at all (#2107), whichever of its steps the tracked
// layer refuses. Here the format's writes refuse from their k-th call on, for every k up to past the
// last one a paste makes, in every shape: after each paste, either all of the pasted text is in the
// newest text, or the file is as it was, with a refusal said or the paste left to the text path.
import { afterEach, describe, expect, it, vi } from 'vitest';

const layer = { from: Infinity, calls: 0 };

vi.mock('@redlines/format', async (importOriginal) => {
  const format = await importOriginal<typeof import('@redlines/format')>();
  const refusing =
    <A extends unknown[], R>(write: (...args: A) => R) =>
    (...args: A): R => {
      layer.calls++;
      if (layer.calls >= layer.from) throw new format.EditError('Refused here.');
      return write(...args);
    };
  return {
    ...format,
    fineEdit: refusing(format.fineEdit),
    fineEdits: refusing(format.fineEdits),
    trackedEdit: refusing(format.trackedEdit),
    untrackedEdit: refusing(format.untrackedEdit),
    widenedFirstEdits: refusing(format.widenedFirstEdits),
  };
});

import { newestView } from '@redlines/format';
import { createEditor, type Editor } from '../index.ts';
import { LIST_PASTE_TAKEN_BACK, pasteListItems } from './keys.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
  layer.from = Infinity;
  layer.calls = 0;
});

const TEXT = '- pqa\n- pqb\n\npqc';

/** The shapes: a document, where the selection is, and whether Track Changes is on. */
const SHAPES: [string, string, (doc: string) => [number, number], boolean][] = [
  ['after a bare marker', '- one\n-', (d) => [d.length, d.length], true],
  [
    'over a selection, off',
    '- one two\n- three\n',
    (d) => [d.indexOf('two'), d.indexOf('two') + 3],
    false,
  ],
  [
    'over a selection, on',
    '- one two\n- three\n',
    (d) => [d.indexOf('two'), d.indexOf('two') + 3],
    true,
  ],
  [
    "at an item's end, off",
    '- one\n- two\n- three\n',
    (d) => [d.indexOf('two') + 3, d.indexOf('two') + 3],
    false,
  ],
  [
    "at an item's end, on",
    '- one\n- two\n- three\n',
    (d) => [d.indexOf('two') + 3, d.indexOf('two') + 3],
    true,
  ],
  [
    "at an item's start, on",
    '- one\n- two\n- three\n',
    (d) => [d.indexOf('two'), d.indexOf('two')],
    true,
  ],
  [
    "in an item's middle, on",
    '- one\n- two\n- three\n',
    (d) => [d.indexOf('two') + 1, d.indexOf('two') + 1],
    true,
  ],
  [
    "in an item's middle, off",
    '- one\n- two\n- three\n',
    (d) => [d.indexOf('two') + 1, d.indexOf('two') + 1],
    false,
  ],
];

function run(doc: string, [from, to]: [number, number], tracking: boolean, k: number) {
  const notices: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking,
    onNotice: (message) => notices.push(message),
  });
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: from, head: to } });
  const start = editor.getDoc();
  layer.calls = 0;
  layer.from = k;
  const taken = pasteListItems(editor.view, TEXT);
  layer.from = Infinity;
  const end = editor.getDoc();
  const newest = newestView(end).text;
  const whole = /pqa[^]*pqb[^]*pqc/.test(newest);
  const none = end === start;
  return { taken, whole, none, notices, calls: layer.calls, newest };
}

describe('a list paste goes in whole or not at all, whatever the tracked layer refuses (#2107)', () => {
  for (const [name, doc, at, tracking] of SHAPES) {
    it(name, () => {
      const half: string[] = [];
      let last = 0;
      for (let k = 1; k <= 30; k++) {
        const r = run(doc, at(doc), tracking, k);
        last = Math.max(last, r.calls);
        const ok = r.whole || (r.none && (!r.taken || r.notices.length > 0));
        if (!ok)
          half.push(`k=${k} taken=${r.taken} ${JSON.stringify(r.newest)} ${r.notices.join('|')}`);
        if (r.none && r.taken && r.notices.includes(LIST_PASTE_TAKEN_BACK)) {
          // Taken back: nothing of it is left, not even the space after a bare marker.
          expect(r.newest.includes('pq')).toBe(false);
        }
        if (k > r.calls + 1) break;
      }
      expect(half).toEqual([]);
      // Every step was refused in turn: k went past the last write the paste makes.
      expect(last).toBeGreaterThan(0);
    });
  }
});
