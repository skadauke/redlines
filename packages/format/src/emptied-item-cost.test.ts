// The cost of a keystroke in a list item of a long file, beside the check that a deletion leaves
// no decision emptying an item under a line of text (#1509): the check reads the block the edit is
// in, never the whole file, so Backspace in an item costs about what it does in a paragraph. A
// whole-file read made it about 130 times as much in 50 KB (the review of #1521).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { ada, bo, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

/** 400 sections with nested lists (about 50 KB), an empty item under a heading (which Markdown
 * holds), and Bo's two insertions on one child's line. */
function longFile(): string {
  const parts: string[] = [];
  for (let i = 0; i < 400; i++) {
    parts.push(
      `## Section ${i}\n\nSome paragraph text number ${i} with words.\n\n- Item ${i} one\n  - Child ${i} alpha\n  - Child ${i} beta\n- Item ${i} two`,
    );
  }
  parts.push('## Tail\n- \n- x');
  let text = file(parts.join('\n\n'));
  for (const [insert, id] of [
    [' bo1', 'bbbb'],
    [' bo2', 'bccc'],
  ] as const) {
    const at = text.indexOf('Child 200 alpha') + 'Child 200 alpha'.length;
    const edit = { from: at, to: at, insert };
    text = applyChanges(text, trackedEdits(text, [edit], context(bo, [id])).changes);
  }
  return text;
}

describe('Backspace in a list item of a long file', () => {
  // A timing test: it runs with REDLINES_COST set, as the other cost tests do.
  it.skipIf(!process.env['REDLINES_COST'])(
    'costs about what Backspace in a paragraph does',
    () => {
      const text = longFile();
      const median = (at: number) => {
        const times: number[] = [];
        for (let n = 0; n < 15; n++) {
          const start = performance.now();
          trackedEdits(text, [{ from: at, to: at + 1, insert: '' }], context(ada, ['k3x9']));
          times.push(performance.now() - start);
        }
        return times.sort((a, b) => a - b)[7]!;
      };
      const paragraph = median(text.indexOf('number 100') + 5);
      for (const needle of ['Child 100 alpha', 'Child 200 alpha']) {
        expect(median(text.indexOf(needle) + 9), needle).toBeLessThan(paragraph * 3 + 5);
      }
    },
    60_000,
  );
});
