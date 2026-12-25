// @vitest-environment happy-dom
// Undo and Redo of ⌘↩ and Return give back each step's file byte for byte (#2572). Redo of the
// second ⌘↩ at the end of a file without a final line break put the caret past the ledger the
// step wrote, not in the empty paragraph it opened: that paragraph, which the file doesn't hold
// while it is open, was written into the file, two line breaks more.
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { redoSayingWhy, undoSayingWhy } from './guard.ts';
import { parsed } from '../test-editors.ts';
import { parse } from '@redlines/format';
import { file, problemsOf } from '../../../format/src/test-helpers.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editor(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const made = parsed(
    createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada Lovelace' }, tracking }),
  );
  open.push(made);
  return made;
}

function press(ed: Editor, mod: boolean): void {
  const mac = /Mac/.test(navigator.platform);
  runScopeHandlers(
    ed.view,
    new KeyboardEvent('keydown', { key: 'Enter', metaKey: mod && mac, ctrlKey: mod && !mac }),
    'editor',
  );
  parsed(ed);
}

// The caret at the end of the text the name says.
const DOCS: [string, string, string][] = [
  ['the end of a file without a final line break', 'Before.\n\nOne two', 'One two'],
  ['the end of a file with one', 'Before.\n\nOne two\n', 'One two'],
  ['a paragraph with one after it', 'One two\n\nAfter.\n', 'One two'],
  ['a list item, the last', '- Zero\n- One two', 'One two'],
  ['a list item with one after it', '- Zero\n- One two\n- Next\n', 'One two'],
  ['a quote', '> Zero\n>\n> One two', 'One two'],
];

describe('Undo and Redo of ⌘↩ and Return give back each step’s file (#2572)', () => {
  for (const [name, doc, at] of DOCS)
    for (const eol of ['\n', '\r\n'])
      for (const tracking of [true, false])
        for (const [keys, mods] of [
          ['⌘↩ ⌘↩', [true, true]],
          ['↩ ↩', [false, false]],
          ['↩ ⌘↩', [false, true]],
        ] as const)
          it(`${keys} at ${name}, ${eol === '\n' ? 'LF' : 'CRLF'}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
            const text = doc.replaceAll('\n', eol);
            const ed = editor(text, tracking);
            const view = ed.view.state.doc.toString();
            ed.view.dispatch({ selection: { anchor: view.indexOf(at) + at.length } });
            const files = [ed.getDoc()];
            for (const mod of mods) {
              press(ed, mod);
              files.push(ed.getDoc());
            }
            for (let i = files.length - 2; i >= 0; i--) {
              expect(() => undoSayingWhy(ed.view)).not.toThrow();
              parsed(ed);
              expect(ed.getDoc()).toBe(files[i]);
            }
            for (let i = 1; i < files.length; i++) {
              expect(() => redoSayingWhy(ed.view)).not.toThrow();
              parsed(ed);
              expect(ed.getDoc()).toBe(files[i]);
            }
          });
});

// Bo's marks far from the keys, in a block before and one after: Undo and Redo give back each
// step's file, and his marks keep their bytes and their entries (the rule of #2598).
describe('Undo and Redo of ⌘↩ beside Bo’s marks in other blocks (#2572)', () => {
  const BO = 'Before <!--ins b2b2-->bo<!--/b2b2-->.';
  const AFTER = 'After <!--del b3b3 bo-->.';
  for (const [name, middle, at] of [
    ['a paragraph', 'One two', 'One two'],
    ['a list item', '- Zero\n- One two', 'One two'],
  ] as const)
    for (const eol of ['\n', '\r\n'])
      for (const tracking of [true, false])
        it(`⌘↩ ⌘↩ at ${name}, ${eol === '\n' ? 'LF' : 'CRLF'}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
          const text = file(`${BO}\n\n${middle}\n\n${AFTER}\n`.replaceAll('\n', eol), {
            b2b2: 'bo',
            b3b3: 'bo',
          });
          const ed = editor(text, tracking);
          const view = ed.view.state.doc.toString();
          ed.view.dispatch({ selection: { anchor: view.indexOf(at) + at.length } });
          const files = [ed.getDoc()];
          for (let n = 0; n < 2; n++) {
            press(ed, true);
            files.push(ed.getDoc());
          }
          const check = (now: string, was: string) => {
            expect(now).toBe(was);
            const p = parse(now);
            expect(problemsOf(p)).toEqual(problemsOf(parse(text)));
            for (const id of ['b2b2', 'b3b3'])
              expect(p.ledger.marks[id]).toEqual(parse(text).ledger.marks[id]);
          };
          for (let i = files.length - 2; i >= 0; i--) {
            undoSayingWhy(ed.view);
            parsed(ed);
            check(ed.getDoc(), files[i]!);
          }
          for (let i = 1; i < files.length; i++) {
            redoSayingWhy(ed.view);
            parsed(ed);
            check(ed.getDoc(), files[i]!);
          }
          for (const f of files) expect(problemsOf(parse(f))).toEqual(problemsOf(parse(text)));
        });
});

