// What the old opener's repair (#1974) costs a keystroke: nothing outside the list that holds the
// opener, and inside it, a reading of that list alone, never of the file. micromark's reads are
// counted, with the length of what each reads, through a spy, for a letter typed with Track
// Changes on and off.

import { describe, expect, it, vi } from 'vitest';
import { applyChanges } from './changes.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { untrackedEdit } from './untracked.ts';

const reads = vi.hoisted(() => ({ count: 0, longest: 0 }));
vi.mock('./micromark-read.ts', async (original) => {
  const actual = await original<typeof import('./micromark-read.ts')>();
  const counted =
    <A extends [string]>(read: (...args: A) => string) =>
    (...args: A) => {
      reads.count++;
      reads.longest = Math.max(reads.longest, args[0].length);
      return read(...args);
    };
  return {
    ...actual,
    readHtml: counted(actual.readHtml),
    readHtmlExactly: counted(actual.readHtmlExactly),
  };
});

const paragraphs = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} of words.`).join('\n\n');

/** micromark's reads for one letter typed after `needle`, with Track Changes on or off. */
const readsFor = (
  body: string,
  ledger: Record<string, string>,
  tracked: boolean,
  needle: string,
) => {
  const text = file(body, ledger);
  const at = text.indexOf(needle) + needle.length;
  const change = { from: at, to: at, insert: 'x' };
  reads.count = 0;
  reads.longest = 0;
  applyChanges(
    text,
    tracked ? trackedEdit(text, change, context(ada, ['k3x9'])) : untrackedEdit(text, change, {}),
  );
  return { ...reads, size: text.length };
};

describe('the cost of the old opener’s repair to a keystroke (#1974)', () => {
  const plain = '- one\n- bob\n- three';
  const newForm = '- one\n- <!--ins b2cd-->\n  **bob**<!--/b2cd-->\n- three';
  const oldForm = '- one\n- <!--ins b2cd-->**bob**<!--/b2cd-->\n- three';
  // Old openers the repair leaves: white space after it, and a lazy numbered line.
  const spaced = '- one\n- <!--ins b2cd--> bob<!--/b2cd-->\n- three';
  const lazy = 'Para\n2. <!--ins b2cd-->bob<!--/b2cd-->';
  const bo = { b2cd: 'bo' };
  for (const tracked of [true, false]) {
    const tc = `Track Changes ${tracked ? 'on' : 'off'}`;
    it(`reads nothing for a key outside the list, ${tc}`, () => {
      for (const [list, ledger] of [
        [plain, {}],
        [newForm, bo],
        [oldForm, bo],
        [spaced, bo],
        [lazy, bo],
      ] as const) {
        expect(readsFor(`${list}\n\n${paragraphs}`, ledger, tracked, 'Paragraph 30').count).toBe(0);
      }
    });

    it(`reads nothing for a key in a list whose old opener stays, ${tc}`, () => {
      expect(readsFor(`${spaced}\n\n${paragraphs}`, bo, tracked, 'three').count).toBe(0);
    });

    it(`reads only the list for a key in it, ${tc}`, () => {
      const items = Array.from({ length: 200 }, (_, i) => `- item ${i} of words`).join('\n');
      const list = `${items}\n- <!--ins b2cd-->**bob**<!--/b2cd-->\n- three`;
      const body = `${paragraphs}\n\n${list}\n\n${paragraphs}`;
      const result = readsFor(body, bo, tracked, 'item 100');
      expect(result.count).toBeGreaterThan(0);
      // (The list and the ledger: never the paragraphs around it.)
      expect(result.longest).toBeLessThan(list.length + 200);
      expect(result.size).toBeGreaterThan(list.length + 1000);
    });
  }
});
