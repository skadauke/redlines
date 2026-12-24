// @vitest-environment happy-dom
// Backspace at the start of an item's text right under another block, or in a quote, Track Changes
// on, where the tracked write would be one replacement that takes another person's mark or comment
// into the author's old text (no longer live, no longer theirs to decide): the key writes the
// replacement so that it ends before their mark (or starts after it), which stays live and theirs
// (#2413); where the format can't write that, it asks to make the edit without tracking instead,
// which keeps their mark as it is (#2405). Without their mark, the key writes as it did.
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Script } from './script.ts';

const ASKED =
  "This change can't be tracked without taking in the pending changes and comments next to it.";
const MARK =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎marks:⏎  k3x9: {by: bo, at: 2026-11-01T10:00Z}⏎-->';
const COMMENT =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎comments:⏎  c7q2:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';

const script = (doc: string, tc = true): Script => ({
  name: doc,
  doc,
  keys: ['Backspace'],
  tc,
  ids: ['m2bd', 'n8fx', 'p4hw', 'q7tz', 'r5vc'],
  expect: {},
});

const crlf = (doc: string) => doc.replaceAll('⏎', '\r⏎');
/** The body in the scripts' notation, the caret in it, its line breaks as LF. */
const caretBody = (caret: string) => caret.split(/\r?⏎\r?⏎<!-- redlines/)[0]!.replaceAll('\r', '');

/** The replacement that leaves Bo's mark outside: from the paragraph above to his mark. */
const outside = (marker: string, item = '- ') =>
  `<sub Intro.⏎${item}Harbor >⏎⏎Intro.<split>⏎⏎‸Harbor </sub>${marker}`;

describe('#2413: Backspace at an item’s start under a paragraph leaves Bo’s mark outside', () => {
  for (const [doc, caret] of [
    ['Intro.⏎- ‸Harbor <!--ins k3x9-->log<!--/k3x9-->' + MARK, outside('<ins>log</ins>')],
    ['Intro.⏎- ‸Harbor <!--del k3x9 log -->' + MARK, outside('<del log >')],
    ['Intro.⏎1. ‸Harbor <!--ins k3x9-->log<!--/k3x9-->' + MARK, outside('<ins>log</ins>', '1. ')],
    [
      'Intro.⏎- ‸Harbor <!--cmt c7q2-->log<!--/c7q2-->' + COMMENT,
      outside('<!--cmt c7q2-->log<!--/c7q2-->'),
    ],
    [
      'Intro <!--ins k3x9-->x<!--/k3x9-->.⏎- ‸Harbor log' + MARK,
      'Intro <ins>x</ins><sub .⏎- Harbor log>.<split>⏎⏎‸Harbor log</sub>',
    ],
  ] as const) {
    for (const eol of ['LF', 'CRLF'] as const) {
      it(`${doc.split('⏎⏎<!--')[0]}, ${eol}: written, Bo’s mark live and outside`, () => {
        const result = runScript(script(eol === 'CRLF' ? crlf(doc) : doc));
        checkInvariants(result);
        expect(result.refusals).toEqual([]);
        expect(result.file).not.toMatch(/<!-\\-/);
        expect(caretBody(result.caret)).toBe(caret);
      });
    }
  }
});

describe('#2405: in a quote, where no such write exists, the key asks', () => {
  for (const doc of [
    '> - ‸In<!--ins k3x9-->tr<!--/k3x9-->o.' + MARK,
    '> > ‸a⏎> >⏎> > b <!--ins k3x9-->new<!--/k3x9-->' + MARK,
  ]) {
    for (const eol of ['LF', 'CRLF'] as const) {
      const at = eol === 'CRLF' ? crlf(doc) : doc;
      it(`${doc.split('⏎⏎<!--')[0]}, ${eol}: asked, the file as it was`, () => {
        const result = runScript(script(at));
        expect(result.refusals).toEqual([ASKED]);
        expect(result.file).toBe(result.start);
        // Untracked, the key makes its edit, and Bo's mark stays live.
        const off = runScript(script(at, false));
        expect(off.file).not.toBe(off.start);
        expect(off.file).toMatch(/<!--ins k3x9/);
      });
    }
  }
});

describe('without Bo’s mark in the way, as before', () => {
  for (const [doc, caret] of [
    ['Intro.⏎- ‸Harbor log', '<sub Intro.⏎- Harbor log>⏎⏎‸Intro.⏎⏎Harbor log</sub>'],
    [
      'Intro.⏎⏎- ‸Harbor <!--ins k3x9-->log<!--/k3x9-->' + MARK,
      'Intro.<sub ⏎⏎- Harbor>⏎⏎‸Harbor</sub> <ins>log</ins>',
    ],
    [
      '- a⏎- ‸Harbor <!--ins k3x9-->log<!--/k3x9-->' + MARK,
      '- a<del ⏎- ><split>\\⏎  ‸Harbor <ins>log</ins>',
    ],
  ] as const) {
    it(`${doc.split('⏎⏎<!--')[0]}: written as before`, () => {
      const result = runScript(script(doc));
      checkInvariants(result);
      expect(result.refusals).toEqual([]);
      expect(caretBody(result.caret)).toBe(caret);
    });
  }
});
