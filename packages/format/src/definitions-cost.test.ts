// The narrowed reading of a write (`readsOtherMicromark` over the paragraphs a key changes) reads
// the link reference definitions of the labels those paragraphs use after them, so that their
// references resolve as in the whole file (the review of #2162). Only those: with every definition
// of the file after them, a key beside another person's mark in a 1 MB file with 5,000 definitions
// read 429 ms where it read 3 (the review of #2165). The places of the file's labels are read on
// the first key, and the keys after it in the same paragraph take them from it.
//
// Both are counted, not timed (#2195): what micromark reads, with micromark wrapped, and how many
// times the file's labels are looked for (`definitionStats`). A count doesn't follow the machine,
// so every run checks it, and a busy runner can't fail it. It catches each read the reading adds:
// one more definition than its paragraphs use, the definitions again, or the labels read again on
// a later key. Work that reads neither it doesn't see: a scan of the body written anywhere but
// `definitionPlaces`, which counts only its own, or a slower loop over the text.
import { describe, expect, it, vi } from 'vitest';
import { applyChanges } from './changes.ts';
import { definitionStats } from './definitions.ts';
import { bo, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { readsOtherMicromark } from './widen.ts';

/** The lengths of the texts micromark reads: every reading of the package goes through it. */
const read = vi.hoisted((): number[] => []);
vi.mock('micromark', async (original) => {
  const real = await original<typeof import('micromark')>();
  return {
    ...real,
    micromark: ((...args: Parameters<typeof real.micromark>) => {
      read.push(String(args[0]).length);
      return real.micromark(...args);
    }) as typeof real.micromark,
  };
});

/** About 1 MB: paragraphs that use labels, Bo's insertion in one, and `count` definitions. */
function documentOf(count: number): string {
  const paragraphs = Array.from(
    { length: 8500 },
    (_, i) => `Paragraph ${i} has *some* words and a [link][r${i % 50}] and more text to fill it.`,
  );
  const definitions = Array.from({ length: count }, (_, i) => definition(i));
  const text = file(paragraphs.join('\n\n') + (count > 0 ? `\n\n${definitions.join('\n')}` : ''));
  const at = text.indexOf('Paragraph 6000 has') + 25;
  const edit = { from: at, to: at, insert: ' bo ' };
  return applyChanges(text, trackedEdit(text, edit, context(bo, ['bqzz', 'bqzy'])));
}

const definition = (i: number) => `[r${i}]: https://example.org/${i}`;

/**
 * Six keys typed one after another beside `*some*` in paragraph 6000, which uses the label r0:
 * for each, the characters micromark read and the times the file's labels were looked for.
 */
function keys(doc: string): { chars: number; scans: number }[] {
  let text = doc;
  const at = text.indexOf('*some*', text.indexOf('Paragraph 6000 has'));
  const out: { chars: number; scans: number }[] = [];
  for (let key = 0; key < 6; key++) {
    const change = { from: at + key, to: at + key, insert: 'x' };
    read.length = 0;
    const scans = definitionStats.scans;
    readsOtherMicromark(text, [change]);
    out.push({ chars: read.reduce((sum, n) => sum + n, 0), scans: definitionStats.scans - scans });
    text = applyChanges(text, [change]);
  }
  return out;
}

describe('the narrowed reading in a file with many definitions', () => {
  const none = keys(documentOf(0));

  it.each([1, 100, 5000])(
    'reads only the one definition its paragraph uses, with %i in the file, and its labels once',
    (count) => {
      const ours = keys(documentOf(count));
      // The paragraph is read twice (the text and the original), each time with r0's definition
      // after it, set apart by a blank line: 60 characters more than with no definitions.
      const extra = 2 * (definition(0).length + 3);
      ours.forEach(({ chars }, key) => {
        expect(
          chars - none[key]!.chars,
          `key ${key + 1}: what micromark read more`,
        ).toBeLessThanOrEqual(extra);
      });
      // The file's labels are looked for on the first key, and the five after it take them from it.
      expect(ours.map(({ scans }) => scans)).toEqual([1, 0, 0, 0, 0, 0]);
    },
  );
});
