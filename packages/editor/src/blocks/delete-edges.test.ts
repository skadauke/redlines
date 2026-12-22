// @vitest-environment happy-dom
// Two edges of joining the lines of a paragraph's text (the review of #2164):
// - Delete at the end of a line above a lazy line whose text starts as a marker would (`2. more`):
//   with Track Changes on the format read the `2. ` as the next line's marker and deleted it with
//   the break, where Track Changes off keeps it (`one two2. more`).
// - Backspace at the start of a line's text after its prefix (`> one two⏎> ‸more`) took the prefix
//   off and left a lazy line that reads the same, a press with nothing to see. It joins the lines,
//   the mirror of Delete at the end of the line above (design: block editing, "Backspace and
//   Delete join").
// Track Changes off writes the file each row names; Track Changes on reads alike in every order of
// decisions, LF and CRLF, with no heading made; another person's marks stay theirs, and every
// answer to every question the key asks is pressed.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { newestView, parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { createEditor, type UntrackedAnswer, type UntrackedReason } from '../index.ts';
import { headingsMadeByDecisions } from './decision-headings.ts';
import { runScript, scriptRows } from './script.ts';

type Key = 'Delete' | 'Backspace';

const ROWS: [string, string, Key][] = [
  // A lazy line that starts as a marker would: its text stays.
  ['> one two‸⏎2. more', '> one two‸2. more', 'Delete'],
  ['- one two‸⏎2. more', '- one two‸2. more', 'Delete'],
  ['one two‸⏎2. more', 'one two‸2. more', 'Delete'],
  ['one two‸⏎2) more⏎---', 'one two‸2) more⏎---', 'Delete'],
  ['> one two‸⏎2. more⏎> again', '> one two‸2. more⏎> again', 'Delete'],
  ['> one two⏎‸2. more', '> one two‸2. more', 'Backspace'],
  ['one two⏎‸2. more', 'one two‸2. more', 'Backspace'],
  // Backspace at the start of a line's text after its prefix joins the lines.
  ['> one two⏎> ‸more', '> one two‸more', 'Backspace'],
  ['> - one two⏎>   ‸more', '> - one two‸more', 'Backspace'],
  ['> - [ ] one two⏎>   ‸more', '> - [ ] one two‸more', 'Backspace'],
  ['> 1. one two⏎>    ‸more', '> 1. one two‸more', 'Backspace'],
  ['> > one two⏎> > ‸more', '> > one two‸more', 'Backspace'],
  ['- one two⏎  ‸more', '- one two‸more', 'Backspace'],
  ['- [ ] one two⏎      ‸more', '- [ ] one two‸more', 'Backspace'],
  ['> one two⏎>   ‸more', '> one two‸more', 'Backspace'],
  ['> - one two⏎>   ‸more⏎>   again', '> - one two‸more⏎>   again', 'Backspace'],
  ['> one two⏎> ‸more⏎> ---', '> one two‸more⏎> ---', 'Backspace'],
  ['Above.⏎⏎> - one two⏎>   ‸more⏎⏎After.', 'Above.⏎⏎> - one two‸more⏎⏎After.', 'Backspace'],
];

const crlf = (doc: string) => doc.replaceAll('⏎', '\r⏎');
const text = (doc: string) => doc.replace('‸', '').replaceAll('⏎', '\n');

describe('Joining the lines of a paragraph’s text: lazy markers, and Backspace (#2164’s review)', () => {
  for (const eol of ['LF', 'CRLF'] as const) {
    const at = (doc: string) => (eol === 'CRLF' ? crlf(doc) : doc);
    scriptRows(
      ROWS.flatMap(([doc, off, key]) => [
        {
          name: `${doc}, ${key}, ${eol}, Track Changes off`,
          doc: at(doc),
          keys: [key],
          tc: false,
          expect: {
            file: (eol === 'CRLF' ? off.replaceAll('⏎', '␍⏎') : off).replace('‸', ''),
            caret: off,
          },
        },
        {
          name: `${doc}, ${key}, ${eol}, Track Changes on`,
          doc: at(doc),
          keys: [key],
          tc: true,
          expect: {},
        },
      ]),
      60_000,
    );
    for (const [doc, off, key] of ROWS) {
      it(`${doc}, ${key}, ${eol}, Track Changes on: reads as Track Changes off writes`, () => {
        const on = runScript({ name: doc, doc: at(doc), keys: [key], tc: true, expect: {} });
        expect(on.refusals).toEqual([]);
        expect(newestView(on.file).text.replace(/\r?\n$/, '')).toBe(text(at(off)));
        expect(headingsMadeByDecisions(on.start, text(at(off)), on.file)).toEqual([]);
      });
    }
  }
});

