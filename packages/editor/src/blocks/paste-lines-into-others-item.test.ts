// @vitest-environment happy-dom
// Lines pasted into another person's pending item, with Track Changes on (#2024): Bo typed a bullet
// (below a paragraph, or after a Return in its middle or at its end), and Ada pastes two lines into
// it, the second indented as the item's text is. Written as a split between them, the second line's
// indentation is the item's only while Bo's change stands: rejecting it makes the indentation text.
// The breaks between the pasted lines are text of Ada's insertion instead, as where both splits are
// her own (#1964), and every order of decisions reads alike.
//
// Each row is played through the editor's paste, in LF and in CRLF, and holds: no refusal, Bo's
// marks live and his, the file read alike in every order of decisions (`expectSound`), the newest
// view the text the same paste makes with Track Changes off, and the suite's invariants. The issue's
// own rows pin the file.
import { describe, expect, it } from 'vitest';
import { newestView, parse } from '@redlines/format';
import { expectSound } from '../../../format/src/oracle.ts';
import { problemsOf } from '../../../format/src/test-helpers.ts';
import { checkInvariants, runScript } from './script.ts';

const LEDGER = (ids: readonly string[]) =>
  `⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎${ids.map((id) => `  ${id}: {by: bo, at: 2026-11-01T10:00Z}⏎`).join('')}-->`;

interface Shape {
  where: string;
  doc: string;
  /** Bo's marks in `doc`. */
  bos: readonly string[];
  /** The indentation of the item's text. */
  indent: string;
  /** The newest view of `doc`, where the same paste is played with Track Changes off. */
  plain: string;
}

const SHAPES: Shape[] = [
  {
    where: 'his empty bullet under a paragraph',
    doc: 'text<!--ins m2bd--><!--split n8fx-->⏎⏎- ‸<!--/m2bd-->',
    plain: 'text⏎⏎- ‸',
    bos: ['m2bd', 'n8fx'],
    indent: '  ',
  },
  {
    where: 'the end of his bullet’s text',
    doc: 'text<!--ins m2bd--><!--split n8fx-->⏎⏎- ab‸<!--/m2bd-->',
    plain: 'text⏎⏎- ab‸',
    bos: ['m2bd', 'n8fx'],
    indent: '  ',
  },
  {
    where: 'the middle of his bullet’s text',
    doc: 'text<!--ins m2bd--><!--split n8fx-->⏎⏎- a‸b<!--/m2bd-->',
    plain: 'text⏎⏎- a‸b',
    bos: ['m2bd', 'n8fx'],
    indent: '  ',
  },
  {
    where: 'his numbered item',
    doc: 'text<!--ins m2bd--><!--split n8fx-->⏎⏎1. ‸<!--/m2bd-->',
    plain: 'text⏎⏎1. ‸',
    bos: ['m2bd', 'n8fx'],
    indent: '   ',
  },
  {
    where: 'his task',
    doc: 'text<!--ins m2bd--><!--split n8fx-->⏎⏎- [ ] ‸<!--/m2bd-->',
    plain: 'text⏎⏎- [ ] ‸',
    bos: ['m2bd', 'n8fx'],
    indent: '  ',
  },
  {
    where: 'his nested bullet, after a Return in a nested item',
    doc: '- one⏎  - a<!--split n8fx-->⏎  - ‸',
    plain: '- one⏎  - a⏎  - ‸',
    bos: ['n8fx'],
    indent: '    ',
  },
  // As the editor writes a Return and `- ` typed in a paragraph: his split, the bullet after it.
  {
    where: 'his bullet after a Return in the middle of a paragraph',
    doc: 'te<!--split n8fx-->⏎⏎- ‸xt',
    plain: 'te⏎⏎- ‸xt',
    bos: ['n8fx'],
    indent: '  ',
  },
  {
    where: 'his bullet after a Return at the end of a paragraph',
    doc: 'text<!--split n8fx-->⏎⏎- ‸',
    plain: 'text⏎⏎- ‸',
    bos: ['n8fx'],
    indent: '  ',
  },
];

const PASTES = (indent: string) => [
  `pqa⏎⏎${indent}pqb`,
  `pqa⏎${indent}pqb`,
  `pqa⏎⏎${indent} pqb`,
  'pqa⏎⏎pqb',
  'pqa⏎pqb',
];

/** The files the issue's rows write (format §3.12, #2024), the markers shortened. */
const PINNED: Record<string, string> = {
  'his empty bullet under a paragraph|pqa⏎⏎  pqb':
    'text<ins><split>⏎⏎- </ins><ins>⏎  pqa⏎⏎  pqb</ins>',
  'his empty bullet under a paragraph|pqa⏎  pqb':
    'text<ins><split>⏎⏎- </ins><ins>⏎  pqa⏎  pqb</ins>',
};

