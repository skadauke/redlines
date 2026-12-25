// @whole-tree: reads every source of packages/format/src for a lazy marker in a repeated group
// A marker read by a regex ends at the first `-->` after its `<!--`, as a reader reads it (format
// §2.1, §2.5: a payload never holds `--`). Read with a lazy `[^]*?` inside a repeated group, a
// marker can also end at any later `-->`, and a line of many markers that the regex does not
// match is tried in every way of splitting it: twice the work for each marker that touches the
// one before it (#2629). A replay session of four people never ended on one such line.

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { openerPastNewItem } from './opener-nested.ts';
import { parse } from './parse.ts';
import { bo, context, problemsOf } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const here = new URL('./', import.meta.url);

/** A deterministic stand-in for `crypto.getRandomValues`, for writes that draw many ids. */
function bytes(seed: number): (n: number) => Uint8Array {
  let s = seed >>> 0;
  return (n) =>
    Uint8Array.from(
      { length: n },
      () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), s >>> 24),
    );
}

/** An item's line: another person's comment that starts where a deletion starts, then `k` places
 * where a deletion follows an insertion's closer, and a word at the end. */
function line(k: number, item = true): string {
  let units = '';
  for (let i = 0; i < k; i++) {
    const n = (i * 7 + 3).toString(27).padStart(3, 'b').replace(/[01]/g, 'z').slice(-3);
    units += ` word <!--ins k${n}-->new<!--/k${n}--><!--del m${n} old-->`;
  }
  return `${item ? '- ' : ''}One <!--cmt c2dk--><!--del b2zz gone-->two<!--/c2dk-->${units} end.`;
}

