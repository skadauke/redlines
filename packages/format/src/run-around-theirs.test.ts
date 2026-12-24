// An inline format over a selection that holds all of another person's insertion at its end (or its
// start), with a letter or a digit of the selection right against it inside: one run around their
// whole insertion, `<!--fmt … +bold-->**1<!--ins k3x9-->2<!--/k3x9-->**<!--/…-->`, which every
// order of deciding reads alike. It was cut at their marker, `**1**<!--ins k3x9-->**2**`, which
// with every change accepted reads `**1****2**`, and the person was asked (#2591).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file, problemsOf } from './test-helpers.ts';

const IDS = ['zbb9', 'zcb9', 'zdb9'];
const FORMATS: [string, FormatOp, string][] = [
  ['Bold', { kind: 'inline', format: 'bold', on: true }, '**'],
  ['Italic', { kind: 'inline', format: 'italic', on: true }, '*'],
  ['Strikethrough', { kind: 'inline', format: 'strike', on: true }, '~~'],
];
const INS = '<!--ins k3x9-->2<!--/k3x9-->';

/** [what, the body with the selection between ‹ and ›, the run written, without its fmt marks] */
const SHAPES: [string, string, string][] = [
  ['their insertion ends the selection, in a paragraph', `P ‹1${INS}› q.`, `1${INS}`],
  [
    'their insertion starts the selection, in a paragraph',
    `P ‹<!--ins k3x9-->1<!--/k3x9-->2› q.`,
    '<!--ins k3x9-->1<!--/k3x9-->2',
  ],
  [
    'a space of theirs inside, against the letter',
    `P ‹1<!--ins k3x9--> 2<!--/k3x9-->› q.`,
    '1<!--ins k3x9--> 2<!--/k3x9-->',
  ],
  ['in a cell', `| a |\n| - |\n| ‹1${INS}› |`, `1${INS}`],
];

describe('a format run around another person’s whole insertion at its edge (#2591)', () => {
  for (const [what, marked, run] of SHAPES)
    for (const [name, op, syntax] of FORMATS)
      for (const nl of ['\n', '\r\n'])
        it(`${name}, ${what}${nl === '\r\n' ? ', CRLF' : ''}`, () => {
          const text = file(marked.replace('‹', '').replace('›', ''), { k3x9: 'bo' }).replaceAll(
            '\n',
            nl,
          );
          const from = marked.replace(/\n/g, nl).indexOf('‹');
          const to = marked.replace(/\n/g, nl).indexOf('›') - 1;
          const after = applyChanges(
            text,
            trackedFormat(text, { from, to }, op, context(ada, IDS)).changes,
          );
          const expected = marked
            .replace(
              /‹[^]*›/,
              `<!--fmt zbb9 +${op.kind === 'inline' ? op.format : ''}-->${syntax}${run}${syntax}<!--/zbb9-->`,
            )
            .replaceAll('\n', nl);
          expect(bodyOf(after).trimEnd()).toBe(expected);
          // No ledger entry of his is lost (#2598).
          expect(problemsOf(parse(after))).toEqual(problemsOf(parse(text)));
          expectSound(name, after);
        });
});

describe('at the start of an item’s text (#2591)', () => {
  it('the opener on a line of its own, as §3.3 writes one there, and the run under it', () => {
    const text = file(`- one${INS}`, { k3x9: 'bo' });
    const after = applyChanges(
      text,
      trackedFormat(
        text,
        { from: 2, to: text.indexOf('<!--/k3x9-->') + 12 },
        FORMATS[0]![1],
        context(ada, IDS),
      ).changes,
    );
    expect(bodyOf(after).trimEnd()).toBe(`- <!--fmt zbb9 +bold-->\n  **one${INS}**<!--/zbb9-->`);
    expectSound('item', after);
  });
});

describe('cut as before where their insertion has a space against it (#2591)', () => {
  it('Bold on `1 ` and their `2`: two runs, one each side of the space', () => {
    const text = file(`P 1 ${INS} q.`, { k3x9: 'bo' });
    const from = text.indexOf('1 ');
    const to = text.indexOf('<!--/k3x9-->') + 12;
    const after = applyChanges(
      text,
      trackedFormat(text, { from, to }, FORMATS[0]![1], context(ada, IDS)).changes,
    );
    expect(bodyOf(after).trimEnd()).toBe(
      'P <!--fmt zbb9 +bold-->**1**<!--/zbb9--> <!--ins k3x9--><!--fmt zbb9 +bold-->**2**<!--/zbb9--><!--/k3x9--> q.',
    );
  });
});

// His marks far from the edit, in a paragraph before it and one after it: their entries stay
// (#2598).
describe('his marks far from the edit keep their entries (#2591)', () => {
  it('Bold around his insertion, between his paragraphs', () => {
    const text = file(
      `Alpha <!--ins m7w2-->new<!--/m7w2--> one.\n\nP 1${INS} q.\n\nOmega <!--del q4tc old--> two.`,
      { m7w2: 'bo', k3x9: 'bo', q4tc: 'bo' },
    );
    const from = text.indexOf('1<!--ins k3x9');
    const to = text.indexOf('<!--/k3x9-->') + 12;
    const after = applyChanges(
      text,
      trackedFormat(text, { from, to }, FORMATS[0]![1], context(ada, IDS)).changes,
    );
    const read = parse(after);
    for (const id of ['m7w2', 'k3x9', 'q4tc'])
      expect(read.marks.find((mark) => mark.id === id)?.entry.by).toBe('bo');
    expect(problemsOf(read)).toEqual(problemsOf(parse(text)));
    expect(bodyOf(after)).toContain(`<!--fmt zbb9 +bold-->**1${INS}**<!--/zbb9-->`);
    expectSound('far', after);
  }, 60_000);
});
