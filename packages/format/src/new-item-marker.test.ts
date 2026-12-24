// A list marker typed in the item that Return opened (#2462): `- *` is an item that holds an empty
// bullet item, and a marker beside the `*` on its line makes it a paragraph, so the fine write reads
// otherwise and the unit is replaced. The replacement holds another person's pending change in its
// old text, which accepting it settles, every order reading alike (format §3.12, #2325): written as
// before. Their comment or highlight there would be lost when it is accepted: the key is asked
// about, in words that name whose comment, and the editor offers to make it without tracking.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectSound, readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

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
    [
      "Bo's comment in a quote's item",
      '> - pw <!--cmt bq29-->bo<!--/bq29--><!--split zbb9-->\n> - ‸',
      { zbb9: 'ada' },
      "Bo Chen's comment",
    ],
  ];
  for (const [name, body, marks, whose] of shapes) {
    for (const crlf of [false, true]) {
      for (const key of ['*']) {
        const comment = name.includes('comment');
        it(`${name}, \`${key}\`${crlf ? ', CRLF' : ''}: ${comment ? 'asked, naming his comment' : 'the replacement that holds his change, sound'}`, () => {
          const { write } = typed(body, key, marks, comment ? COMMENT : '', crlf);
          if (!comment) {
            // (his insertion held in the old text, settled when Ada's change is accepted)
            const out = write();
            expect(payloadMarksOf(parse(out)).map(({ mark }) => mark.id)).toEqual(['bq29']);
            expect(readsAsNewest(out)).toBe(true);
            expectSound(name, out);
            return;
          }
          let thrown: unknown;
          try {
            write();
          } catch (error) {
            thrown = error;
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

  // A paragraph after the list, or an HTML comment in the item below: the key is never written
  // anywhere but at the caret (the review of #2491). Beside his comment or highlight, asked.
  for (const [kind, open, comments] of [
    ['comment', '<!--cmt bq29-->', COMMENT],
    ['highlight', '<!--hl bq29-->', ''],
  ] as const) {
    for (const crlf of [false, true]) {
      it(`his ${kind}, a paragraph after the list${crlf ? ', CRLF' : ''}: asked, nothing written`, () => {
        const body = `- pw ${open}bo<!--/bq29--><!--split zbb9-->\n- ‸\n\nThe next paragraph has a few more words in it.`;
        const marks: Record<string, string> =
          kind === 'highlight' ? { zbb9: 'ada', bq29: 'bo' } : { zbb9: 'ada' };
        const { write } = typed(body, '*', marks, comments, crlf);
        expect(write).toThrow(
          `This change can't be tracked without taking in Bo Chen's ${kind} next to it.`,
        );
      });
    }
  }
  for (const crlf of [false, true]) {
    it(`an HTML comment in the item below${crlf ? ', CRLF' : ''}: the key in the opened item, the item below as it was`, () => {
      const body = '- pw<!--split zbb9-->\n- ‸\n- three <!-- a note --> more';
      const out = typed(body, '*', { zbb9: 'ada' }, '', crlf).write();
      const eol = crlf ? '\r\n' : '\n';
      expect(newestView(out).text).toContain(`${eol}- *${eol}- three <!-- a note --> more${eol}`);
      expect(readsAsNewest(out)).toBe(true);
    });
  }

  // The asked key reads the replacement's old text, not the whole file: at most 1.5 times the same
  // key beside his insertion (the held write, which the Epic also takes there), at 0.5 MB, LF and
  // CRLF, the keys in turn; that holds the ask's own extra. A slowdown both keys share is held
  // against a control in the same run and file: `x` typed in the same item beside his comment,
  // whose line is no item in an item, so it leaves the marker's check at its gate. The asked key
  // is at most 30 times it in LF (9.7–14.8 on a Mac at load 17–38; a ratio, so a slower machine
  // keeps it). (Each key takes 5–15 s in CRLF, where every reading is the whole file's: #2553.)
  it.runIf(process.env.REDLINES_COST === 'check')(
    'the asked key costs what the key does',
    () => {
      const filler = 'Filler paragraph with plain words in it.\n\n'.repeat(12_000);
      for (const crlf of [false, true]) {
        const write = (open: string, marks: Record<string, string>, comments: string) =>
          typed(
            `- pw ${open}bo${open ? '<!--/bq29-->' : ''}<!--split zbb9-->\n- ‸\n\n${filler}`,
            '*',
            marks,
            comments,
            crlf,
          ).write;
        const keys = [
          write('<!--ins bq29-->', { zbb9: 'ada', bq29: 'bo' }, ''),
          write('<!--cmt bq29-->', { zbb9: 'ada' }, COMMENT),
          typed(
            `- pw <!--cmt bq29-->bo<!--/bq29--><!--split zbb9-->\n- ‸\n\n${filler}`,
            'x',
            { zbb9: 'ada' },
            COMMENT,
            crlf,
          ).write,
        ];
        // (the keys in turn, so that the machine's load falls on all alike)
        const runs: [number[], number[], number[]] = [[], [], []];
        for (let k = 0; k < 5; k++) {
          keys.forEach((key, i) => {
            const t = performance.now();
            // (the held key writes; the asked key asks, and any other throw fails the row)
            let asked: unknown;
            try {
              key();
            } catch (error) {
              asked = error;
            }
            runs[i]!.push(performance.now() - t);
            if (i !== 1) expect(asked).toBeUndefined();
            else {
              expect(asked).toBeInstanceOf(EditError);
              expect((asked as EditError).message).toContain(
                "This change can't be tracked without taking in Bo Chen's comment next to it.",
              );
            }
          });
        }
        const [held, asked, control] = runs.map((r) => r.sort((x, y) => x - y)[2]!);
        expect(asked! / held!, crlf ? 'CRLF' : 'LF').toBeLessThan(1.5);
        if (!crlf) expect(asked! / control!, 'LF, against the control').toBeLessThan(30);
      }
    },
    600_000,
  );
});
