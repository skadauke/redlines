// Return typed right after the indentation of a container's line (#2291): the split that stands for
// the break is alone on that line, a block of the item, and the text after the break leaves the
// list. The fine write read otherwise than its newest view (a tight list made loose); the unit is
// replaced, or, where the replacement would take in another person's change, the edit is asked
// about.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { TAKES_IN } from './takes-in.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  bchn: {by: bo, at: 2026-10-31T09:00Z}\n-->\n';

/** Return at the `|` of `shape`, with Track Changes on. */
function returnAt(shape: string): string {
  const at = shape.indexOf('|');
  const text = shape.replace('|', '');
  const { changes } = trackedEdits(
    text,
    [{ from: at, to: at, insert: '\n\n' }],
    context(ada, ['zcxq', 'zcxr']),
  );
  return applyChanges(text, changes);
}

describe("Return right after a container line's indentation (#2291)", () => {
  const shapes: [string, string][] = [
    [
      "a nested item's second paragraph (seed 230 of loose-items-random)",
      '- text alpha beta alpha\n\n  - code delta code delta plan\n\n    |beta alpha plan ship\n\n    gamma gamma note text\n\n  delta alpha text\n\n- text code review gamma\n',
    ],
    [
      "an item's second paragraph",
      '- text alpha\n\n  |beta alpha plan\n\n  gamma note\n\n- last\n',
    ],
    [
      'with text around the list',
      'Above.\n\n- text alpha\n\n  - code delta plan\n\n    |beta alpha plan\n\n    gamma note\n\n  delta alpha\n\n- last\n\nBelow.\n',
    ],
  ];
  for (const [name, shape] of shapes) {
    it(`${name}: the file reads as its newest view`, () => {
      const out = returnAt(shape);
      expect(readsAsNewest(out)).toBe(true);
      expect(newestText(out)).toBe(newestText(shape.replace('|', '\n\n')));
    });
  }

  it('in the middle of the text: the fine write, as before', () => {
    const out = returnAt(
      '- text alpha\n\n  - code delta plan\n\n    beta al|pha plan\n\n    gamma note\n\n- last\n',
    );
    expect(out).toContain('beta al<!--split zcxq-->\n\npha plan');
    expect(readsAsNewest(out)).toBe(true);
  });

  const theirs: [string, string][] = [
    [
      "Bo's insertion further down the item",
      '- text alpha\n\n  - code delta plan\n\n    |beta alpha plan\n\n    gamma note\n\n  delta alpha <!--ins bchn-->beta<!--/bchn--> text\n\n- last\n',
    ],
    [
      "Bo's insertion in the item's first line",
      '- text <!--ins bchn-->beta<!--/bchn--> alpha\n\n  - code delta plan\n\n    |beta alpha plan\n\n- last\n',
    ],
    [
      "Bo's insertion in the paragraph itself",
      '- text alpha\n\n  - code delta plan\n\n    |beta <!--ins bchn-->beta<!--/bchn--> plan\n\n- last\n',
    ],
  ];
  for (const [name, shape] of theirs) {
    it(`${name}: asked about, never folded into a replacement`, () => {
      let thrown: unknown;
      let out: string | undefined;
      try {
        out = returnAt(shape + LEDGER);
      } catch (error) {
        thrown = error;
      }
      if (out !== undefined) {
        // (a write is fine only where Bo's change stays his, live, and the file reads as its view)
        expect(payloadMarksOf(parse(out))).toEqual([]);
        expect(parse(out).marks.some((mark) => mark.id === 'bchn')).toBe(true);
        expect(readsAsNewest(out)).toBe(true);
        return;
      }
      expect(thrown).toBeInstanceOf(EditError);
      expect((thrown as EditError).message).toBe(TAKES_IN);
    });
  }
});

/** The newest view's text, without the white space at its end. */
function newestText(text: string): string {
  return newestView(text).text.replace(/\s+$/, '');
}
