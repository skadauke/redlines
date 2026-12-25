// A list's `*` bullet is no emphasis delimiter (#1961). The checks that send an edit beside a
// delimiter to the replacement of its unit (`atDelimiter`, `delimiterBesideBreak`, #265, #299) took
// it for one: the Return that leaves a `*` list, right after the author's own split, was written as a
// replacement of the whole list. A `*` with a space or the line's end after it, at the start of a
// line's text, can neither open emphasis nor close it.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { TIME, ada, bodyOf, everyOrder, file } from './test-helpers.ts';
import { EditError } from './errors.ts';
import { pendingInTheWay, trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { atDelimiter, delimiterBesideBreak } from './widen.ts';

/** The edit that the second Return makes at the end of a list: the empty item's line becomes the
 * empty paragraph's, after the split the first Return wrote. */
function leaving(bullet: string, quote = '') {
  const body = `${quote}${bullet} one\n${quote}${bullet} two<!--split k3x9-->\n${quote}${bullet} `;
  const text = file(body, { k3x9: 'ada' });
  const from = body.indexOf('-->') + 3;
  const insert = quote ? `\n${quote.trimEnd()}\n${quote.trimEnd()}` : '\n\n';
  return { text, edits: [{ from, to: body.length, insert }] };
}

describe('a list’s * bullet beside a split', () => {
  for (const bullet of ['*', '-', '+', '* [ ]', '1.']) {
    for (const quote of ['', '> ']) {
      it(`${quote}${bullet}: no delimiter, and the Return is written at its grain`, () => {
        const { text, edits } = leaving(bullet, quote);
        expect(atDelimiter(text, edits)).toBe(false);
        expect(delimiterBesideBreak(text, edits)).toBe(false);
        let drawn = 0;
        const written = applyChanges(
          text,
          trackedEdits(text, edits, {
            author: ada,
            time: TIME,
            random: (n) => Uint8Array.from({ length: n }, () => (drawn++ * 7 + 3) % 19),
          }).changes,
        );
        // The list's lines as they were, the split at the end of its last item: no replacement.
        expect(bodyOf(written)).not.toContain('<!--sub');
        expect(bodyOf(written)).toContain(`${quote}${bullet} one\n${quote}${bullet} two<!--split`);
      });
    }
  }

  it('still finds a delimiter of emphasis at a line’s start, and in a line', () => {
    const around = (body: string, at: string, insert: string) => {
      const text = file(body, { k3x9: 'ada' });
      const from = body.indexOf(at);
      return [{ from, to: from + at.length, insert }].map((edit) => ({ text, edit }))[0]!;
    };
    // Emphasis opened at the start of a line: the `*` has a letter after it.
    const opened = around('One<!--split k3x9-->\n*word* two', 'word', 'w');
    expect(atDelimiter(opened.text, [opened.edit])).toBe(true);
    // A `*` typed at the end of a line of text, beside the split.
    const typed = around('One<!--split k3x9-->\nmore', 'more', 'more*');
    expect(atDelimiter(typed.text, [typed.edit])).toBe(true);
    // A `*` typed right after the split's marker.
    const split = typed.text.indexOf('-->') + 3;
    expect(delimiterBesideBreak(typed.text, [{ from: split, to: split, insert: '*' }])).toBe(true);
  });
});

/** `edit` written by Ada with Track Changes on, in `text` with LF or CRLF line breaks. */
function written(body: string, marks: Record<string, string>, at: (body: string) => TextChange) {
  return (crlf: boolean) => {
    let text = file(body, marks);
    if (crlf) text = text.replace(/\n/g, '\r\n');
    const edit = at(bodyOf(text));
    let drawn = 0;
    const changes = trackedEdits(text, [edit], {
      author: ada,
      time: TIME,
      random: (n) => Uint8Array.from({ length: n }, () => (drawn++ * 7 + 3) % 19),
    }).changes;
    return { text, edit, after: applyChanges(text, changes) };
  };
}

/** The file reads as its newest view does, in every order of decisions, and every order that
 * decides the same changes gives the same blocks. */
function expectSound(label: string, text: string) {
  expectEveryOrderRead(label, text);
  const { outcomes, stuck } = everyOrder(text);
  expect(stuck, label).toEqual([]);
  for (const [decided, results] of outcomes) expect(results.size, `${label}: ${decided}`).toBe(1);
}

// The review of #2066: cases the base wrote soundly, which the first form of the change didn't.
describe('what the bullet rule leaves a delimiter (the review of #2066)', () => {
  const S = 'k3x9';
  const B = 'b2c3';
  // Ada's first Return at a list's end, then `*` typed in the empty item, to start a nested list:
  // the typed `*` is a delimiter, and the write that micromark reads as an item holding `*` isn't made.
  const lists: [string, string, Record<string, string>][] = [
    ['*', `* one\n* two<!--split ${S}-->\n* `, { [S]: 'ada' }],
    ['-', `- one\n- two<!--split ${S}-->\n- `, { [S]: 'ada' }],
    ['+', `+ one\n+ two<!--split ${S}-->\n+ `, { [S]: 'ada' }],
    ['1.', `1. one\n2. two<!--split ${S}-->\n3. `, { [S]: 'ada' }],
    ['> *', `> * one\n> * two<!--split ${S}-->\n> * `, { [S]: 'ada' }],
    ['* above a paragraph', `* one\n* two<!--split ${S}-->\n* \n\npara`, { [S]: 'ada' }],
    [
      '* with Bo’s insertion',
      `* one<!--ins ${B}-->x<!--/${B}-->\n* two<!--split ${S}-->\n* `,
      { [B]: 'bo', [S]: 'ada' },
    ],
    ['* with *one*', `* *one*\n* two<!--split ${S}-->\n* `, { [S]: 'ada' }],
  ];
  for (const [name, body, marks] of lists) {
    for (const crlf of [false, true]) {
      it(`${name}: a * typed in the empty item, ${crlf ? 'CRLF' : 'LF'}`, () => {
        const end = (text: string) => text.length;
        const { text, edit, after } = written(body, marks, (b) => ({
          from: end(b),
          to: end(b),
          insert: '*',
        }))(crlf);
        expect(atDelimiter(text, [edit])).toBe(true);
        expectSound(name, after);
      });
    }
  }

  // The first `*` of a rule deleted, beside Bo's insertion: a rule's `*` is no bullet. (In LF the
  // write is wrong at the base as well, and isn't this change's.)
  it('a rule of *: its first * deleted, CRLF', () => {
    const body = `para<!--ins ${B}-->z<!--/${B}-->\n\n* * *\n\nmore`;
    const { after } = written(body, { [B]: 'bo' }, (b) => {
      const from = b.indexOf('* * *');
      return { from, to: from + 1, insert: '' };
    })(true);
    expectSound('rule', after);
  });

  // `>` indented four spaces in a paragraph's lazy line is text, and `>*` there can close emphasis.
  for (const [name, body, marks] of [
    ['beside Ada’s split', `para *x<!--split ${B}-->\n     >* y`, { [B]: 'ada' }],
    ['beside Bo’s insertion', `para *x<!--ins ${B}-->z<!--/${B}-->\n     >* y`, { [B]: 'bo' }],
  ] as const) {
    for (const crlf of [false, true]) {
      for (const [what, insert, offset] of [
        ['* in the indentation, before >', '*', -1],
        ['* further in the indentation', '*', -3],
        ['x between > and *', 'x', 1],
      ] as const) {
        it(`a lazy line's >* ${name}: ${what}, ${crlf ? 'CRLF' : 'LF'}`, () => {
          const write = written(body, marks, (b) => {
            const from = b.indexOf('>* y') + offset;
            return { from, to: from, insert };
          });
          // Every write of the lazy line holds Bo's insertion above it in its old text: his to
          // accept, never folded (#2445).
          if (marks[B] === 'bo') {
            let error: unknown;
            try {
              write(crlf);
            } catch (thrown) {
              error = thrown;
            }
            expect(error, name).toBeInstanceOf(EditError);
            expect(pendingInTheWay(error as EditError), name).toBe(true);
            return;
          }
          expectSound(name, write(crlf).after);
        });
      }
    }
  }

  // A quote's list written without a space after `>` (the second look at #2066): a letter typed
  // between the `>` and the `*` puts text in front of the `*`, which can then close emphasis, so the
  // `*` beside an edit is read as a delimiter, as at the base, at every column and quote depth.
  // Left out, as wrong at the base too (#2110): `>>*`, `x` at the start of the item's text (after
  // the space), and `x` in front of an indented `>`.
  const older = (quote: string, where: string, insert: string) =>
    insert === 'x' && (where === 'after the space' || (quote !== '>*' && where === 'before the >'));
  for (const quote of ['>*', ' >*', '  >*', '   >*']) {
    const body = `${quote} one\n${quote} two<!--split ${S}-->\n${quote} `;
    const places: [string, (line: number) => number][] = [
      ['at the line’s start', (line) => line],
      ['before the >', (line) => line + quote.indexOf('>')],
      ['between the > and the *', (line) => line + quote.indexOf('*')],
      ['after the *', (line) => line + quote.indexOf('*') + 1],
      ['after the space', (line) => line + quote.indexOf('*') + 2],
    ];
    for (const [where, at] of places) {
      for (const insert of ['x', '*']) {
        if (older(quote, where, insert)) continue;
        for (const crlf of [false, true]) {
          it(`${quote} two: ${insert} typed ${where}, ${crlf ? 'CRLF' : 'LF'}`, () => {
            const { after } = written(body, { [S]: 'ada' }, (b) => {
              const from = at(b.indexOf('\n') + 1);
              return { from, to: from, insert };
            })(crlf);
            expectSound(quote, after);
          });
        }
      }
    }
  }
});
