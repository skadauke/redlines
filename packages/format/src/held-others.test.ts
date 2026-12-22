// #2043: the one place in `widen` that finds a replacement taking another person's pending change
// into its old text, and the outcome chosen there (`setOthersHeldOutcome`). The default writes the
// replacement as before; the others end the ladder in their words.
import { describe, expect, it } from 'vitest';
import { EditError } from './errors.ts';
import { trackedFormat } from './formatting.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { file } from './test-helpers.ts';
import { applyChanges } from './changes.ts';
import { HOLDS_OTHERS, HOLDS_OTHERS_ACCEPT, HOLDS_OTHERS_REFUSED } from './widen.ts';
import type { EditContext, OthersHeldOutcome } from './types.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const ctxOf = (othersHeld?: OthersHeldOutcome): EditContext => ({
  author: ada,
  time: '2026-12-21T10:00Z',
  ...(othersHeld ? { othersHeld } : {}),
});

const MARKS = {
  insertion: '<!--ins k3x9-->Z<!--/k3x9-->',
  deletion: '<!--del k3x9 Q-->',
  substitution: '<!--sub k3x9 old-->Y<!--/k3x9-->',
};

function bullet(body: string, othersHeld?: OthersHeldOutcome) {
  const text = file(body, { k3x9: 'bo' });
  const at = text.indexOf('a1') + 1;
  const op = { kind: 'block', to: 'ul' } as const;
  return { text, write: () => trackedFormat(text, { from: at, to: at }, op, ctxOf(othersHeld)) };
}

describe("a block command over another person's change (#2043)", () => {
  for (const [kind, mark] of Object.entries(MARKS)) {
    it(`writes a change of kind that keeps Bo's ${kind} live inside it`, () => {
      const { text, write } = bullet(`Above.\n\na1 one ${mark}two.\n\nb1 three.`);
      const after = applyChanges(text, write().changes);
      expect(after).toMatch(/<!--fmt [a-z0-9]{4} was=p-->/);
      expect(parse(after).marks.find((m) => m.id === 'k3x9')?.entry.by).toBe('bo');
      expect(payloadMarksOf(parse(after))).toEqual([]);
    });
  }

  it("as today, by default: Bo's insertion at the start of the text is taken into a replacement", () => {
    const { text, write } = bullet(`Above.\n\n${MARKS.insertion}a1 one two.\n\nb1 three.`);
    const after = applyChanges(text, write().changes);
    expect(payloadMarksOf(parse(after)).map((found) => found.mark.id)).toEqual(['k3x9']);
  });

  const words: [OthersHeldOutcome, string][] = [
    ['untracked-ask', HOLDS_OTHERS],
    ['accept-pending-ask', HOLDS_OTHERS_ACCEPT],
    ['refuse', HOLDS_OTHERS_REFUSED],
  ];
  for (const [outcome, message] of words) {
    for (const [kind, mark] of [
      ['insertion', MARKS.insertion],
      ['substitution', MARKS.substitution],
    ]) {
      it(`${outcome}: Bo's ${kind} at the start of the text ends the ladder in its words`, () => {
        const { write } = bullet(`Above.\n\n${mark}a1 one two.\n\nb1 three.`, outcome);
        expect(write).toThrow(EditError);
        expect(write).toThrow(message);
      });
    }
    it(`${outcome}: Bo's insertion in another paragraph is no concern of the change`, () => {
      const { text, write } = bullet(
        `Above.\n\na1 one two.\n\nb1 ${MARKS.insertion}three.`,
        outcome,
      );
      const after = applyChanges(text, write().changes);
      expect(parse(after).marks.map((m) => m.id)).toContain('k3x9');
    });
    it(`${outcome}: Bo's comment stays, as a comment is no change`, () => {
      const text = `Above.\n\na1 one <!--cmt k3x9-->two<!--/k3x9-->.\n\nb1 three.\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\ncomments:\n  k3x9:\n    by: bo\n    at: 2026-12-21T10:00Z\n    text: Why?\n-->\n`;
      expect(parse(text).marks.some((m) => m.id === 'k3x9')).toBe(true);
      const at = text.indexOf('a1') + 1;
      const op = { kind: 'block', to: 'quote' } as const;
      const after = applyChanges(
        text,
        trackedFormat(text, { from: at, to: at }, op, ctxOf(outcome)).changes,
      );
      expect(after).toContain('<!--cmt k3x9-->');
      expect(after).toMatch(/\ncomments:\n {2}k3x9:/);
    });
  }
});
