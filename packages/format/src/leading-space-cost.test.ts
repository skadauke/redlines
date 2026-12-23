// The cost of a space typed at a paragraph's text start in a long file with many of another
// person's marks (format §3.2, #2302): the rule reads the whole file only where another person's
// mark stands in what the write replaces, so a space at a clean paragraph's start costs about what
// it does in the same file with the marks Ada's own, where the rule reads nothing. The review of
// #2314 measured 188 ms on the Epic and 226 ms with the rule's first form, which read the whole
// file first, in 1.1 MB.

import { describe, expect, it } from 'vitest';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

/** About 1 MB of paragraphs, every third one with an insertion of `by`'s in it. */
function longFile(by: string): string {
  const parts: string[] = [];
  const marks: Record<string, string> = {};
  for (let i = 0; parts.join('\n\n').length < 1_000_000; i++) {
    if (i % 3 === 0) {
      const id = `b${(i / 3).toString(36).padStart(3, '0')}`;
      marks[id] = by;
      parts.push(`Paragraph ${i} with <!--ins ${id}-->words<!--/${id}--> of theirs and more text.`);
    } else parts.push(`Paragraph ${i} with plain words and some more text on the line.`);
  }
  return file(parts.join('\n\n'), marks);
}

describe('a space at a clean paragraph’s start in a long file with marks', () => {
  // A timing test: it runs with REDLINES_COST set, as the other cost tests do.
  it.skipIf(!process.env['REDLINES_COST'])(
    'costs about what it does where the marks are Ada’s',
    () => {
      const median = (text: string) => {
        const at = text.indexOf('Paragraph 2000 ');
        const times: number[] = [];
        for (let n = 0; n < 7; n++) {
          const start = performance.now();
          trackedEdits(text, [{ from: at, to: at, insert: ' ' }], context(ada, ['k3x9']));
          times.push(performance.now() - start);
        }
        return times.sort((a, b) => a - b)[3]!;
      };
      const own = median(longFile('ada'));
      expect(median(longFile('bo'))).toBeLessThan(own * 1.15 + 5);
    },
    120_000,
  );
});
