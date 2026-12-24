// Quote on a list's item never takes in the person's own pending change (#2186): the replacement
// of the list would fold it into its old text, and rejecting Quote alone would lose it. Refused
// with TAKES_IN instead, which the editor asks about: Track Changes off quotes the item and keeps
// every mark. Another person's mark is #2168's ground: written apart from it, the item's line
// alone, and their mark stays live (#2289).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectMarks } from './decide.ts';
import { EditError } from './errors.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { TAKES_IN } from './format-blocks.ts';
import { expectSound as expectSharedSound } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, bo, context, file, problemsOf } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';

const quote = { kind: 'quote', on: true } as const;

/** Sound (the shared oracle), and every mark keeps its ledger entry, which the oracle doesn't read
 * yet (#2598): no mark of the file reads as nobody's. */
function expectSound(label: string, text: string): void {
  expectSharedSound(label, text);
  expect(
    problemsOf(parse(text)).filter((problem) => problem.startsWith('missing-entry')),
    `${label}: every mark keeps its ledger entry`,
  ).toEqual([]);
}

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

        it(`writes another person's apart from it: ${label}`, () => {
          const doc = typed(bo);
          const c = at(doc);
          let changes: TextChange[] = [];
          expect(
            message(() => {
              changes = trackedFormat(
                doc,
                { from: c, to: c },
                quote,
                context(ada, ['q1x9', 'q2x9']),
              ).changes;
            }),
            label,
          ).toBeUndefined();
          const after = applyChanges(doc, changes);
          // Bo's insertion stands, live, in no old text; the quote's is the item's line alone.
          expect(parse(after).marks.find((mark) => mark.id === 'k3x9')?.kind).toBe('ins');
          expect(payloadMarksOf(parse(after)).map((found) => found.mark.id)).toEqual([]);
          expect(newestView(after).text).toMatch(/^> .*beta( more)?$/m);
          expect(newestView(after).text).not.toMatch(/^> .*(alpha|gamma)/m);
          expectSound(label, after);
        });
      }
});

describe('Quote on an item, another person’s marks far from it (#2289, #2598)', () => {
  it('writes the item’s line alone, and their marks before and after keep their entries', () => {
    const doc = file(
      'Far <!--ins f4rb-->Bo<!--/f4rb-->.\n\n- alpha\n- beta <!--hl qnxz-->x<!--/qnxz-->\n- gamma\n\nTail<!--del t4kb gone-->.',
      { f4rb: 'bo', qnxz: 'bo', t4kb: 'bo' },
    );
    const c = doc.indexOf('beta') + 1;
    const after = applyChanges(
      doc,
      trackedFormat(doc, { from: c, to: c }, quote, context(ada, ['q1x9', 'q2x9'])).changes,
    );
    for (const id of ['f4rb', 'qnxz', 't4kb']) {
      expect(parse(after).marks.find((mark) => mark.id === id)?.entry.by, id).toBe('bo');
    }
    expect(payloadMarksOf(parse(after))).toEqual([]);
    expect(newestView(after).text).toMatch(/^> - beta x$/m);
    expectSound('far', after);
  });
});

describe('Quote where no tracked write holds (#2186)', () => {
  it('asks, and Track Changes off writes it soundly: quote-level seed 160 at 300 draws', () => {
    // A callout holding your own replacement and Bo's deletion, Quote in it. At the Epic this
    // wrote the callout's replacement, your replacement folded into its old text and Bo's deletion
    // escaped there. Track Changes off was refused while a range's end in the text a decision takes
    // away was mapped past it (#2423): it now writes the callout's quote, read alike in every order,
    // so the tracked change is asked about.
    const doc =
      "> [!info] A title\n> x <!--cmt vswx-->e\u0301clair alpha caf\u00e9<!--/vswx--> <!--del xcx6 caf\u00e9 caf\u00e9 {\\{y}}-->\n\n## alpha delta\n\n> [!info]\n> caf\u00e9 <!--del qpx5 x gamma {\\{y}}--> <!--sub x9b4 e\u0301clair-->gamma caf\u00e9 \ud83d\ude00 delta\n> alpha a-b\n> \ud83d\ude00<!--/x9b4--> a-b \ud83d\ude00 alpha alpha H<sub>\ud83d\ude00</sub>O\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  claude-ada: {name: Claude, agent: true, for: ada}\nmarks:\n  xcx6: {by: claude-ada, at: 2026-10-13T22:30Z}\n  qpx5: {by: bo, at: 2026-10-13T22:30Z}\n  x9b4: {by: ada, at: 2026-10-13T22:30Z}\ncomments:\n  vswx:\n    by: ada\n    at: 2026-10-13T22:40Z\n    quote: |-\n      x x\n    text: |-\n      A note.\n-->\n";
    const range = { from: 223, to: 223 };
    expect(
      message(() => trackedFormat(doc, range, quote, context(ada, ['q1x9', 'q2x9', 'q3x9']))),
    ).toBe(TAKES_IN);
    const after = applyChanges(doc, untrackedFormat(doc, range, quote, { author: ada }));
    expectSound('Track Changes off', after);
  });

  it('asks, and does not throw, where Track Changes off threw: quote-level seed 275', () => {
    // Quote taken off a callout that holds your own replacement, beside Bo's highlights. At the
    // Epic, tracked, the replacement of the blocks folded your replacement into its old text; Track
    // Changes off threw a TypeError there (#2254), and now writes it soundly (#2423): asked.
    const doc =
      "\ud83d\ude00 <!--hl b3mc--><!--hl cwjm-->alpha\nalpha \ud83d\ude00 <!--del kmq2 caf\u00e9--><!--/cwjm--><!--/b3mc-->\n\n> [!CAUTION]\n> \ud83d\ude00 <!--sub g6q2 beta delta-->alpha\n> x<!--/g6q2--> a-b\n> e\u0301clair\n> 42\n\ncaf\u00e9 e\u0301clair caf\u00e9 a-b\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  claude-ada: {name: Claude, agent: true, for: ada}\nmarks:\n  b3mc: {by: claude-ada, at: 2026-10-13T22:30Z}\n  cwjm: {by: bo, at: 2026-10-13T22:30Z}\n  kmq2: {by: bo, at: 2026-10-13T22:30Z}\n  g6q2: {by: ada, at: 2026-10-13T22:30Z}\n-->\n";
    const range = { from: 144, to: 164 };
    expect(
      message(() =>
        trackedFormat(doc, range, { kind: 'quote', on: false }, context(ada, ['q1x9', 'q2x9'])),
      ),
    ).toBe(TAKES_IN);
    const after = applyChanges(
      doc,
      untrackedFormat(doc, range, { kind: 'quote', on: false }, { author: ada }),
    );
    expectSound('Track Changes off', after);
  });
});
