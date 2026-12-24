// `readsOtherMicromark` reads the stretch of paragraphs around a change, not the whole file. A
// deletion has no closer, and it was taken to run to the end of the file, across every stretch after
// it, so another person's deletion anywhere before a change made it read the whole file: 2.9 s at
// 0.5 MB against 12 ms (#2604). A deletion, as a split, runs to its opener's end, or its carrier's.
import { describe, expect, it } from 'vitest';
import { parse } from './parse.ts';
import { file, problemsOf } from './test-helpers.ts';
import { readsOtherMicromark } from './widen.ts';

const PARA = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.\n\n';
const FILLER = PARA.repeat(Math.ceil(250_000 / PARA.length));

/** A 0.5 MB file with `top` as its first paragraph, `Edit here.` in its middle and `end` last. */
function big(top: string, end: string, marks: Record<string, string>): string {
  return file(`${top}\n\n${FILLER}Edit here.\n\n${FILLER}${end}`, marks);
}
const letter = (text: string) => {
  const at = text.indexOf('Edit here') + 4;
  return [{ from: at, to: at, insert: 'x' }];
};

describe('a deletion before a change is no mark across its stretch (#2604)', () => {
  // The same answers with his marks far from the change, a block before it and one after it, as
  // without them; and their entries stay (#2598).
  for (const [what, top, end, marks] of [
    ['his deletion at the top', 'Alpha <!--del k3x9 old--> one.', 'Omega.', { k3x9: 'bo' }],
    [
      'his deletion at the top and at the end',
      'Alpha <!--del k3x9 old--> one.',
      'Omega <!--del m7w2 old--> two.',
      { k3x9: 'bo', m7w2: 'bo' },
    ],
    [
      'his deletion of a whole paragraph at the top',
      '<!--del k3x9 Old paragraph.-->\n\nAlpha one.',
      'Omega.',
      { k3x9: 'bo' },
    ],
    ['his split at the top', 'Alpha<!--split k3x9--> one.', 'Omega.', { k3x9: 'bo' }],
  ] as const)
    it(`${what}: a letter in the middle reads as before`, () => {
      const text = big(top, end, marks);
      // His marks are marks of the file before the edit, with no problem (#2598's rule).
      const before = parse(text);
      expect(before.marks.map((mark) => mark.id).sort()).toEqual(Object.keys(marks).sort());
      expect(problemsOf(before)).toEqual([]);
      expect(readsOtherMicromark(text, letter(text))).toBe(false);
      // A bullet typed at a paragraph's start reads in the stretch as in the whole file.
      const at = text.indexOf('Edit here');
      expect(readsOtherMicromark(text, [{ from: at, to: at, insert: '- ' }])).toBe(
        readsOtherMicromark(text, [{ from: at, to: at, insert: '- ' }], true),
      );
    }, 60_000);

  // His deletion written as an opener alone on its line, with its carrier after it, under a list:
  // the opener's HTML block ends the list, so `- ` typed at the next paragraph's start reads
  // otherwise. A stretch that starts at the opener or in its carrier left the opener out and missed
  // it (the review of #2612); such a stretch is cut by the deletion, and the whole file is read.
  const LONG = `${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(40).trim()}`;
  const LIST = '- item a\n- item b\n  - nested c';
  for (const [what, middle, typedAt] of [
    [
      'a blank line after his opener, `- ` at the next paragraph',
      `${LIST}\n\n<!--del tzbb Note: -->\n\nPara text here.`,
      'Para',
    ],
    [
      'one line break after his opener, `- ` at the next line',
      `${LIST}\n\n<!--del tzbb Note: -->\nPara text here.`,
      'Para',
    ],
    [
      'a blank line after his opener, `- ` typed in its carrier',
      `${LIST}\n\n<!--del tzbb Note: -->\n\nPara text here.`,
      '\nPara',
    ],
  ] as const)
    it(`his deletion alone on its line under a list, ${what}: read as the whole file reads it`, () => {
      const text = file(`${LONG}\n\n${middle}\n\n${LONG}\n\n${LONG}`, { tzbb: 'bo' });
      const before = parse(text);
      expect(before.marks.map((mark) => mark.id)).toEqual(['tzbb']);
      expect(problemsOf(before)).toEqual([]);
      const at = text.indexOf(typedAt);
      const change = [{ from: at, to: at, insert: '- ' }];
      const whole = readsOtherMicromark(text, change, true);
      expect(readsOtherMicromark(text, change)).toBe(whole);
      if (typedAt === 'Para') expect(whole).toBe(true);
    });

  // A timing test: it runs with REDLINES_COST set, as the others do, since a busy machine can't time
  // it. A ratio holds it: his deletion at the top costs what the same file without it does.
  it.skipIf(!process.env['REDLINES_COST'])(
    'costs what the same file without his deletion costs',
    () => {
      const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
      const time = (text: string) => {
        const runs: number[] = [];
        for (let i = 0; i < 7; i++) {
          const t = performance.now();
          readsOtherMicromark(text, letter(text));
          runs.push(performance.now() - t);
        }
        return median(runs);
      };
      const plain = big('Alpha one.', 'Omega.', {});
      const deleted = big('Alpha <!--del k3x9 old--> one.', 'Omega.', { k3x9: 'bo' });
      time(plain);
      expect(time(deleted)).toBeLessThan(time(plain) * 3 + 5);
    },
    120_000,
  );
});
