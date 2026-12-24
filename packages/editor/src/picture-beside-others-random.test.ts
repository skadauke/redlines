// @vitest-environment happy-dom
// A picture pasted at a random caret beside Bo's pending change, with Track Changes on and off, as
// the host adds it (#2443 review): written, or refused and said, never nothing; where written, Bo's
// change is as it was and every order of deciding gives his file, with the picture where Ada's is
// accepted. `REDLINES_FUZZ` sets the number of draws.
import { newestView } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { fuzzCount, fuzzTimeout, seeded } from '../../format/src/random-docs.ts';
import {
  askerOf,
  bos,
  byBo,
  carets,
  holdsInEveryOrder,
  make,
  pasteAsHost,
  PICTURE,
} from './picture-beside-others-check.ts';

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  bq4k: {by: bo, at: 2026-12-22T09:30Z}\n-->\n';
const THREAD =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\ncomments:\n  bq4k:\n    by: bo\n    at: 2026-12-22T09:30Z\n    text: |-\n      A note.\n-->\n';

const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)]!;

/** Bo's mark on `word`, of a drawn kind, and the ledger it needs. */
function bo(random: () => number, word: string): { text: string; ledger: string } {
  return pick(random, [
    { text: `<!--ins bq4k-->${word}<!--/bq4k-->`, ledger: LEDGER },
    { text: `<!--del bq4k ${word}-->`, ledger: LEDGER },
    { text: `<!--cmt bq4k-->${word}<!--/bq4k-->`, ledger: THREAD },
  ]);
}

/** Bo's changes of blocks, written by the editor as he typed them: a new item, a split, a new
 * paragraph. Made once. */
let typed: string[] | null = null;
function byBoTyped(): string[] {
  typed ??= [
    byBo('- a\n- b\n- c\n', 12, '- x\n'),
    byBo('- a\n- b\n- c\n', 4, '- x\n'),
    byBo('- a\n\n- b\n\n- c\n', 5, '- x\n\n'),
    byBo('Lead.\n\nEnd.\n', 5, "\n\nBo's paragraph."),
    byBo('- one\n- two\n', 11, "\n\nBo's paragraph."),
    byBo('Alpha beta gamma.\n', 6, '\n\n'),
  ];
  return typed;
}

/** A document of a few blocks, Bo's mark in the text of one of them, never at an item's start; or
 * one of the blocks Bo typed (`byBoTyped`). */
function draw(random: () => number): string {
  if (random() < 0.35) return pick(random, byBoTyped());
  const shapes = [
    (w: string) => `Alpha ${w} gamma.`,
    (w: string) => `- one\n- two ${w}\n- three`,
    (w: string) => `- one\n\n- two ${w}\n\n- three`,
    (w: string) => `1. one\n2. two ${w}\n3. three`,
    (w: string) => `> Quoted ${w} line.`,
    (w: string) => `- one\n  - inner ${w}\n- three`,
  ];
  const plain = ['Lead paragraph.', '- a\n- b', '> A quote.', '## A heading', '1. x\n2. y'];
  const mark = bo(random, pick(random, ['beta', 'two words']));
  const blocks: string[] = [];
  const count = 1 + Math.floor(random() * 3);
  const at = Math.floor(random() * count);
  for (let n = 0; n < count; n++) {
    blocks.push(n === at ? pick(random, shapes)(mark.text) : pick(random, plain));
  }
  return blocks.join('\n\n') + '\n' + mark.ledger;
}

const DRAWS = fuzzCount(30);

describe('a picture beside Bo’s change, at random', () => {
  it(
    `${DRAWS} draws`,
    async () => {
      const random = seeded(2443);
      for (let n = 0; n < DRAWS; n++) {
        const start = draw(random);
        const tracking = random() < 0.6;
        const pos = pick(random, carets(start));
        const asked: string[] = [];
        const editor = make(start, { tracking, askUntracked: askerOf('make', asked) });
        const { said } = await pasteAsHost(editor, pos);
        const file = editor.getDoc();
        const row = `draw ${n}, caret ${pos}, Track Changes ${tracking ? 'on' : 'off'}: ${JSON.stringify(start)}`;
        editor.destroy();
        if (file === start) {
          expect(said, row).not.toEqual([]);
          continue;
        }
        expect(newestView(file).text, row).toMatch(PICTURE);
        expect(bos(file), row).toBe(bos(start));
        // With Track Changes off nothing is asked.
        if (!tracking) expect(asked, row).toEqual([]);
        holdsInEveryOrder(start, file, tracking && asked.length === 0);
      }
    },
    fuzzTimeout(60_000, 30),
  );
});
