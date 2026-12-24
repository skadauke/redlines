// #2252: a block command over another person's pending change keeps their edit a change of its own
// (a change of kind around it) where a bounded reading proves every order of decisions alike, and
// writes as before (a replacement that takes it in, which #2398's card asks about on Accept)
// elsewhere. Each row is read in every order (`expectSound`), and each mark decided alone leaves
// the file as its old or its new text: Ada's rejected gives the file before, and Bo's rejected gives
// Ada's command made on the file with his change rejected.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject, rejectMarks } from './decide.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import type { FormatOp } from './format-ops.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, file, problemsOf } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import type { EditContext } from './types.ts';
import { newestView, originalView } from './views.ts';

const ctx: EditContext = { author: ada, time: '2026-12-21T10:00Z' };

const MARKS = {
  insertion: '<!--ins k3x9-->Z<!--/k3x9-->',
  deletion: '<!--del k3x9 Q-->',
  substitution: '<!--sub k3x9 old-->Y<!--/k3x9-->',
} as const;
const ANCHORS = {
  comment: ['c3x9', '<!--cmt c3x9-->two<!--/c3x9-->'],
  highlight: ['k3x9', '<!--hl k3x9-->two<!--/k3x9-->'],
} as const;

const OPS: Record<string, FormatOp> = {
  'Heading 2': { kind: 'block', to: 'h2' },
  'Heading 1': { kind: 'block', to: 'h1' },
  Bullets: { kind: 'block', to: 'ul' },
  Numbers: { kind: 'block', to: 'ol' },
  Checkboxes: { kind: 'block', to: 'task' },
  Quote: { kind: 'block', to: 'quote' },
};

/** A file and the caret's range, from a body with `‸` where the range starts and ends (one `‸` is a
 * caret), in LF or CRLF. */
function build(body: string, marks: Record<string, string>, eol: string) {
  const carets: number[] = [];
  let plain = body;
  for (let at = plain.indexOf('‸'); at >= 0; at = plain.indexOf('‸')) {
    carets.push(at);
    plain = plain.slice(0, at) + plain.slice(at + 1);
  }
  const lf = file(plain, marks);
  const map = (at: number) => at + (eol.length - 1) * (lf.slice(0, at).split('\n').length - 1);
  return {
    text: lf.replaceAll('\n', eol),
    range: { from: map(carets[0]!), to: map(carets.at(-1)!) },
  };
}

/** The paragraph `a1 one three.` between `Above.` and `Below.` with another person's edit at its
 * start, written by `trackedEdit` as they would write it (their opener alone on its line, §3.3),
 * in LF or CRLF, and the caret after `a`. */
function startedBy(kind: keyof typeof MARKS, eol: string, who = 'bo') {
  const base = { insertion: 'a1', deletion: 'Qa1', substitution: 'olda1' }[kind];
  const plain = file(`Above.\n\n${base} one three.\n\nBelow.`).replaceAll('\n', eol);
  const at = plain.indexOf(base);
  const edit = {
    insertion: { from: at, to: at, insert: 'Z' },
    deletion: { from: at, to: at + 1, insert: '' },
    substitution: { from: at, to: at + 3, insert: 'Y' },
  }[kind];
  const author = { handle: who, name: who === 'bo' ? 'Bo Chen' : 'Cy' };
  const text = applyChanges(plain, trackedEdit(plain, edit, { author, time: '2026-10-13T22:30Z' }));
  const caret = text.indexOf('a1 one') + 1;
  return { text, range: { from: caret, to: caret }, id: parse(text).marks[0]!.id };
}

/** Fails where the write drops a ledger entry that the file had (#2598: the oracle doesn't see it). */
function keepsEntries(before: string, after: string) {
  const was = new Set(problemsOf(parse(before)));
  expect(
    problemsOf(parse(after)).filter((p) => p.startsWith('missing-entry') && !was.has(p)),
  ).toEqual([]);
}

/** The write of `op`, with the checks every row makes, and whether Bo's mark stayed live. */
function written(text: string, range: { from: number; to: number }, op: FormatOp, id: string) {
  const changes = trackedFormat(text, range, op, ctx).changes;
  const after = applyChanges(text, changes);
  expectSound('every order', after);
  keepsEntries(text, after);
  const live = parse(after).marks.some((mark) => mark.id === id && mark.entry.by === 'bo');
  return { after, live };
}

