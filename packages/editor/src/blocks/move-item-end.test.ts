// @vitest-environment happy-dom
// ⌫ over a selection from inside a moved list item's copy past its end, into the paragraph after
// the list (format §3.14, #1831). The keys write what the format library writes: a replacement of
// the unit that holds the whole move, the move in its old text, linked, so that every order of the
// decisions reads alike once a change of another person's is in the copy too.
import { describe, expect, it } from 'vitest';
import { parse, payloadMarksOf } from '@redlines/format';
import { runScript } from './script.ts';

/** Bo's pending move of `- beta old two` down past `- gamma three`, with its ledger. */
const MOVED = [
  'Intro.⏎⏎- alpha one⏎- <!--del p9kt beta old two\\n- -->⏎  gamma three<!--ins jk7d-->',
  '<!--split zktk-->⏎- beta old t[wo<!--/jk7d-->⏎⏎La]st.⏎⏎⏎',
  '<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada Lovelace}⏎  bo: {name: Bo Chen}⏎marks:⏎',
  '  p9kt: {by: bo, at: 2026-10-31T09:00Z, group: s77m, move: jk7d}⏎',
  '  jk7d: {by: bo, at: 2026-10-31T09:00Z, group: s77m, move: p9kt}⏎',
  '  zktk: {by: bo, at: 2026-10-31T09:00Z, group: s77m}⏎-->⏎',
].join('');

/** The same, after Ada typed `new ` in the copy: her insertion splits Bo's in two. */
const TYPED = MOVED.replace(
  '- beta old t[wo<!--/jk7d-->',
  '- beta <!--/jk7d--><!--ins tnv3-->new <!--/tnv3--><!--ins jk7d-->old t[wo<!--/jk7d-->',
).replace('group: s77m}⏎-->⏎', 'group: s77m}⏎  tnv3: {by: ada, at: 2026-10-31T09:00Z}⏎-->⏎');

const cases: [string, string, string][] = [
  ['⌫ over the copy’s end', MOVED, '- beta old tst.'],
  ['⌫ over the copy’s end, after typing in it', TYPED, '- beta new old tst.'],
];

describe('a deletion from a moved list item’s copy past its end replaces the whole move (#1831)', () => {
  for (const [label, doc, joined] of cases) {
    it(label, () => {
      const result = runScript(
        { name: label, doc, keys: ['Backspace'], tc: true, expect: {} },
        { light: true },
      );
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
      expect(result.file).toContain(joined);
    });
  }
});
