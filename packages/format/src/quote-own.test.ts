// Quote on a list's item never takes in the person's own pending change (#2186): the replacement
// of the list would fold it into its old text, and rejecting Quote alone would lose it. Refused
// with TAKES_IN instead, which the editor asks about: Track Changes off quotes the item and keeps
// every mark. Another person's mark is #2168's ground and is written as before.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectMarks } from './decide.ts';
import { EditError } from './errors.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { TAKES_IN } from './format-blocks.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, context } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView } from './views.ts';

const quote = { kind: 'quote', on: true } as const;

function message(write: () => unknown): string | undefined {
  try {
    write();
    return undefined;
  } catch (error) {
    if (error instanceof EditError) return error.message;
    throw error;
  }
}

describe('Quote beside your own pending change in a list (#2186)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const marker of ['1. ', '- ', '- [ ] '])
      for (const typedIn of ['alpha', 'beta', 'gamma'] as const) {
        const [m1, m2, m3] = marker === '1. ' ? ['1. ', '2. ', '3. '] : [marker, marker, marker];
        const base = `${m1}alpha${eol}${m2}beta${eol}${m3}gamma${eol}`;
        const label = `${JSON.stringify(marker)} ${typedIn} ${JSON.stringify(eol)}`;
        const typed = (who: typeof ada) => {
          const at = base.indexOf(typedIn) + typedIn.length;
          return applyChanges(
            base,
            trackedEdit(base, { from: at, to: at, insert: ' more' }, context(who, ['k3x9'])),
          );
        };
        const at = (doc: string) => doc.indexOf('beta') + 1;

        it(`refuses with TAKES_IN, and Track Changes off keeps it: ${label}`, () => {
          const doc = typed(ada);
          const c = at(doc);
          expect(
            message(() =>
              trackedFormat(doc, { from: c, to: c }, quote, context(ada, ['q1x9', 'q2x9'])),
            ),
            label,
          ).toBe(TAKES_IN);
          const off = applyChanges(doc, untrackedFormat(doc, { from: c, to: c }, quote));
          expect(parse(off).marks.map((mark) => mark.id)).toEqual(['k3x9']);
          expect(newestView(off).text).toMatch(/^> .*beta more|> .*beta$/m);
          expectSound(label, off);
          // Rejecting your words after it gives the quoted list without them.
          const rejected = applyChanges(off, rejectMarks(off, ['k3x9']));
          expect(rejected).not.toContain('more');
        });

        it(`writes another person's as before: ${label}`, () => {
          const doc = typed(bo);
          const c = at(doc);
          expect(
            message(() =>
              trackedFormat(doc, { from: c, to: c }, quote, context(ada, ['q1x9', 'q2x9'])),
            ),
            label,
          ).toBeUndefined();
        });
      }
});
