// @vitest-environment happy-dom
// Shift-Tab on a nested item with a sibling item above it, with another person's pending mark in
// its text and Track Changes on (#2610). The fine form can't be written beside their mark, and the
// list's replacement that stood in for it took their mark into the author's old text, where it was
// no longer live: their suggestion folded into the author's. The key asks now, as it does for the
// first item of the list, and writes nothing. Where their mark is a block away, the fine form is
// written as it was. Track Changes off, the plain write keeps their mark.
import { appendFileSync } from 'node:fs';
import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { problemsOf } from '../../../format/src/test-helpers.ts';
import { runScript, type Step } from './script.ts';
import PINS from './outdent-theirs.json' with { type: 'json' };

const IDS = ['k7nj', 'd4nj', 'thgm', 'zbb9', 'k8nj', 'k9nj'];
const ASKED = 'Accept or reject the changes in this paragraph first.';
const WORD: Step[] = [{ type: 'w' }, { type: 'o' }];
const DUMP = process.env['OUTDENT_DUMP'];

/** Bo's replacement and Bo's insertion, on the item's line. */
const THEIRS = { sub: '<sub plan>note</sub>', ins: '<ins>note</ins>' } as const;

interface Row {
  name: string;
  doc: string;
  keys: Step[];
  tc: boolean;
  /** Whether the key asks (and writes nothing). */
  asks: boolean;
}

const rows: Row[] = [];
for (const [how, mark] of Object.entries(THEIRS)) {
  const shapes: [string, string][] = [
    ['plain list, a sibling above', `- gamma⏎  - note gamma⏎  - ‸text ${mark} beta`],
    [
      'mixed bullets, a sibling above',
      `+ gamma⏎  - note gamma⏎  + ‸text ${mark} beta⏎  * gamma plan`,
    ],
    ['quoted list, a sibling above', `> - gamma⏎>   - note gamma⏎>   - ‸text ${mark} beta`],
    [
      'quoted mixed bullets (seed 8)',
      `> + gamma⏎>   - note gamma⏎>   + ‸text ${mark} beta⏎>   * gamma plan`,
    ],
    ['plain list, CRLF', `- gamma\r\n  - note gamma\r\n  - ‸text ${mark} beta\r\n`],
  ];
  for (const [shape, doc] of shapes) {
    rows.push({
      name: `${shape}, their ${how}: Shift-Tab`,
      doc,
      keys: ['Shift-Tab'],
      tc: true,
      asks: true,
    });
    rows.push({
      name: `${shape}, their ${how}: Shift-Tab, a word`,
      doc,
      keys: ['Shift-Tab', ...WORD],
      tc: true,
      asks: true,
    });
  }
  rows.push({
    name: `plain list, their ${how}, Track Changes off`,
    doc: `- gamma⏎  - note gamma⏎  - ‸text ${mark} beta`,
    keys: ['Shift-Tab', ...WORD],
    tc: false,
    asks: false,
  });
  rows.push({
    name: `plain list, their ${how} a block before and a block after`,
    doc: `other ${mark}⏎⏎- gamma⏎  - note gamma⏎  - ‸text beta⏎⏎after ${mark}`,
    keys: ['Shift-Tab', ...WORD],
    tc: true,
    asks: false,
  });
  rows.push({
    name: `first item of the list, their ${how}`,
    doc: `- gamma⏎  - ‸text ${mark} beta⏎  - note gamma`,
    keys: ['Shift-Tab'],
    tc: true,
    asks: true,
  });
}

const pins = PINS as Record<string, string>;

describe("Shift-Tab on a nested item, another person's mark on its line (#2610)", () => {
  for (const row of rows) {
    it(row.name, () => {
      const result = runScript(
        {
          name: row.name,
          doc: row.doc,
          keys: row.keys,
          tc: row.tc,
          expect: {},
          ids: IDS,
          others: 'bo',
        },
        { light: true },
      );
      const before = parse(result.start);
      const after = parse(result.file);
      // The starting file holds Bo's marks, every one of them parsed.
      const bos = before.marks.filter((mark) => mark.entry.by === 'bo').map((mark) => mark.id);
      expect(bos.length).toBeGreaterThan(0);
      expect(problemsOf(before)).toEqual([]);
      if (DUMP) {
        appendFileSync(DUMP, JSON.stringify([row.name, result.file]) + '\n');
        return;
      }
      // Every mark of Bo's stays live: none is taken into another mark's text.
      const live = new Set(after.marks.map((mark) => mark.id));
      expect(bos.filter((id) => !live.has(id))).toEqual([]);
      const missing = (p: string[]) => p.filter((w) => w.startsWith('missing-entry'));
      expect(missing(problemsOf(after))).toEqual(missing(problemsOf(before)));
      if (row.asks) {
        expect(result.refusals[0]).toBe(ASKED);
        if (row.keys.length === 1) expect(result.file).toBe(result.start);
      } else {
        expect(result.refusals).toEqual([]);
      }
      expect(result.file).toBe(pins[row.name]);
    });
  }
});
