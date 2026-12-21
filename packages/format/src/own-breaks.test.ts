import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound, readsAsNewest } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { fineEdits, trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';

/** `pasted` at the caret (`‸`) of `body`, by Ada, as the editor writes it (widened where it must)
 * or at the grain of the edit only (`fine`). */
function paste(body: string, pasted: string, marks: Record<string, string>, fine = false): string {
  const at = body.indexOf('‸');
  const before = file(body.replace('‸', ''), marks);
  const write = fine ? fineEdits : trackedEdits;
  const { changes } = write(
    before,
    [{ from: at, to: at, insert: pasted }],
    context(ada, ['p7qd', 'q4wx', 'r5zt', 's6bc', 't7dv', 'v8gh']),
  );
  return applyChanges(before, changes);
}

const body = (text: string) => bodyOf(text).replace(/\n+$/, '');

// A bullet typed with Track Changes on, below a paragraph: the author's own insertion, the break in
// front of it a split of hers (format §3.4, "A paragraph typed below a block").
const typed = 'text<!--ins m2bd--><!--split n8fx-->\n\n- ‸<!--/m2bd-->';
const own = { m2bd: 'ada', n8fx: 'ada' };

describe('lines pasted into a bullet typed just before (#1964)', () => {
  for (const [pasted, written] of [
    // An item's second paragraph, and a line of it indented as the item's text is.
    ['pqa\n\n  pqb', 'text<!--ins m2bd--><!--split p7qd-->\n\n- pqa\n\n  pqb<!--/m2bd-->'],
    ['pqa\n  pqb', 'text<!--ins m2bd--><!--split p7qd-->\n\n- pqa\n  pqb<!--/m2bd-->'],
    [
      'pqa\n\n  pqb\n\n  pqc',
      'text<!--ins m2bd--><!--split p7qd-->\n\n- pqa\n\n  pqb\n\n  pqc<!--/m2bd-->',
    ],
  ] as const) {
    it(`are the author's one insertion, its breaks text of it: ${JSON.stringify(pasted)}`, () => {
      // Written as splits, each break would read otherwise once the other is decided ("your line
      // break right next to another"): the breaks between the lines are the insertion's text.
      const after = paste(typed, pasted, own, true);
      expect(body(after)).toBe(written);
      expect(paste(typed, pasted, own)).toBe(after);
      expect(newestView(after).text).toBe(`text\n\n- ${pasted}\n`);
      expect(originalView(after).text).toBe('text\n');
      expect(readsAsNewest(after), pasted).toBe(true);
      expectSound(pasted, after);
    });
  }

  it('keeps a split for each line break where the splits read alike in every order', () => {
    // A line that the item's paragraph goes on with, no indentation: the split of its break
    // depends on nothing, and stays, so that it can be decided alone.
    const after = paste(typed, 'first\nsecond', own, true);
    expect(body(after)).toBe(
      'text<!--ins m2bd--><!--split p7qd-->\n\n- first<!--split q4wx-->\nsecond<!--/m2bd-->',
    );
    expectSound('first⏎second', after);
  });

  // A paste that ends with a rule or a setext underline: with the breaks as text, the insertion's
  // closer stands behind that line, which then is text, not a rule or a heading. That write reads
  // otherwise, and the paragraph is replaced as before (finding of #2035's review). (A paste with
  // CRLF line breaks comes to the format as LF: `paste-typed-item.test.ts` has it.)
  for (const pasted of [
    'pqa\n  pqb\n---',
    'pqa\n  pqb\n  ---',
    'pqa\n  pqb\n  ===',
    'pqa\n\n  pqb\n  ---',
  ]) {
    it(`is the paragraph replaced where the last line is a rule or an underline: ${JSON.stringify(pasted)}`, () => {
      expect(() => paste(typed, pasted, own, true)).toThrow(/can't be tracked/);
      const after = paste(typed, pasted, own);
      expect(body(after)).toMatch(/^<!--sub p7qd text-->/);
      expect(readsAsNewest(after), pasted).toBe(true);
      expectSound(pasted, after);
    });
  }

  it('takes in the split of a bullet typed with text, the paste at its end', () => {
    // The bullet's split is the author's already, not made again by the edit.
    const after = paste(
      'text<!--ins m2bd--><!--split n8fx-->\n\n- ab‸<!--/m2bd-->',
      'pqa\n  pqb',
      own,
      true,
    );
    expect(body(after)).toBe('text<!--ins m2bd--><!--split n8fx-->\n\n- abpqa\n  pqb<!--/m2bd-->');
    expect(readsAsNewest(after)).toBe(true);
    expectSound('- ab', after);
  });
});
