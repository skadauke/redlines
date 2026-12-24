// An inline format on words beside another person's pending change in the same paragraph (#2488):
// the fine form writes the author's mark on their own words and leaves theirs outside, where it
// reads right in every order of deciding both. The Epic refused the fine form there, and the
// replacement it widened to took their change into its old text: accepting it accepted theirs.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectMarks } from './decide.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { EditError } from './errors.ts';
import { TAKES_IN, THEIRS_FIRST } from './takes-in.ts';
import { pendingInTheWay } from './track.ts';
import type { FormatOp } from './format-ops.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';

const OPS: [string, FormatOp][] = [
  ['Bold', { kind: 'inline', format: 'bold', on: true }],
  ['Italic', { kind: 'inline', format: 'italic', on: true }],
  ['Strikethrough', { kind: 'inline', format: 'strike', on: true }],
  ['Code', { kind: 'inline', format: 'code', on: true }],
  ['Subscript', { kind: 'inline', format: 'sub', on: true }],
  ['Link', { kind: 'link', url: 'https://example.org' }],
];

/** Bo's change, by kind, before or after the selected word. */
const THEIRS: [string, string][] = [
  ['insertion', '<!--ins b2b2-->his<!--/b2b2-->'],
  ['deletion', '<!--del b2b2 his-->'],
  ['substitution', '<!--sub b2b2 her-->his<!--/b2b2-->'],
  ['format', '<!--fmt b2b2 +italic-->*his*<!--/b2b2-->'],
];

const BLOCKS: [string, (line: string) => string][] = [
  ['paragraph', (line) => `${line}\n`],
  ['list item', (line) => `- ${line}\n- more\n`],
  ['quote', (line) => `> ${line}\n`],
  ['table cell', (line) => `| a | b |\n| - | - |\n| ${line} | c |\n`],
];

/** Ids enough for every write the format tries. */
const IDS = ['k3x9', 'm4n5', 'p6q7', 'r8s9', 't2v3', 'w4x5', 'z6b7', 'c8d9'];

describe('an inline format beside their change (#2488)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [block, wrap] of BLOCKS)
      for (const [kind, mark] of THEIRS)
        for (const side of ['before', 'after'] as const) {
          const line = side === 'before' ? `Bo ${mark} and y` : `Bo and ${mark} y`;
          const text = file(wrap(line), { b2b2: 'bo' }).replaceAll('\n', eol);
          const from = text.indexOf('and');
          const range = { from, to: from + 3 };
          for (const [name, op] of OPS) {
            const label = `${name} ${side} Bo's ${kind}, ${block}, ${eol === '\n' ? 'LF' : 'CRLF'}`;
            it(label, () => {
              const done = trackedFormat(text, range, op, context(ada, ['k3x9']));
              const after = applyChanges(text, done.changes);
              // Bo's mark stands outside the author's, whole, and the author's mark is on `and`.
              const read = parse(after);
              const theirs = read.marks.find((m) => m.id === 'b2b2');
              const mine = read.marks.find((m) => m.id === 'k3x9');
              expect(theirs, after).toBeDefined();
              expect(mine?.kind, after).toBe('fmt');
              const body = after.slice(0, read.ledgerRange?.from ?? after.length);
              expect(body).toContain(mark);
              expectSound(label, after);
            });
          }
        }
});

describe('an inline format that reaches into their change (#2488)', () => {
  for (const [name, op] of OPS) {
    it(`${name} over Bo's insertion and the words beside it keeps his insertion outside`, () => {
      const text = file('Bo <!--ins b2b2-->his<!--/b2b2--> and y.\n', { b2b2: 'bo' });
      const from = text.indexOf('his');
      const range = { from, to: text.indexOf(' y.') };
      const done = trackedFormat(text, range, op, context(ada, ['k3x9', 'm4n5', 'p6q7']));
      const after = applyChanges(text, done.changes);
      // Accepting the author's change never accepts Bo's: his mark stands, outside any old text.
      const read = parse(after);
      expect(
        read.marks.find((m) => m.id === 'b2b2'),
        after,
      ).toBeDefined();
      expectSound(name, after);
    });
  }
});