// Bo's pending change beside the break, pressed in an editor that asks: Cancel leaves the bytes;
// Make Edit either keeps Bo's marks his, or accepts them where the question says so; either way
// the text reads joined and decisions make no heading.
describe('Joining the lines beside Bo’s mark: every answer pressed (#2164’s review)', () => {
  const ledger = `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  zbb9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n`;
  const rows: [string, Key][] = [
    ['> one two<!--ins zbb9--> x<!--/zbb9-->‸⏎2. more', 'Delete'],
    ['> one two‸⏎2. mo<!--ins zbb9-->x<!--/zbb9-->re', 'Delete'],
    ['> one two‸⏎<!--ins zbb9-->2. <!--/zbb9-->more', 'Delete'],
    ['> one two<!--ins zbb9--> x<!--/zbb9-->⏎> ‸more', 'Backspace'],
    ['> one two⏎> ‸mo<!--ins zbb9-->x<!--/zbb9-->re', 'Backspace'],
    ['> - one t<!--del zbb9 w-->o⏎>   ‸more', 'Backspace'],
    ['> - one two⏎>   ‸<!--ins zbb9-->x<!--/zbb9-->more', 'Backspace'],
    ['> one two⏎> ‸m<!--sub zbb9 o-->O<!--/zbb9-->re', 'Backspace'],
  ];
  const press = async (doc: string, key: Key, answer: UntrackedAnswer, tracking: boolean) => {
    const asked: UntrackedReason[] = [];
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: doc.replace('‸', '') + ledger,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking,
      askUntracked: {
        ask: (reason: UntrackedReason) => {
          asked.push(reason);
          return Promise.resolve(answer);
        },
        skip: () => false,
      },
    });
    // The editor's lines may end in `\r\n` as one separator: the caret counts it as one.
    const before = doc.slice(0, doc.indexOf('‸'));
    const crs = editor.view.state.doc.toString().includes('\r') ? 0 : before.split('\r').length - 1;
    editor.view.dispatch({ selection: { anchor: before.length - crs } });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    runScopeHandlers(
      editor.view,
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      'editor',
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    const file = editor.getDoc();
    editor.destroy();
    parent.remove();
    return { asked, file, start: doc.replace('‸', '') + ledger };
  };
  const bo = (file: string) =>
    parse(file)
      .marks.filter((m) => m.entry.by === 'bo')
      .map((m) => `${m.id}:${m.kind}`)
      .sort();
  for (const [lf, key] of rows) {
    for (const eol of ['\n', '\r\n']) {
      const doc = lf.replaceAll('⏎', eol);
      for (const tracking of [false, true]) {
        for (const answer of ['make', 'cancel'] as const) {
          it(`${JSON.stringify(doc)}, ${key}, Track Changes ${tracking ? 'on' : 'off'}, ${answer}`, async () => {
            const { asked, file, start } = await press(doc, key, answer, tracking);
            if (asked.length && answer === 'cancel') {
              expect(file).toBe(start);
              return;
            }
            if (file === start) return;
            // The lines are joined: no line break between the two lines' words is left.
            expect(newestView(file).text).not.toMatch(/two\r?\n/);
            if (!asked.includes('accept-pending')) expect(bo(file)).toEqual(bo(start));
            else expect(bo(file)).toEqual([]);
            if (tracking) {
              const off = (await press(doc, key, 'make', false)).file;
              const accepted = asked.includes('accept-pending')
                ? (await press(doc, key, 'make', true)).start
                : start;
              expect(headingsMadeByDecisions(accepted, newestView(off).text, file)).toEqual([]);
            }
          });
        }
      }
    }
  }
});