/** The least time, in ms, of `runs` batches of `times` calls of `run`. */
function least(run: () => void, times: number, runs = 5): number {
  let best = Infinity;
  for (let r = 0; r < runs; r++) {
    const t = performance.now();
    for (let i = 0; i < times; i++) run();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

describe('a marker read by a regex ends at its first -->', () => {
  /** The sites left as they were, each with its reason: a new one fails the scan. */
  const LEFT_OUT: Record<string, string> = {
    // Its callers (untrackedFormat's path) met a line of an insertion's whole paragraph, which the
    // old reading takes for markers only, and what they write with the new reading is not yet
    // shown to be the same (#2632).
    'fine-crossing.ts:LINE_LEAD': '#2632',
    // carryFenceOpeners finds the first of the change's own openers by the order a lazy run of
    // markers is tried in, which no one-pass regex is known to keep exactly; it reads the writer's
    // own insert, not the file (#2632).
    'track.ts:opener': '#2632',
    // Nothing follows the repeat, so a line is never split again: the first marker that ends is
    // kept, and the repeat stops where the next one doesn't start.
    'format-blocks.ts:firstText': 'not exponential',
  };

  it('no regex of the format reads a marker lazily inside a repeated group', () => {
    // A lazy marker: `<!--`, then any of `.`, `[^]`, `[\s\S]` or a class such as `[^\r\n]`
    // repeated lazily, then `-->`; or a payload so read before `-->`.
    const lazy = /<!--(?:\.|\[[^\]]*\])[*+]\?-->|\(\?: (?:\.|\[[^\]]*\])[*+]\?\)\?-->/g;
    const found: string[] = [];
    for (const name of readdirSync(here)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
      const lines = readFileSync(new URL(name, here), 'utf8').split('\n');
      lines.forEach((text, i) => {
        for (const token of text.matchAll(lazy)) {
          const at = token.index;
          // The group around the token, and what follows its close.
          let depth = 0;
          let open = -1;
          for (let j = at - 1; j >= 0; j--) {
            if (text[j] === ')' && text[j - 1] !== '\\') depth++;
            if (text[j] === '(' && text[j - 1] !== '\\') {
              if (depth === 0) {
                open = j;
                break;
              }
              depth--;
            }
          }
          if (open < 0) continue;
          depth = 0;
          for (let j = open; j < text.length; j++) {
            if (text[j] === '(' && text[j - 1] !== '\\') depth++;
            if (text[j] === ')' && text[j - 1] !== '\\' && --depth === 0) {
              // Repeated: `*`, `+` or `{n,}`, or inside a group that is.
              if (/^\)*(?:[*+]|\{\d+,\d*\})/.test(text.slice(j + 1))) {
                // Named by the const it is written into, on its line or up to three above.
                const named = [0, 1, 2, 3]
                  .map((k) => /^\s*(?:export )?const (\w+) =/.exec(lines[i - k] ?? '')?.[1])
                  .find((it) => it !== undefined);
                found.push(named ? `${name}:${named}` : `${name}:${i + 1}`);
              }
              break;
            }
          }
        }
      });
    }
    expect([...new Set(found)].sort()).toEqual(Object.keys(LEFT_OUT).sort());
  });

  // The rule of #1570 reads the line a Return leaves: comment openers at its end, then other
  // markers. Its regex runs on every write with a line break in its changes (the ledger's has one).
  for (const [eol, label] of [
    ['\n', 'LF'],
    ['\r\n', 'CRLF'],
  ] as const) {
    it(`an item's line of many touching markers costs in proportion to its markers (${label})`, () => {
      const cost = (k: number) => {
        const text = `${line(k)}${eol}`;
        const changes = [
          { from: text.length - eol.length, to: text.length - eol.length, insert: `${eol}- ` },
        ];
        // The line ends in a word: the changes are as they were.
        expect(openerPastNewItem(text, changes)).toEqual(changes);
        return least(() => openerPastNewItem(text, changes), 20);
      };
      // Twice the markers is about twice the work (it was 2^10 times the work: 2 per marker).
      const ratio = cost(20) / Math.max(cost(10), 0.05);
      expect(ratio).toBeLessThan(16);
      // So that 28 and 40 end, where they took minutes and hours.
      for (const k of [28, 40]) {
        const text = `${line(k)}${eol}`;
        const changes = [
          { from: text.length - eol.length, to: text.length - eol.length, insert: `${eol}- ` },
        ];
        expect(openerPastNewItem(text, changes)).toEqual(changes);
      }
    });

    it(`a paragraph's line is no item's, and costs as little (${label})`, () => {
      const cost = (k: number) => {
        const text = `${line(k, false)}${eol}`;
        const changes = [
          { from: text.length - eol.length, to: text.length - eol.length, insert: `${eol}${eol}` },
        ];
        expect(openerPastNewItem(text, changes)).toEqual(changes);
        return least(() => openerPastNewItem(text, changes), 20);
      };
      expect(cost(20) / Math.max(cost(10), 0.05)).toBeLessThan(16);
      const text = `${line(40, false)}${eol}`;
      const changes = [
        { from: text.length - eol.length, to: text.length - eol.length, insert: `${eol}${eol}` },
      ];
      expect(openerPastNewItem(text, changes)).toEqual(changes);
    });
  }

  it('the replay session that never ended: a replacement across stacked changes of four people', () => {
    // The text a simulated session of four people had reached (synthetic words and ids), and the
    // replacement of one of them across many of the others' changes.
    const text = readFileSync(new URL('fixtures/replay-hot-70.md', here), 'utf8');
    const before = parse(text);
    expect(problemsOf(before)).toEqual([]);
    expect(before.marks.length).toBeGreaterThan(40);
    const edit = { from: 588, to: 662, insert: 'eb014' };
    const after = applyChanges(
      text,
      trackedEdits(text, [edit], { ...context(bo), random: bytes(7) }).changes,
    );
    const read = parse(after);
    // Nobody's mark loses its entry, and everyone else's marks are still there.
    expect(read.warnings.filter((w) => w.code === 'missing-entry')).toEqual([]);
    const ids = new Set(read.marks.map((mark) => mark.id));
    for (const mark of before.marks) {
      if (before.ledger.marks[mark.id]?.by !== 'bo') expect(ids.has(mark.id), mark.id).toBe(true);
    }
  });
});
