// @vitest-environment happy-dom
// Backspace in front of a heading's `#` (or a paragraph's text) on the first line of a quote or a
// list item, Track Changes on, where another person has a pending change further down in that quote
// or item: the key's change is the line's own replacement, from the line's start, which leaves their
// mark outside it, live and theirs; nothing is asked (#2496). Before, the write took the whole quote
// or item and their change with it, so the editor asked to make the edit without tracking (#2451).
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { describe, expect, it } from 'vitest';
import { newestView, parse } from '@redlines/format';
import { expectSound } from '../../../format/src/oracle.ts';
import { checkInvariants, runScript, type Script } from './script.ts';

const LEDGER =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎marks:⏎  q7tz: {by: bo, at: 2026-11-01T10:00Z}⏎-->';
const COMMENT_LEDGER =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎comments:⏎  q7tz:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';

/** Bo's change, by kind, where a shape has THEIRS. */
const THEIRS = {
  insertion: 'two <!--ins q7tz-->new<!--/q7tz-->',
  deletion: 'two <!--del q7tz old -->',
  replacement: 'two <!--sub q7tz old-->new<!--/q7tz-->',
  comment: 'two <!--cmt q7tz-->new<!--/q7tz-->',
  split: 'two ne<!--split q7tz-->⏎⏎w',
} as const;

/** The file before the key (the caret at ‸) and the body after it, its new mark `zbb9`. */
const SHAPES: readonly (readonly [string, string, string])[] = [
  [
    'in a quote',
    '> ‸# Harbor lamp fog⏎>⏎> Ledger THEIRS.',
    '<!--sub zbb9 > # Harbor lamp fog-->⏎⏎# Harbor lamp fog<!--/zbb9-->⏎>⏎> Ledger THEIRS.',
  ],
  [
    'two quotes deep',
    '> > ‸# Harbor lamp fog⏎> >⏎> > Ledger THEIRS.',
    '<!--sub zbb9 > > # Harbor lamp fog-->⏎⏎> # Harbor lamp fog<!--/zbb9-->⏎> >⏎> > Ledger THEIRS.',
  ],
  [
    'in a list item',
    '- ‸# Harbor lamp fog⏎⏎  Ledger THEIRS.',
    '<!--sub zbb9 - # Harbor lamp fog-->⏎⏎# Harbor lamp fog<!--/zbb9-->⏎⏎  Ledger THEIRS.',
  ],
  [
    'in a quote in a list item',
    '- > ‸# Harbor lamp fog⏎  > ⏎  > Ledger THEIRS.',
    '<!--sub zbb9 - > # Harbor lamp fog-->⏎⏎- ># Harbor lamp fog<!--/zbb9-->⏎  > ⏎  > Ledger THEIRS.',
  ],
  // (Two quotes deep, the newest view keeps the next line's `> >` where the key with Track Changes
  // off makes it `> `: they read alike, a `>` ending the paragraph; pinned below.)
  [
    'a paragraph two quotes deep',
    '> > ‸a⏎> >⏎> > Ledger THEIRS.',
    '<!--sub zbb9 > > a-->⏎⏎> a<!--/zbb9-->⏎> >⏎> > Ledger THEIRS.',
  ],
  [
    'in a quote under a paragraph',
    'Para.⏎⏎> ‸# Harbor lamp fog⏎>⏎> Ledger THEIRS.',
    'Para.<!--sub zbb9 \\n\\n> # Harbor-->⏎⏎# Harbor<!--/zbb9--> lamp fog⏎>⏎> Ledger THEIRS.',
  ],
];

const html = (source: string) =>
  micromark(source.replaceAll('\r\n', '\n'), {
    allowDangerousHtml: true,
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });

const script = (doc: string, tc: boolean): Script => ({
  name: doc,
  doc,
  keys: ['Backspace'],
  tc,
  expect: {},
});