/** Each mark decided alone leaves the file as its old or new text. */
function decidedAlone(
  text: string,
  after: string,
  range: { from: number; to: number },
  op: FormatOp,
  change: boolean,
) {
  const ids = parse(after)
    .marks.filter((mark) => mark.entry.by === 'ada')
    .map((mark) => mark.id);
  const noAda = applyChanges(after, rejectMarks(after, ids));
  expect(newestView(noAda).text).toBe(newestView(text).text);
  expect(originalView(noAda).text).toBe(originalView(text).text);
  if (!change) return;
  const noBo = applyChanges(after, reject(after, 'k3x9'));
  const decision = reject(text, 'k3x9');
  const textNoBo = applyChanges(text, decision);
  // A position of `text` in the file with Bo's change rejected.
  const moved = (at: number) =>
    decision.reduce(
      (n, change) => (change.to <= at ? n + change.insert.length - (change.to - change.from) : n),
      at,
    );
  const view = newestView(textNoBo);
  const local = {
    from: view.map.fromSource(moved(range.from)),
    to: view.map.fromSource(moved(range.to)),
  };
  const made = applyChanges(view.text, untrackedFormat(view.text, local, op));
  expect(newestView(noBo).text.trimEnd()).toBe(made.trimEnd());
}

const SEPARATE: [string, string, readonly string[]][] = [
  ['in the middle of the paragraph', 'Above.\n\na‸1 one M three.\n\nBelow.', Object.keys(OPS)],
  ['at the end of the paragraph', 'Above.\n\na‸1 one three.M\n\nBelow.', Object.keys(OPS)],
  ['in the paragraph above', 'Above M here.\n\na‸1 one three.\n\nBelow.', Object.keys(OPS)],
  ['in the paragraph below', 'Above.\n\na‸1 one three.\n\nBelow M here.', Object.keys(OPS)],
  [
    'in the first of two paragraphs',
    'Above.\n\na‸1 one M three.\n\nb1 four.‸\n\nBelow.',
    Object.keys(OPS),
  ],
  // A1: their opener inline at the paragraph's start, an older form that Redlines doesn't write
  // (§3.3); under a heading's `#`s it starts no line.
  [
    'at the start of the paragraph, the opener inline (an older form), to a heading',
    'Above.\n\nMa‸1 one three.\n\nBelow.',
    ['Heading 2', 'Heading 1'],
  ],
  // B: the first item leaves its list alone; their change in the next item stays out.
  [
    'in the next item, the first item made a heading',
    'Above.\n\n- a‸1 one.\n- b1 M two.\n\nBelow.',
    ['Heading 2', 'Heading 1'],
  ],
];

describe("a block command over another person's pending change keeps it a change of its own (#2252)", () => {
  for (const eol of ['\n', '\r\n']) {
    const lf = eol === '\n' ? '' : ', CRLF';
    for (const [where, body, ops] of SEPARATE) {
      for (const name of ops) {
        const op = OPS[name]!;
        for (const [kind, mark] of Object.entries(MARKS)) {
          it(`${name}, Bo's ${kind} ${where}${lf}`, () => {
            const { text, range } = build(body.replace('M', mark), { k3x9: 'bo' }, eol);
            const { after, live } = written(text, range, op, 'k3x9');
            expect(live).toBe(true);
            expect(after).not.toContain('<!-\\-ins k3x9');
            decidedAlone(text, after, range, op, true);
          });
        }
        // (A comment or highlight at a paragraph's start, or in the next item, is refused there at the
        // Epic as before: the rows are of changes.)
        if (ops.length < Object.keys(OPS).length) continue;
        for (const [kind, [id, mark]] of Object.entries(ANCHORS)) {
          it(`${name}, Bo's ${kind} ${where}${lf}`, () => {
            const { text, range } = build(body.replace('M', mark), { [id]: 'bo' }, eol);
            const { after } = written(text, range, op, id);
            decidedAlone(text, after, range, op, false);
          });
        }
      }
    }
  }
});

describe("another person's marks far from the command keep their entries (#2598)", () => {
  for (const [name, op] of Object.entries(OPS)) {
    for (const eol of ['\n', '\r\n']) {
      it(`${name}${eol === '\n' ? '' : ', CRLF'}`, () => {
        const { text, range } = build(
          'First <!--ins k3x7-->far<!--/k3x7--> one.\n\nAbove.\n\na‸1 one <!--ins k3x9-->Z<!--/k3x9--> three.\n\nBelow.\n\nLast <!--del k3x8 far--> two.',
          { k3x7: 'bo', k3x8: 'cy', k3x9: 'bo' },
          eol,
        );
        const { after, live } = written(text, range, op, 'k3x9');
        expect(live).toBe(true);
        const read = parse(after);
        for (const [id, by] of [
          ['k3x7', 'bo'],
          ['k3x8', 'cy'],
        ]) {
          expect(read.marks.find((mark) => mark.id === id)?.entry.by).toBe(by);
        }
      });
    }
  }
});

