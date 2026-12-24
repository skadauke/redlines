// #2533: a quote level beside another person's mark, written apart from it where a hand writes it,
// not asked: a heading, a quote in a list item, a callout, and Shift-Tab out of a quote whose
// next paragraph stays. Each is sound in every order, and each new mark decided alone leaves
// every line its old or its new text.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptMarks, rejectMarks } from './decide.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { readHtml } from './micromark-read.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, expectEachLineOldOrNew, file } from './test-helpers.ts';
import { newestView } from './views.ts';

const IDS = ['k3x9', 'm2b4', 'p5q6', 'r7s8', 'v2pc', 'q4wn', 'z8tk', 'f3hm', 'j6ry', 'b9dx'];
const DEEPER: FormatOp = { kind: 'quote', on: true, deeper: true };
const OFF: FormatOp = { kind: 'quote', on: false };
const BO = '<!--ins m2bd-->';

// [name, body, caret (and the end of the selection), op, the body written, LF]
const ROWS: [string, string, string, string | undefined, FormatOp, string][] = [
  [
    'Tab in a heading',
    `> # Cotton ${BO}head<!--/m2bd-->\n>\n> Oil lamps glow.\n`,
    'Cotton',
    undefined,
    DEEPER,
    '> <!--sub k3x9 # Cotton -->\n>\n> > # Cotton <!--/k3x9--><!--ins m2bd-->head<!--/m2bd-->\n>\n> Oil lamps glow.\n',
  ],
  [
    'Tab in a quote in a list item',
    `- first item\n- > Cotton wicks\n  > burn ${BO}slow<!--/m2bd--> today.\n- third item\n`,
    'wicks',
    undefined,
    DEEPER,
    '- first item\n- > <!--sub k3x9 Cotton wicks\\n  > burn -->\n  >\n  > > Cotton wicks\n  > > burn <!--/k3x9--><!--ins m2bd-->slow<!--/m2bd--> today.\n- third item\n',
  ],
  [
    'Tab in a callout',
    `> [!NOTE]\n> Cotton wicks\n> burn ${BO}slow<!--/m2bd--> today.\n`,
    'wicks',
    undefined,
    DEEPER,
    '> [!NOTE]<!--sub k3x9 \\n> Cotton wicks\\n> burn -->\n>\n> > Cotton wicks\n> > burn <!--/k3x9--><!--ins m2bd-->slow<!--/m2bd--> today.\n',
  ],
  [
    'Shift-Tab: the paragraph out of the quote, the next kept',
    `> Cotton wicks\n> burn ${BO}slow<!--/m2bd--> today.\n>\n> Oil lamps glow.\n`,
    'wicks',
    undefined,
    OFF,
    '<!--sub k3x9 > Cotton wicks\\n> burn -->\n\nCotton wicks\nburn <!--/k3x9--><!--ins m2bd-->slow<!--/m2bd--> today.<!--del m2b4 \\n>-->\n> Oil lamps glow.\n',
  ],
];

/** The body, LF, each new id read in the order it stands as `k3x9`, `m2b4`. */
function named(after: string, before: string): string {
  const known = new Set(parse(before).marks.map((mark) => mark.id));
  let body = bodyOf(after).replaceAll('\r\n', '\n');
  const fresh = parse(after)
    .marks.filter((mark) => !known.has(mark.id))
    .toSorted((a, b) => a.segments[0]!.open.from - b.segments[0]!.open.from)
    .map((mark) => mark.id);
  const names = ['k3x9', 'm2b4', 'p5q6'];
  fresh.forEach((id, i) => (body = body.replaceAll(id, `@${i}`)));
  fresh.forEach((_, i) => (body = body.replaceAll(`@${i}`, names[i]!)));
  return body;
}

describe('a quote level written apart from another person’s mark where a hand writes it (#2533)', () => {
  for (const [name, body, caret, end, op, wanted] of ROWS) {
    for (const eol of ['\n', '\r\n']) {
      const label = `${name}${eol === '\n' ? '' : ', CRLF'}`;
      it(label, () => {
        const doc = file(body, { m2bd: 'bo' }).replaceAll('\n', eol);
        const from = doc.indexOf(caret);
        const to = end ? doc.indexOf(end) + end.length : from;
        const changes = trackedFormat(doc, { from, to }, op, context(ada, IDS)).changes;
        const after = applyChanges(doc, changes);
        expect(named(after, doc).trimEnd(), label).toBe(wanted.trimEnd());
        expect(parse(after).warnings, label).toEqual([]);
        expectEveryOrderRead(label, after);
        expectEachLineOldOrNew(label, doc, after);
        // Bo's mark stands, outside every payload; Ada's, rejected, give the file back, and
        // accepted, read as Track Changes off's write.
        const adas = parse(after)
          .marks.filter((mark) => mark.entry.by === 'ada')
          .map((mark) => mark.id);
        expect(bodyOf(applyChanges(after, rejectMarks(after, adas)))).toBe(bodyOf(doc));
        const off = applyChanges(doc, untrackedFormat(doc, { from, to }, op));
        const accepted = applyChanges(after, acceptMarks(after, adas));
        expect(readHtml(newestView(accepted).text), label).toBe(readHtml(newestView(off).text));
      });
    }
  }
});