describe('#2496: Backspace in front of a heading’s # beside Bo’s change below: the line alone', () => {
  for (const [where, shape, body] of SHAPES) {
    for (const [kind, theirs] of Object.entries(THEIRS)) {
      for (const eol of ['LF', 'CRLF'] as const) {
        it(`${where}, Bo’s ${kind}, ${eol}`, () => {
          const ledger = kind === 'comment' ? COMMENT_LEDGER : LEDGER;
          const nl = eol === 'CRLF' ? '\r\n' : '\n';
          const doc = (shape.replace('THEIRS', theirs) + ledger).replaceAll(
            '⏎',
            eol === 'CRLF' ? '\r⏎' : '⏎',
          );
          const on = runScript(script(doc, true));
          checkInvariants(on);
          // Written, nothing asked or refused.
          expect(on.refusals).toEqual([]);
          // The bytes: the line's own replacement, Bo's change after it as it was.
          const want = body.replace('THEIRS', theirs).replaceAll('⏎', nl);
          expect(on.file.split(`${nl}${nl}<!-- redlines`)[0]).toBe(want);
          expect(on.file).not.toMatch(/<!-\\-/);
          // Bo's mark or comment is live, and his.
          const parsed = parse(on.file);
          if (kind === 'comment') {
            expect(parsed.ledger.comments.find((thread) => thread.id === 'q7tz')?.by).toBe('bo');
            expect(on.file).toMatch(/<!--cmt q7tz-->new<!--\/q7tz-->/);
          } else expect(parsed.marks.find((mark) => mark.id === 'q7tz')?.entry.by).toBe('bo');
          expectSound(doc, on.file);
          // The newest view reads as the key with Track Changes off.
          const off = runScript(script(doc, false));
          expect(html(newestView(on.file).text)).toBe(html(newestView(off.file).text));
        });
      }
    }
  }
});

// Finding 3 of #2568's review: two quotes deep, the newest view's next line is `> >`, the plain
// edit's `> `; the bytes differ and the reading doesn't, in every order of decisions.
describe('Backspace at a paragraph two quotes deep: the next line keeps its `> >`', () => {
  for (const eol of ['LF', 'CRLF'] as const) {
    it(eol, () => {
      const nl = eol === 'CRLF' ? '\r\n' : '\n';
      const doc = ('> > ‸a⏎> >⏎> > Ledger ' + THEIRS.insertion + '.' + LEDGER).replaceAll(
        '⏎',
        eol === 'CRLF' ? '\r⏎' : '⏎',
      );
      const on = runScript(script(doc, true));
      const off = runScript(script(doc, false));
      const lines = (text: string) => text.split(nl).slice(0, 2);
      expect(lines(newestView(on.file).text)).toEqual(['> a', '> >']);
      expect(lines(off.file)).toEqual(['> a', '> ']);
      expect(html(newestView(on.file).text)).toBe(html(newestView(off.file).text));
      expectSound(doc, on.file);
    });
  }
});

// A paragraph taken out of a quote into the item that holds it, where the quote's next line is its
// mark alone: the line's own replacement would keep that mark, and the item would be tight, while
// the key leaves a blank line there. So the line isn't written alone, and the editor asks as before
// (#2451), Bo's change as it was. A heading there reads alike either way, and is written (above).
describe('#2496: a paragraph out of a quote in an item, a bare quote line after it: asked as before', () => {
  // (Bo's split is left out: its blank line would end the quote and the item here.)
  for (const [kind, theirs] of Object.entries(THEIRS).filter(([kind]) => kind !== 'split')) {
    for (const eol of ['LF', 'CRLF'] as const) {
      it(`Bo’s ${kind}, ${eol}`, () => {
        const ledger = kind === 'comment' ? COMMENT_LEDGER : LEDGER;
        const doc = (`- > ‸Harbor lamp fog⏎  >⏎  > Ledger ${theirs}.` + ledger).replaceAll(
          '⏎',
          eol === 'CRLF' ? '\r⏎' : '⏎',
        );
        const refusal =
          "This change can't be tracked without taking in the pending changes and comments next to it.";
        const on = runScript({ ...script(doc, true), expect: { refusal } });
        expect(on.refusals).toEqual([refusal]);
        expect(on.file).toBe(on.start);
        checkInvariants(on);
      });
    }
  }
});
