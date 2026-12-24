// #2563: rejecting a block's type change with another person's opener right after its own. The
// reject stands where the file it writes has that opener alone on its line before the block (§3.3),
// which is the form the file had before the type was changed; elsewhere it is refused, as before.
// Bo's mark is written by `trackedEdit`, as Bo; Ada's change of kind over it is written by hand,
// as the writer of #2252 will write it.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { canReject, reject, rejectAll, rejectMarks, rejectReason } from './decide.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

const bo = { handle: 'bo', name: 'Bo Chen' };
const STACKED = /can't be rejected while another change starts the block/;

/** The file with Bo's edit at the start of the paragraph `Qa1 one three.` (inside `> ` for a
 * quote), written as Bo, in LF or CRLF. */
function bosFile(kind: 'ins' | 'del' | 'sub', quote: boolean, eol: string): string {
  const lead = quote ? '> ' : '';
  const text = file(`Above.\n\n${lead}Qa1 one three.\n\nBelow.`).replaceAll('\n', eol);
  const at = text.indexOf('Qa1');
  const edit = {
    ins: { from: at, to: at, insert: 'Z' },
    del: { from: at, to: at + 1, insert: '' },
    sub: { from: at, to: at + 1, insert: 'Y' },
  }[kind];
  return applyChanges(text, trackedEdit(text, edit, { author: bo, time: '2026-10-13T22:30Z' }));
}

/** Ada's change of kind over Bo's file: the block's new syntax `prefix` and her opener in front of
 * Bo's, on the item's line (`same`) or with his opener on the next line at the item's text
 * (`carrier`). Bo's opener, written alone on its line before the paragraph, comes onto the item's
 * line. */
function adasKind(
  before: string,
  prefix: string,
  was: string,
  form: 'same' | 'carrier',
  eol: string,
): string {
  const parsed = parse(before);
  const theirs = parsed.marks.find((mark) => mark.entry.by === 'bo')!;
  const segment = theirs.segments[0]!;
  const carrier = segment.carrier!;
  const opener = before.slice(segment.open.from, segment.open.to);
  const lead = /^(?:> )?/.exec(before.slice(before.lastIndexOf('\n', segment.open.from) + 1))![0];
  const start = segment.open.from - lead.length;
  const end = before.indexOf(`${eol}${eol}Below.`);
  const indent = ' '.repeat(prefix.length);
  const head =
    form === 'same'
      ? `${prefix}<!--fmt m7w2 was=${was}-->${opener}`
      : `${prefix}<!--fmt m7w2 was=${was}-->${eol}${indent}${opener}${eol}${indent}`;
  const body = before.slice(carrier.to, end);
  const written = `${before.slice(0, start)}${head}${body}<!--/m7w2-->${before.slice(end)}`;
  return written.replace(
    `marks:${eol}`,
    `marks:${eol}  m7w2: {by: ada, at: 2026-12-21T10:00Z}${eol}`,
  );
}

const bodyOf = (text: string) => text.slice(0, parse(text).ledgerRange?.from ?? text.length);

describe('rejecting a type change over another opener gives back the file as it was', () => {
  const rows: [string, string, string, boolean, ('same' | 'carrier')[]][] = [
    ['Bullets', '- ', 'p', false, ['same', 'carrier']],
    ['Numbers', '1. ', 'p', false, ['same', 'carrier']],
    ['Checkboxes', '- [ ] ', 'p', false, ['same']],
    ['Bullets, from a quote', '- ', 'quote', true, ['same']],
  ];
  for (const [name, prefix, was, quote, forms] of rows) {
    for (const kind of ['ins', 'del', 'sub'] as const) {
      for (const form of forms) {
        for (const [eolName, eol] of [
          ['LF', '\n'],
          ['CRLF', '\r\n'],
        ] as const) {
          it(`${name}, Bo's ${kind}, ${form}, ${eolName}`, () => {
            const before = bosFile(kind, quote, eol);
            expect(parse(before).warnings).toEqual([]);
            const text = adasKind(before, prefix, was, form, eol);
            const parsed = parse(text);
            const ada = parsed.marks.find((mark) => mark.id === 'm7w2')!;
            expect(canReject(parsed, ada)).toBe(true);
            expect(rejectReason(parsed, ada)).toBeUndefined();
            const rejected = applyChanges(text, reject(text, 'm7w2'));
            // Bo's opener alone on its line, as Bo wrote it: the bytes of the file before.
            expect(bodyOf(rejected)).toBe(bodyOf(before));
            expect(applyChanges(text, rejectMarks(text, ['m7w2']))).toBe(rejected);
            expect(bodyOf(applyChanges(text, rejectAll(text)))).toBe(
              bodyOf(applyChanges(before, rejectAll(before))),
            );
            expectSound(`${name} ${kind} ${form}`, text);
          });
        }
      }
    }
  }
});

describe('rejecting it is still refused where the opener would start a line with text', () => {
  const INS = '<!--ins k3x9-->Z<!--/k3x9-->';
  const marks = { k3x9: 'bo', k3y9: 'bo', m7w2: 'ada' };
  const planted: [string, string][] = [
    // Bo's opener on the item's next line, at its text: the reject would leave it in front of text.
    ['the next line', `- <!--fmt m7w2 was=p-->\n  ${INS}a1 one three.<!--/m7w2-->`],
    // An item in an item: the opener would come onto the outer item's text.
    ['a nested item', `- top\n  - <!--fmt m7w2 was=p-->${INS}a1 one three.<!--/m7w2-->`],
    // Two openers: the second would start the paragraph's line, with text after it.
    [
      'two openers',
      `- <!--fmt m7w2 was=p--><!--ins k3x9--><!--ins k3y9-->W<!--/k3y9-->Z<!--/k3x9-->a1 one three.<!--/m7w2-->`,
    ],
  ];
  for (const [name, form] of planted) {
    for (const eol of ['\n', '\r\n']) {
      it(`${name}${eol === '\n' ? '' : ', CRLF'}`, () => {
        const text = file(`Above.\n\n${form}\n\nBelow.`, marks).replaceAll('\n', eol);
        expect(() => reject(text, 'm7w2')).toThrow(STACKED);
        expect(() => rejectMarks(text, ['m7w2'])).toThrow();
        // Rejecting everything decides Bo's first, and then Ada's stands.
        expect(() => rejectAll(text)).not.toThrow();
      });
    }
  }
});