const lf = (s: string) => s.replace(/\r\n/g, '\n');

describe('lines pasted into Bo’s pending item (#2024)', () => {
  for (const shape of SHAPES) {
    for (const paste of PASTES(shape.indent)) {
      for (const eol of ['lf', 'crlf'] as const) {
        it(`${shape.where}: ${paste}, ${eol}`, () => {
          const doc = shape.doc + LEDGER(shape.bos);
          const play = (tc: boolean) =>
            runScript({
              name: `${shape.where} ${paste} ${eol}`,
              doc: ((d: string) => (eol === 'crlf' ? d.replaceAll('⏎', '\r\n') : d))(
                tc ? doc : shape.plain,
              ),
              keys: [{ paste: paste.replaceAll('⏎', '\n') }],
              tc,
              expect: {},
            });
          const result = play(true);
          expect(result.refusals).toEqual([]);
          const marks = parse(result.file).marks;
          for (const id of shape.bos) {
            expect(marks.find((mark) => mark.id === id)?.entry.by, `${id} live and Bo's`).toBe(
              'bo',
            );
          }
          expect(result.file.includes('-\\-'), 'no mark in a payload').toBe(false);
          expectSound(`${shape.where}: ${paste}`, result.file);
          // (Lines pasted flush, the second one at the margin: with Track Changes off the paste
          // indents it into the item, and with it on it stays a paragraph after the list, #2191.)
          if (!/⏎(?:⏎)?pqb/.test(paste)) {
            const off = play(false);
            expect(lf(newestView(result.file).text)).toBe(lf(newestView(off.file).text));
          }
          const pinned = PINNED[`${shape.where}|${paste}`];
          if (pinned !== undefined) {
            expect(lf(result.caret).replace('‸', '').replace(/⏎+$/, '')).toBe(pinned);
          }
          checkInvariants(result);
        });
      }
    }
  }
});

// Round 2 of #2502's review: Shift-Return in an item nested under an item whose line follows a
// pending split (another person's or the author's own). The break goes on under the nested item,
// whose own line it reads its prefix from, not its parent's: the hard break is written, as Track
// Changes off writes it, and no new bullet.
describe('Shift-Return in a nested item under an item after a pending split: a hard break', () => {
  const ledger = (by: string) =>
    `⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  m2bd: {by: ${by}, at: 2026-11-01T10:00Z}⏎  n8fx: {by: ${by}, at: 2026-11-01T10:00Z}⏎-->`;
  for (const [shape, body] of [
    [
      'text<!--ins m2bd--><!--split n8fx-->⏎⏎- ab<!--/m2bd-->⏎  - cd‸',
      'text<!--ins m2bd--><!--split n8fx-->⏎⏎- ab<!--/m2bd-->⏎  - cd<!--ins zbb9--><!--split zcb9-->\\⏎    x<!--/zbb9-->',
    ],
    [
      '- one<!--ins m2bd--><!--split n8fx-->⏎  - two<!--/m2bd-->⏎    - th‸',
      '- one<!--ins m2bd--><!--split n8fx-->⏎  - two<!--/m2bd-->⏎    - th<!--ins zbb9--><!--split zcb9-->\\⏎      x<!--/zbb9-->',
    ],
  ] as const) {
    for (const by of ['bo', 'ada'] as const) {
      for (const eol of ['LF', 'CRLF'] as const) {
        it(`${shape}, ${by === 'bo' ? 'Bo’s' : 'Ada’s own'} split, ${eol}`, () => {
          const nl = eol === 'CRLF' ? '\r\n' : '\n';
          const doc = (shape + ledger(by)).replaceAll('⏎', eol === 'CRLF' ? '\r⏎' : '⏎');
          const keys = ['Shift-Enter' as const, { type: 'x' }];
          const on = runScript({ name: doc, doc, keys, tc: true, expect: {} });
          const off = runScript({ name: doc, doc, keys, tc: false, expect: {} });
          expect(on.refusals).toEqual([]);
          expect(on.file.split(`${nl}${nl}<!-- redlines`)[0]).toBe(body.replaceAll('⏎', nl));
          // The pending item's marks are live, and their author's.
          const live = parse(on.file).marks.filter((mark) => ['m2bd', 'n8fx'].includes(mark.id));
          expect(live.map((mark) => mark.entry.by)).toEqual([by, by]);
          expectSound(doc, on.file);
          checkInvariants(on);
          expect(newestView(on.file).text).toBe(newestView(off.file).text);
        });
      }
    }
  }
});

