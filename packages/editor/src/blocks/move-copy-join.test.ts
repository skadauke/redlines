// @vitest-environment happy-dom
// ⌫ at the start of a moved block's copy, and ⌦ at the end of the block before it, join that block to
// the copy (format §3.14, #1517). The join can't go back with the copy, and rejecting the move would
// take it away with the copy, so the keys write what the format library writes: a replacement of the
// unit that holds the whole move, the move in its old text, linked.
import { describe, expect, it } from 'vitest';
import { parse, payloadMarksOf } from '@redlines/format';
import { runScript, type Step } from './script.ts';

/** Bo's pending move of `Two old words.` down past `Next paragraph.`, with its ledger. */
const MOVED = [
  '## Notes⏎⏎<!--del p9kt Two old words.\\n\\n-->⏎⏎Next paragraph.CARET_A⏎⏎<!--ins jk7d-->⏎⏎',
  'CARET_BTwo old words.<!--/jk7d--><!--split zktk-->⏎⏎Last.⏎⏎⏎',
  '<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada Lovelace}⏎  bo: {name: Bo Chen}⏎marks:⏎',
  '  p9kt: {by: bo, at: 2026-10-31T09:00Z, group: s77m, move: jk7d}⏎',
  '  jk7d: {by: bo, at: 2026-10-31T09:00Z, group: s77m, move: p9kt}⏎',
  '  zktk: {by: bo, at: 2026-10-31T09:00Z, group: s77m}⏎-->⏎',
].join('');

const cases: [string, string, Step[]][] = [
  [
    '⌫ at the start of the copy',
    MOVED.replace('CARET_A', '').replace('CARET_B', '‸'),
    ['Backspace'],
  ],
  [
    '⌦ at the end of the block before it',
    MOVED.replace('CARET_A', '‸').replace('CARET_B', ''),
    ['Delete'],
  ],
];

describe('a join into a moved block’s copy replaces the whole move (#1517)', () => {
  for (const [label, doc, keys] of cases) {
    it(label, () => {
      const result = runScript({ name: label, doc, keys, tc: true, expect: {} }, { light: true });
      expect(result.refusals).toEqual([]);
      const read = parse(result.file);
      expect(read.warnings).toEqual([]);
      // Ada's replacement is the one change at the top; Bo's move is in its old text, both halves,
      // each naming the other.
      expect(read.marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual(['sub ada']);
      const held = payloadMarksOf(read).map((found) => found.mark);
      const del = held.find((mark) => mark.kind === 'del' && mark.entry.move !== undefined);
      const ins = held.find((mark) => mark.kind === 'ins' && mark.entry.move !== undefined);
      expect(del?.entry.move).toBe(ins?.id);
      expect(ins?.entry.move).toBe(del?.id);
      expect(result.file).toContain('Next paragraph.Two old words.');
    });
  }
});