describe('the bytes beside each kind of their change (#2488)', () => {
  const bold = { kind: 'inline', format: 'bold', on: true } as const;
  for (const eol of ['\n', '\r\n'])
    for (const [kind, mark] of THEIRS) {
      it(`Bold beside Bo's ${kind}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const text = file(`Bo ${mark} and y.\n`, { b2b2: 'bo' }).replaceAll('\n', eol);
        const from = text.indexOf('and');
        const done = trackedFormat(text, { from, to: from + 3 }, bold, context(ada, ['k3x9']));
        const after = applyChanges(text, done.changes);
        const body = after.slice(0, parse(after).ledgerRange?.from).trimEnd();
        expect(body).toBe(`Bo ${mark} <!--fmt k3x9 +bold-->**and**<!--/k3x9--> y.`);
        expect(after).toContain(`  k3x9: {by: ada, at: 2026-10-31T09:00Z}${eol}`);
      });
    }
});

describe('where nothing narrower than a replacement holding their change reads right (#2488)', () => {
  /** The refusal of `op` on the text between ‹ and ›, Track Changes on. */
  const refusalOf = (marked: string, op: FormatOp): EditError => {
    const text = file(marked.replace('‹', '').replace('›', ''), { b2b2: 'bo' });
    const from = marked.indexOf('‹');
    const range = { from, to: marked.indexOf('›') - 1 };
    try {
      trackedFormat(text, range, op, context(ada, IDS));
    } catch (error) {
      if (error instanceof EditError) return error;
      throw error;
    }
    throw new Error(`written: ${marked}`);
  };
  /** The same made with Track Changes off. */
  const untracked = (marked: string, op: FormatOp): string => {
    const text = file(marked.replace('‹', '').replace('›', ''), { b2b2: 'bo' });
    const from = marked.indexOf('‹');
    const range = { from, to: marked.indexOf('›') - 1 };
    return applyChanges(text, untrackedFormat(text, range, op));
  };
  const bold = { kind: 'inline', format: 'bold', on: true } as const;

  it('asks to make it without tracking where that keeps their change pending', () => {
    for (const [marked, op] of [['a ‹and›<!--ins b2b2-->\\<!--/b2b2--> y.\n', bold]] as const) {
      const error = refusalOf(marked, op);
      expect(error.message, marked).toBe(TAKES_IN);
      expect(pendingInTheWay(error)).toBe(false);
      // Make Edit's write keeps his insertion as it was.
      expect(untracked(marked, op)).toContain('<!--ins b2b2-->');
      expect(parse(untracked(marked, op)).marks.map((m) => m.id)).toContain('b2b2');
    }
  });

  it('asks to accept theirs first where the change made without tracking breaks theirs too', () => {
    for (const [marked, op] of [
      // The selection reaches into his insertion.
      ['Alpha bra<!--ins b2b2-->vo ‹ch<!--/b2b2-->arlie› delta echo.\n', bold],
      [
        'Alpha bra<!--ins b2b2-->vo ‹ch<!--/b2b2-->arlie› delta echo.\n',
        { kind: 'inline', format: 'code', on: true },
      ],
      // Bold off, and Clear, on his own pending bold.
      [
        'a <!--fmt b2b2 +bold-->**‹and›**<!--/b2b2--> y.\n',
        { kind: 'inline', format: 'bold', on: false },
      ],
      ['a <!--fmt b2b2 +bold-->**‹and›**<!--/b2b2--> y.\n', { kind: 'clear' }],
    ] as const) {
      const error = refusalOf(marked, op);
      expect(error.message, marked).toBe(THEIRS_FIRST);
      expect(pendingInTheWay(error)).toBe(true);
    }
  });
});

describe('a format over the author’s own change, with theirs elsewhere in the paragraph (#2493)', () => {
  // The Epic folded Bo's insertion into the replacement; round 1 asked to accept it, though it is
  // not in the way: the replacement of the least text that holds Ada's own insertion is written.
  for (const [marked, op, written] of [
    [
      'Zed <!--ins b2b2-->Alpha<!--/b2b2--> bra<!--ins k2k2-->vo ‹ch<!--/k2k2-->arlie› delta echo.',
      { kind: 'inline', format: 'bold', on: true },
      'Zed <!--ins b2b2-->Alpha<!--/b2b2--> bra<!--sub m4n5 <!-\\-ins k2k2-\\->vo ch<!-\\-/k2k2-\\->arlie-->vo **charlie**<!--/m4n5--> delta echo.',
    ],
    [
      'Zed <!--ins b2b2-->Alpha<!--/b2b2--> bravo ‹ch<!--ins k2k2-->arl<!--/k2k2-->ie› delta echo.',
      { kind: 'inline', format: 'code', on: true },
      'Zed <!--ins b2b2-->Alpha<!--/b2b2--> bravo <!--sub m4n5 ch<!-\\-ins k2k2-\\->arl<!-\\-/k2k2-\\->ie-->`charlie`<!--/m4n5--> delta echo.',
    ],
    [
      // Round 1 asked to make it without tracking: Ada's words alone are replaced.
      'x_ <!--ins b2b2-->q<!--/b2b2--> ‹and›_y.',
      { kind: 'inline', format: 'italic', on: true },
      'x_ <!--ins b2b2-->q<!--/b2b2--> <!--sub k3x9 and-->*and*<!--/k3x9-->_y.',
    ],
  ] as const) {
    it(`${op.kind === 'inline' ? op.format : op.kind}: ${marked}`, () => {
      const text = file(marked.replace('‹', '').replace('›', ''), { b2b2: 'bo', k2k2: 'ada' });
      const range = { from: marked.indexOf('‹'), to: marked.indexOf('›') - 1 };
      const done = trackedFormat(text, range, op, context(ada, IDS));
      const after = applyChanges(text, done.changes);
      expect(after.slice(0, parse(after).ledgerRange?.from).trimEnd()).toBe(written);
      expect(parse(after).ledger.marks.b2b2).toEqual(parse(text).ledger.marks.b2b2);
      // Rejecting the format gives back her own pending marks, and the file.
      const back = applyChanges(after, rejectMarks(after, done.markIds));
      expect(back.slice(0, parse(back).ledgerRange?.from)).toBe(
        text.slice(0, parse(text).ledgerRange?.from),
      );
      expectSound(marked, after);
    });
  }
});
