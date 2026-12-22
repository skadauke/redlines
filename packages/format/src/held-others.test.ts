// #2043: the one place in `widen` that finds a replacement taking another person's pending change
// into its old text, and the outcome chosen there (`setOthersHeldOutcome`). The default writes the
// replacement as before; the others end the ladder in their words.
import { afterEach, describe, expect, it } from 'vitest';
import { EditError } from './errors.ts';
import { trackedFormat } from './formatting.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { file } from './test-helpers.ts';
import { applyChanges } from './changes.ts';
import {
  HOLDS_OTHERS,
  HOLDS_OTHERS_ACCEPT,
  HOLDS_OTHERS_REFUSED,
  setOthersHeldOutcome,
  type OthersHeldOutcome,
} from './widen.ts';

const ctx = { author: { handle: 'ada', name: 'Ada Lovelace' }, time: '2026-12-21T10:00Z' };

afterEach(() => {
  setOthersHeldOutcome('as-today');
});

const MARKS = {
  insertion: '<!--ins k3x9-->Z<!--/k3x9-->',
  deletion: '<!--del k3x9-->Q<!--/k3x9-->',
  substitution: '<!--sub k3x9 old-->Y<!--/k3x9-->',
};

function bullet(body: string) {
  const text = file(body, { k3x9: 'bo' });
  const at = text.indexOf('a1') + 1;
  return {
    text,
    write: () => trackedFormat(text, { from: at, to: at }, { kind: 'block', to: 'ul' }, ctx),
  };
}

describe("a replacement that would take in another person's change (#2043)", () => {
  it("as today, by default: the paragraph's replacement holds Bo's insertion in its old text", () => {
    const { text, write } = bullet(`Above.\n\na1 one ${MARKS.insertion}two.\n\nb1 three.`);
    const after = applyChanges(text, write().changes);
    expect(payloadMarksOf(parse(after)).map((found) => found.mark.id)).toEqual(['k3x9']);
  });

  const words: [OthersHeldOutcome, string][] = [
    ['untracked-ask', HOLDS_OTHERS],
    ['accept-pending-ask', HOLDS_OTHERS_ACCEPT],
    ['refuse', HOLDS_OTHERS_REFUSED],
  ];
  for (const [outcome, message] of words) {
    // (Bo's deletion: no unit reads alike, which the writer's own refusal says, at every outcome.)
    for (const [kind, mark] of [
      ['insertion', MARKS.insertion],
      ['substitution', MARKS.substitution],
    ]) {
      it(`${outcome}: Bo's ${kind} in the paragraph ends the ladder in its words`, () => {
        setOthersHeldOutcome(outcome);
        const { write } = bullet(`Above.\n\na1 one ${mark}two.\n\nb1 three.`);
        expect(write).toThrow(EditError);
        expect(write).toThrow(message);
      });
    }
    it(`${outcome}: Bo's insertion in another paragraph is no concern of the change`, () => {
      setOthersHeldOutcome(outcome);
      const { text, write } = bullet(`Above.\n\na1 one two.\n\nb1 ${MARKS.insertion}three.`);
      const after = applyChanges(text, write().changes);
      expect(parse(after).marks.map((m) => m.id)).toContain('k3x9');
    });
    it(`${outcome}: Bo's comment stays in the old text, as a comment is no change`, () => {
      setOthersHeldOutcome(outcome);
      const text = `Above.\n\na1 one <!--cmt k3x9-->two<!--/k3x9-->.\n\nb1 three.\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nthreads:\n  k3x9:\n    - {by: bo, at: 2026-12-21T10:00Z, text: Why?}\n-->\n`;
      const at = text.indexOf('a1') + 1;
      expect(() =>
        trackedFormat(text, { from: at, to: at }, { kind: 'block', to: 'quote' }, ctx),
      ).not.toThrow();
    });
  }
});