// ⌘↩, a letter, ⌫ ⌫ (the letter, then the open paragraph), Undo four times, Redo four times, and
// Undo once more: each press gives back a file one of the steps had, byte for byte, and the last
// Undo the file the first one gave. Undo of a ⌫ that only took text away puts the caret back in the
// paragraph it closed, so that the paragraph is open again and not written into the file (the
// review of #2614).
const BACKSPACE_DOCS: [string, string][] = [
  ['a paragraph, no final line break', 'Before.\n\nOne two'],
  ['a paragraph, a final line break', 'Before.\n\nOne two\n'],
  ['a list item, no final line break', 'Before.\n\n- One two'],
  ['a list item, a final line break', 'Before.\n\n- One two\n'],
  ['a quote, no final line break', 'Before.\n\n> One two'],
  ['a quote, a final line break', 'Before.\n\n> One two\n'],
  ['a heading, a final line break', 'Before.\n\n## One two\n'],
  [
    'a paragraph, Bo’s insertion a block before',
    'Bo <!--ins b2b2-->said<!--/b2b2-->.\n\nOne two\n',
  ],
  [
    'a list item, Bo’s insertion a block before',
    'Bo <!--ins b2b2-->said<!--/b2b2-->.\n\n- One two\n',
  ],
  ['a quote, Bo’s insertion a block before', 'Bo <!--ins b2b2-->said<!--/b2b2-->.\n\n> One two\n'],
  ['a paragraph, Bo’s deletion a block after', 'One two\n\nAfter <!--del b3b3 bo-->.\n'],
];
const BO_LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  b2b2: {by: bo, at: 2026-11-01T10:00Z}\n  b3b3: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';

// The same on the Epic before #2614, and not yet right: the last Undo gives `> One two⏎>` at a
// quote's end, and writes the open paragraph before another block (#2617).
const KNOWN_2617 = new Set([
  'a quote, a final line break',
  'a quote, Bo’s insertion a block before',
  'a paragraph, Bo’s deletion a block after',
]);

describe('⌘↩, a letter, ⌫ ⌫, then Undo and Redo, Track Changes on (the review of #2614)', () => {
  for (const [name, body] of BACKSPACE_DOCS)
    for (const eol of ['\n', '\r\n'])
      (KNOWN_2617.has(name) ? it.fails : it)(`${name}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const withBo = body.includes('<!--');
        const lf = withBo
          ? `${body}${body.endsWith('\n') ? '' : '\n'}${BO_LEDGER}`.replace(
              body.includes('b2b2') ? / {2}b3b3:.*\n/ : / {2}b2b2:.*\n/,
              '',
            )
          : body;
        const text = lf.replaceAll('\n', eol);
        const ed = editor(text, true);
        const problems = problemsOf(parse(text));
        const inDoc = ed.view.state.doc.toString();
        ed.view.dispatch({ selection: { anchor: inDoc.indexOf('One two') + 'One two'.length } });
        const files = [ed.getDoc()];
        press(ed, true);
        files.push(ed.getDoc());
        const head = ed.view.state.selection.main.head;
        ed.view.dispatch({
          changes: { from: head, insert: 'x' },
          selection: { anchor: head + 1 },
          userEvent: 'input.type',
        });
        parsed(ed);
        files.push(ed.getDoc());
        for (let i = 0; i < 2; i++) {
          runScopeHandlers(ed.view, new KeyboardEvent('keydown', { key: 'Backspace' }), 'editor');
          parsed(ed);
          files.push(ed.getDoc());
        }
        const seen: string[] = [];
        for (let i = 0; i < 4; i++) {
          undoSayingWhy(ed.view);
          parsed(ed);
          seen.push(ed.getDoc());
        }
        for (let i = 0; i < 4; i++) {
          redoSayingWhy(ed.view);
          parsed(ed);
          seen.push(ed.getDoc());
        }
        undoSayingWhy(ed.view);
        parsed(ed);
        seen.push(ed.getDoc());
        // Every press gives a file one of the steps had; the Redos end at the file after the
        // second ⌫, and the Undo after them gives what the first Undo gave.
        for (const [i, f] of seen.entries()) expect(files, `press ${i + 1}`).toContain(f);
        expect(seen[7]).toBe(files[4]);
        expect(seen[8]).toBe(seen[0]);
        for (const f of seen) expect(problemsOf(parse(f))).toEqual(problems);
        if (withBo)
          expect(
            parse(seen[8]!).marks.filter((m) => m.id === 'b2b2' || m.id === 'b3b3'),
          ).toHaveLength(1);
      });
});
