// @vitest-environment happy-dom
// Backspace at the start of an item's text right under another block, or in a quote, Track Changes
// on, where the tracked write would be one replacement that takes another person's mark or comment
// into the author's old text (no longer live, no longer theirs to decide): the key writes the
// replacement so that it ends before their mark (or starts after it), which stays live and theirs
// (#2413); where the format can't write that, it asks to make the edit without tracking instead,
// which keeps their mark as it is (#2405). Without their mark, the key writes as it did.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { newestView } from '@redlines/format';
import { createEditor, type UntrackedAnswer } from '../index.ts';
import { checkInvariants, runScript, type Script } from './script.ts';

const FIRST_LINE =
  "Taking out a bullet or quote mark on the first line of the file can't be tracked.";
const UNDERLINE =
  "This edit can't be tracked: the line of dashes or equals signs under the text would read differently.";
const IN_FRONT = "Changes in front of a line's bullet, quote mark or heading # can't be tracked.";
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
    // (Two quotes deep, Bo's change further down, the line's own replacement is written: #2496,
    // `backspace-heading-theirs.test.ts`.)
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

/** Bo's change or comment, as each kind is written: the word `new` inserted, `old` deleted, a
 * comment on `new`, a split. */
const THEIRS: [string, string, string][] = [
  ['insertion', '<!--ins k3x9-->new<!--/k3x9-->', MARK],
  ['deletion', '<!--del k3x9 old -->', MARK],
  ['comment', '<!--cmt c7q2-->new<!--/c7q2-->', COMMENT],
  ['split', 'ne<!--split k3x9-->\n\nw', MARK],
];

/** Ids enough for the dry runs that try a write before the key asks. */
const MANY = [
  'm2bd',
  'n8fx',
  ...Array.from({ length: 38 }, (_, i) => `z${String(i).padStart(3, '0')}`),
];

describe('#2451: Bo’s change past the outermost container, where the write reaches it', () => {
  for (const [kind, theirs, ledger] of THEIRS) {
    for (const eol of ['LF', 'CRLF'] as const) {
      const at = (doc: string) => {
        const full = doc.replace('THEIRS', theirs.replaceAll('\n', '⏎')) + ledger;
        return eol === 'CRLF' ? crlf(full) : full;
      };
      it(`${kind}, ${eol}: in the next item, the list item's write ends before it`, () => {
        for (const doc of [
          'Intro.⏎- ‸Harbor log⏎- Two THEIRS',
          'Intro.⏎1. ‸Harbor log⏎2. Two THEIRS',
        ]) {
          const result = runScript({ ...script(at(doc)), ids: MANY });
          checkInvariants(result);
          expect(result.refusals, doc).toEqual([]);
          expect(result.file, doc).not.toMatch(/<!-\\-/);
          // Bo's mark or comment is live, and his.
          expect(result.file, doc).toMatch(
            kind === 'comment' ? /<!--cmt c7q2-->/ : /<!--(?:ins|del|split) k3x9/,
          );
        }
      });
      it(`${kind}, ${eol}: past the quote, asked`, () => {
        for (const doc of [
          '> > ‸a⏎> -⏎⏎Next THEIRS.',
          'Para.⏎⏎> > ‸a⏎> -⏎⏎Next THEIRS.',
          // (In front of a heading's # in a quote, Bo's change further down in it, the heading's
          // line is written alone: #2496, `backspace-heading-theirs.test.ts`.)
        ]) {
          const result = runScript({ ...script(at(doc)), ids: MANY });
          // Asked, or (Bo's split) said no as the Epic already did: on the file's first line and
          // under a paragraph. The file as it was, Bo's mark live.
          expect([[ASKED], [FIRST_LINE], [UNDERLINE], [IN_FRONT]], doc).toContainEqual(
            result.refusals,
          );
          expect(result.file, doc).toBe(result.start);
        }
      });
    }
  }
});

/** The file after Backspace at `‸` in an editor whose host answers the question with `answer`, the
 * questions it asked, and its notices. */
async function pressAsked(doc: string, answer: UntrackedAnswer, tracking = true) {
  const asked: string[] = [];
  const notices: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: doc.replace('‸', ''),
    author: { handle: 'ada', name: 'Ada' },
    tracking,
    view: 'redlines',
    onNotice: (message) => notices.push(message),
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  editor.view.dispatch({ selection: { anchor: doc.indexOf('‸') } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  runScopeHandlers(
    editor.view,
    new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    'editor',
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 10));
  const file = editor.getDoc();
  editor.destroy();
  parent.remove();
  return { file, asked, notices };
}

describe('#2496: in front of a heading’s # on the file’s first line, Bo’s mark below: written', () => {
  const LEDGER =
    '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  q7tz: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';
  for (const doc of [
    '> ‸# Harbor lamp fog\n>\n> Ledger <!--ins q7tz-->two<!--/q7tz-->.',
    '> > ‸# Harbor lamp fog\n> >\n> > Ledger <!--ins q7tz-->two<!--/q7tz-->.',
    '> ‸# Harbor lamp fog\n>\n> Ledger <!--del q7tz old -->.',
    '- > ‸# Harbor lamp fog\n  > \n  > Ledger <!--ins q7tz-->two<!--/q7tz-->.',
  ]) {
    for (const eol of ['\n', '\r\n']) {
      it(`${JSON.stringify(doc)}, ${JSON.stringify(eol)}: the heading’s line written, nothing asked`, async () => {
        const at = (doc + LEDGER).replace(/\n/g, eol);
        const made = await pressAsked(at, 'cancel');
        // Nothing asked: the key is tracked, as the heading's line's own replacement, Bo's mark
        // after it as it was.
        expect(made.asked).toEqual([]);
        // Only the quiet word that the edit was tracked as a replacement.
        expect(made.notices).toEqual([expect.stringMatching(/^Tracked as a replacement of /)]);
        expect(made.file).toMatch(
          /^<!--sub [a-z0-9]{4} [->][^\r\n]*# Harbor lamp fog-->\r?\n\r?\n/,
        );
        const off = await pressAsked(at, 'cancel', false);
        expect(newestView(made.file).text).toBe(newestView(off.file).text);
        expect(made.file).toMatch(/<!--(?:ins|del) q7tz/);
        // Bo's line, as it was.
        const ledger = (file: string) =>
          file.slice(file.indexOf('Ledger')).replace(/\r?\n\r?\n<!-- redlines[^]*$/, '');
        expect(ledger(made.file)).toBe(ledger(at));
      });
    }
  }
});