describe('where the change of kind is not kept: the write as before (#2252)', () => {
  const folds = (
    body: string,
    op: FormatOp,
    marks: Record<string, string> = { k3x9: 'bo' },
    sound = true,
  ) => {
    for (const eol of ['\n', '\r\n']) {
      const { text, range } = build(body, marks, eol);
      const after = applyChanges(text, trackedFormat(text, range, op, ctx).changes);
      if (sound) expectSound('every order', after);
      keepsEntries(text, after);
      expect(parse(after).marks.some((mark) => mark.id === 'k3x9')).toBe(false);
    }
  };
  // Bo's edit at the paragraph's first character, as Bo writes it: his opener alone on its line
  // before the paragraph (§3.3). The change of kind is not written over that line: the write as
  // before, for every command, which takes his insertion or deletion into a replacement (#2563: the
  // reject of the change of kind stands there, and the writer is to follow; the Quote is #2597).
  for (const name of Object.keys(OPS)) {
    for (const kind of Object.keys(MARKS) as (keyof typeof MARKS)[]) {
      it(`${name}, Bo's ${kind} at the start of the paragraph (#2563)`, () => {
        for (const eol of ['\n', '\r\n']) {
          const { text, range, id } = startedBy(kind, eol);
          expect(parse(text).warnings).toEqual([]);
          const after = applyChanges(text, trackedFormat(text, range, OPS[name]!, ctx).changes);
          expectSound('every order', after);
          keepsEntries(text, after);
          // A substitution keeps his mark: Ada's replaces his new text, inside his (as before).
          expect(parse(after).marks.some((mark) => mark.id === id)).toBe(kind === 'substitution');
        }
      });
    }
  }
  // The bounds of the reading: past them it is not done.
  it('more than four marks in the blocks it reads', () => {
    const many = Array.from(
      { length: 5 },
      (_, i) => `w${i} <!--ins k3x${i}-->Z<!--/k3x${i}-->`,
    ).join(' ');
    const marks = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k3x${i}`, 'bo']));
    for (const eol of ['\n', '\r\n']) {
      const { text, range } = build(`Above.\n\na‸1 ${many} end.\n\nBelow.`, marks, eol);
      const after = applyChanges(text, trackedFormat(text, range, OPS['Heading 2']!, ctx).changes);
      expectSound('five marks', after);
      expect(parse(after).marks.some((mark) => mark.id === 'k3x0')).toBe(false);
    }
  });
  it('blocks of more than 8 KB', () => {
    const long = 'word '.repeat(1800);
    folds(
      `Above.\n\na‸1 one <!--ins k3x9-->Z<!--/k3x9--> ${long}three.\n\nBelow.`,
      OPS['Heading 2']!,
    );
  });
  // Another person's pending deletion of a line that opens raw HTML above (#2252's third point):
  // rejecting it could reopen the HTML block over the change of kind.
  it("another person's pending deletion of a <pre> line above", () => {
    for (const eol of ['\n', '\r\n']) {
      // Bo's insertion and Cy's deletion of the line `<pre>`, each as its author writes it.
      let text = file('Above.\n\n<pre>\nx\n\na1 one three.\n\nBelow.').replaceAll('\n', eol);
      const z = text.indexOf(' three');
      const by = (handle: string, name: string) => ({
        author: { handle, name },
        time: '2026-10-13T22:30Z',
      });
      text = applyChanges(
        text,
        trackedEdit(text, { from: z, to: z, insert: ' Z' }, by('bo', 'Bo Chen')),
      );
      const pre = text.indexOf('<pre>');
      text = applyChanges(
        text,
        trackedEdit(text, { from: pre, to: pre + 5 + eol.length, insert: '' }, by('cy', 'Cy')),
      );
      const caret = text.indexOf('a1 one') + 1;
      const after = applyChanges(
        text,
        trackedFormat(text, { from: caret, to: caret }, OPS['Heading 2']!, ctx).changes,
      );
      // (The file reads otherwise already, where Cy's deletion is rejected: the write as before,
      // which takes Bo's insertion in.)
      const bos = parse(text).marks.find((mark) => mark.entry.by === 'bo')!.id;
      expect(parse(after).marks.some((mark) => mark.id === bos)).toBe(false);
    }
  });
});
