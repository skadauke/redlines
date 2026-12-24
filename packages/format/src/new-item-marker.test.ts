// A list marker typed in the item that Return opened (#2462): `- *` is an item that holds an empty
// bullet item, and a marker beside the `*` on its line makes it a paragraph, so the fine write reads
// otherwise and the unit is replaced. Where that replacement would take another person's pending
// change into its old text, it is never written: the key is asked about, in words that name whose
// change it is, and the editor offers to make it without tracking.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const ledger = (marks: Record<string, string>, comments = '', eol = '\n') =>
  [
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    ...Object.entries(marks).map(([id, by]) => `  ${id}: {by: ${by}, at: 2026-11-30T09:00Z}`),
    ...(comments ? [comments] : []),
    '-->',
    '',
  ].join(eol);

/** `key` typed at the end of `body`'s new item (the `‸`), with Track Changes on. */
function typed(
  body: string,
  key: string,
  marks: Record<string, string>,
  comments = '',
  crlf = false,
) {
  const eol = crlf ? '\r\n' : '\n';
  const lf = body.replace('‸', '');
  const text = (crlf ? lf.replaceAll('\n', '\r\n') : lf) + eol + ledger(marks, comments, eol);
  const at = (crlf ? body.replaceAll('\n', '\r\n') : body).indexOf('‸');
  return {
    text,
    write: () =>
      applyChanges(
        text,
        trackedEdits(text, [{ from: at, to: at, insert: key }], context(ada, ['zcxq', 'zcxr']))
          .changes,
      ),
  };
}

const COMMENT = '\ncomments:\n  bq29:\n    by: bo\n    at: 2026-11-30T09:00Z\n    text: Which one?';

describe("a list marker typed in the item Return opened, beside another person's change (#2462)", () => {
  const shapes: [string, string, Record<string, string>, string][] = [
    [
      "Bo's insertion in the item above",
      '- pw <!--ins bq29-->bo<!--/bq29--><!--split zbb9-->\n- ‸',
      { bq29: 'bo', zbb9: 'ada' },
      "Bo Chen's insertion",
    ],
    [
      "Bo's comment in the item above",
      '- pw <!--cmt bq29-->bo<!--/bq29--><!--split zbb9-->\n- ‸',
      { zbb9: 'ada' },
      "Bo Chen's comment",
    ],
    [
      "Bo's insertion in a quote's item",
      '> - pw <!--ins bq29-->bo<!--/bq29--><!--split zbb9-->\n> - ‸',
      { bq29: 'bo', zbb9: 'ada' },
      "Bo Chen's insertion",
    ],
  ];
  for (const [name, body, marks, whose] of shapes) {
    for (const crlf of [false, true]) {
      for (const key of ['*']) {
        it(`${name}, \`${key}\`${crlf ? ', CRLF' : ''}: asked, naming his change, or written with it his`, () => {
          const { write } = typed(body, key, marks, name.includes('comment') ? COMMENT : '', crlf);
          let out: string | undefined;
          let thrown: unknown;
          try {
            out = write();
          } catch (error) {
            thrown = error;
          }
          if (out !== undefined) {
            expect(payloadMarksOf(parse(out))).toEqual([]);
            expect(parse(out).marks.some((mark) => mark.id === 'bq29')).toBe(true);
            expect(readsAsNewest(out)).toBe(true);
            return;
          }
          expect(thrown).toBeInstanceOf(EditError);
          expect((thrown as EditError).message).toBe(
            `This change can't be tracked without taking in ${whose} next to it.`,
          );
        });
      }
    }
  }

  it('with no mark of anyone else: the list is replaced, as before', () => {
    const { write } = typed('- pw<!--split zbb9-->\n- ‸', '*', { zbb9: 'ada' });
    const out = write();
    expect(out).toContain('<!--sub ');
    expect(readsAsNewest(out)).toBe(true);
  });

  it("Bo's mark in a paragraph past the list: written as without it", () => {
    const body =
      '- pw<!--split zbb9-->\n- ‸\n\nAbove words.\n\nThree <!--ins bq29-->more<!--/bq29--> words.';
    const out = typed(body, '*', { zbb9: 'ada', bq29: 'bo' }).write();
    const plain = typed(body.replace('<!--ins bq29-->more<!--/bq29-->', 'more'), '*', {
      zbb9: 'ada',
    }).write();
    expect(out.slice(0, out.indexOf('Above'))).toBe(plain.slice(0, plain.indexOf('Above')));
    expect(parse(out).marks.some((mark) => mark.id === 'bq29')).toBe(true);
  });

  it('a marker typed with its space in one edit: the fine split, unasked', () => {
    const out = typed('- pw <!--ins bq29-->bo<!--/bq29--><!--split zbb9-->\n- ‸', '* ', {
      bq29: 'bo',
      zbb9: 'ada',
    }).write();
    expect(payloadMarksOf(parse(out))).toEqual([]);
    expect(readsAsNewest(out)).toBe(true);
  });
});