// #2518: three lines, or a line after a tab, pasted into Bo's pending item in a quote or a callout.
// A plain paste there goes in as it came (another person's change is in the quote, #2191): the lines
// after a blank line are at the margin, out of the quote, and the tab makes code of the line. The
// code is written whole, its closer on the line after it, as four spaces are (before, a tab was left
// to the narrower write, which would put the closer in the code, and the quote was replaced with
// Bo's marks in its old text).
describe('lines pasted into Bo’s pending item in a quote (#2518)', () => {
  const shapes = [
    ['his bullet in a quote', '> text<!--ins m2bd--><!--split n8fx-->⏎>⏎> - ‸<!--/m2bd-->', '  '],
    [
      'his numbered item in a quote',
      '> text<!--ins m2bd--><!--split n8fx-->⏎>⏎> 1. ‸<!--/m2bd-->',
      '   ',
    ],
    // Bo's marks far from the paste too, a block before and a block after (#2598).
    [
      'his bullet in a quote, his marks far from it',
      'Far <!--ins m3bd-->up<!--/m3bd-->.⏎⏎> text<!--ins m2bd--><!--split n8fx-->⏎>⏎> - ‸<!--/m2bd-->⏎⏎After <!--ins m4bd-->down<!--/m4bd-->.',
      '  ',
    ],
    [
      'his bullet in a callout',
      '> [!NOTE]⏎> text<!--ins m2bd--><!--split n8fx-->⏎>⏎> - ‸<!--/m2bd-->',
      '  ',
    ],
  ] as const;
  const pinned: Record<string, string> = {
    'his bullet in a quote|pqa⏎⏎\tpqb':
      '> text<ins><split>⏎>⏎> - </ins><ins>⏎>   pqa<split>⏎⏎\tpqb⏎</ins>',
    'his bullet in a quote|pqa⏎⏎  pqb⏎⏎  pqc':
      '> text<ins><split>⏎>⏎> - </ins><ins>⏎>   pqa⏎⏎  pqb⏎⏎  pqc</ins>',
  };
  for (const [where, shape, indent] of shapes) {
    for (const paste of [
      `pqa⏎⏎${indent}pqb⏎⏎${indent}pqc`,
      'pqa⏎⏎\tpqb',
      'pqa⏎⏎\tpqb⏎⏎\tpqc',
      'pqa⏎⏎    pqb',
    ]) {
      for (const eol of ['lf', 'crlf'] as const) {
        it(`${where}: ${paste}, ${eol}`, () => {
          const crlf = (d: string) => (eol === 'crlf' ? d.replaceAll('⏎', '\r\n') : d);
          const bos = ['m2bd', 'n8fx', 'm3bd', 'm4bd'].filter((id) => shape.includes(id));
          const doc = crlf(shape + LEDGER(bos));
          const result = runScript({
            name: `${where} ${paste} ${eol}`,
            doc,
            keys: [{ paste: paste.replaceAll('⏎', '\n') }],
            tc: true,
            expect: {},
          });
          expect(result.refusals).toEqual([]);
          const marks = parse(result.file).marks;
          for (const id of bos) {
            expect(marks.find((mark) => mark.id === id)?.entry.by, `${id} live and Bo's`).toBe(
              'bo',
            );
          }
          expect(result.file.includes('-\\-'), 'no mark in a payload').toBe(false);
          expect(result.file.includes('\r\n')).toBe(eol === 'crlf');
          expectSound(`${where}: ${paste}`, result.file);
          // No ledger entry of his is dropped (#2598): no new problem in the file.
          const before = new Set(problemsOf(parse(doc)));
          expect(problemsOf(parse(result.file)).filter((p) => !before.has(p))).toEqual([]);
          // The newest view is the paste as it came, at the caret.
          const plain = shape.replace(/<!--[^>]*-->/g, '').replaceAll('⏎', '\n');
          const at = plain.indexOf('‸');
          const pasted = paste.replaceAll('⏎', eol === 'crlf' ? '\r\n' : '\n');
          // (Before a block after the code, the closer's own line reads as one more blank line, as
          // it does for four spaces: #2189.)
          const runs = (text: string) =>
            lf(text)
              .trimEnd()
              .replace(/\n{3,}/g, '\n\n');
          expect(runs(newestView(result.file).text)).toBe(
            runs(plain.slice(0, at) + pasted + plain.slice(at + 1)),
          );
          const pin = pinned[`${where}|${paste}`];
          if (pin !== undefined) {
            expect(lf(result.caret).replace('‸', '').replace(/⏎+$/, '')).toBe(pin);
          }
          checkInvariants(result);
        });
      }
    }
  }
});
