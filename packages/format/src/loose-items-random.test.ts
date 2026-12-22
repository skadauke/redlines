// Keys in the later paragraphs of loose list items (#2204): an item's own line four blank lines up
// or more, with other people's pending changes near the key. No generator drew such an item before,
// and a reading that gave up three blank lines up ('unread') widened writes that needed no
// widening, which took Bo's pending change into Ada's replacement. The narrowed readings
// (`readsOtherMicromark` on the paragraphs a key is in, `ordersReadNear` on the paragraphs a write is
// in) must read as the whole file does, and the file as its newest view.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, looseItemsDocument, seeded } from './random-docs.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';
import { ordersReadNear, readsOtherMicromark } from './widen.ts';

const IDS = ['zcxq', 'zcxr', 'zcxs', 'zcxt'];
const KEYS = ['x', '*', '\n\n', ''] as const;

/** Where `changes` are in the file they make: the first and the last position written. */
function writtenRange(changes: readonly TextChange[]): [number, number] {
  let delta = 0;
  let first = Infinity;
  let last = 0;
  for (const change of changes.toSorted((a, b) => a.from - b.from)) {
    first = Math.min(first, change.from + delta);
    last = Math.max(last, change.from + delta + change.insert.length);
    delta += change.insert.length - (change.to - change.from);
  }
  return [first, last];
}

/** Whether the line at `line` is a nested item's, or under one: the item line it belongs to is
 * indented. */
function inNestedItem(text: string, line: number): boolean {
  const indent = /^ */.exec(text.slice(line))![0].length;
  if (/^ +(?:[-*+]|\d+\.) /.test(text.slice(line))) return true;
  for (let at = text.lastIndexOf('\n', line - 2); at >= 0; at = text.lastIndexOf('\n', at - 1)) {
    const above = text.slice(at + 1, text.indexOf('\n', at + 1));
    const own = /^ */.exec(above)![0].length;
    if (above.trim() === '' || own >= indent) continue;
    return /^ *(?:[-*+]|\d+\.) /.test(above) && own > 0;
  }
  return false;
}

describe('keys in the later paragraphs of loose items', () => {
  it('are read near as the whole file reads them', () => {
    let pressed = 0;
    let ordersCompared = 0;
    for (let seed = 1; seed <= fuzzCount(40); seed++) {
      const random = seeded(seed * 11 + 3);
      const below = (n: number) => Math.floor(random() * n);
      const text = looseItemsDocument(random);
      if (parse(text).warnings.length > 0) continue;
      const view = newestView(text);
      // The later paragraphs: lines that start with spaces after a blank line.
      const starts: number[] = [];
      for (
        let at = view.text.indexOf('\n\n  ');
        at >= 0;
        at = view.text.indexOf('\n\n  ', at + 1)
      ) {
        starts.push(at + 2);
      }
      for (let step = 0; step < 8 && starts.length > 0; step++) {
        const line = starts[below(starts.length)]!;
        const end = view.text.indexOf('\n', line);
        // (in the text, after the indentation, which a letter typed into goes after)
        const start = line + (/^ */.exec(view.text.slice(line))?.[0].length ?? 0);
        const at = start + below((end < 0 ? view.text.length : end) - start + 1);
        const key = KEYS[below(KEYS.length)]!;
        // (Return in a nested item, on its own line or in its paragraphs, writes text that ends
        // the list, at the Epic too: #2291)
        if (key === '\n\n' && inNestedItem(view.text, line)) continue;
        const edit =
          key === '' ? { from: at, to: at + 1, insert: '' } : { from: at, to: at, insert: key };
        if (edit.to > view.text.length) continue;
        const source = {
          ...edit,
          from: view.map.toSource(edit.from, 1),
          to: view.map.toSource(edit.to, -1),
        };
        if (source.to < source.from) continue;
        let changes: readonly TextChange[];
        try {
          changes = trackedEdits(text, [source], context(ada, IDS)).changes;
        } catch (error) {
          if (error instanceof EditError) continue;
          throw error;
        }
        pressed++;
        const label = `seed ${seed} step ${step}: ${JSON.stringify(key)} at ${source.from}`;
        expect(readsOtherMicromark(text, changes), `${label}: the key's reading`).toBe(
          readsOtherMicromark(text, changes, true),
        );
        const after = applyChanges(text, changes);
        expect(readsAsNewest(after), `${label}: reads as its newest view`).toBe(true);
        const whole = ordersReadNear(after, 0, parse(after).ledgerRange?.from ?? after.length);
        if (whole === 'unread') continue;
        const [first, last] = writtenRange(changes);
        expect(ordersReadNear(after, first, last), `${label}: the orders near it`).toBe(whole);
        ordersCompared++;
      }
    }
    expect(pressed).toBeGreaterThan(100);
    expect(ordersCompared).toBeGreaterThan(50);
  }, 600_000);
});
