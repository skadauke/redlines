// @vitest-environment happy-dom
// A letter typed in a paragraph's continuation line, in front of the indentation that the view
// hides (#2428): it goes where the line's text starts, as the line reads, and another person's
// pending change in the paragraph stays theirs.

import { applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { editSourceFacet } from './typing.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

let seed = 13;
const random = (n: number) => {
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    bytes[i] = seed >>> 24;
  }
  return bytes;
};

function load(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const source = editSourceFacet.of({ now: () => new Date('2026-11-01T10:00:30Z'), random });
  const editor = createEditor(parent, { doc, author: ada, tracking, extensions: [source] });
  parsed(editor);
  open.push(editor);
  return editor;
}

function typeAt(editor: Editor, at: number, text: string): void {
  editor.view.dispatch({ selection: { anchor: at } });
  parsed(editor);
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });
}

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\nmarks:\n  wq3m: {by: bo, at: 2026-10-31T09:30Z}\n-->\n';
const body = (text: string) => text.split('\n\n<!-- redlines')[0]!;

/** The documents, and the line whose indentation the letter is typed in front of. */
const SHAPES: [string, string, string][] = [
  ['in a quote', '> two <!--ins wq3m-->new<!--/wq3m-->\n>    more' + LEDGER, '>    more'],
  ['in a quote, one space', '> two <!--ins wq3m-->new<!--/wq3m-->\n>  more' + LEDGER, '>  more'],
  ['at the top level', 'two <!--ins wq3m-->new<!--/wq3m-->\n   more' + LEDGER, '   more'],
  // A task's text parses as `Task`, not `Paragraph` (#2475's review).
  ['in a task', '- [ ] two <!--ins wq3m-->new<!--/wq3m-->\n      more' + LEDGER, '      more'],
  [
    'Bo’s insertion on the line',
    'two\n   more <!--ins wq3m-->new<!--/wq3m-->' + LEDGER,
    '   more <',
  ],
];

describe('a letter in front of a continuation line’s hidden indentation (#2428)', () => {
  for (const [name, doc, prefix] of SHAPES)
    for (const tracking of [true, false])
      it(`${name}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
        const editor = load(doc, tracking);
        const line = doc.indexOf(`\n${prefix}`) + 1;
        const marks = /^(?:> ?)*/.exec(prefix)![0].length;
        // Every place in front of the text: right after the marks, and inside the indentation.
        const text = line + /^(?:> ?)*[ \t]*/.exec(prefix)![0].length;
        for (let at = line + marks; at < text; at++) {
          const editor2 = at === line + marks ? editor : load(doc, tracking);
          typeAt(editor2, at, 'x');
          const out = editor2.view.state.doc.toString();
          // The letter is where the text starts.
          expect(newestView(out).text.split('\n')[1], out).toMatch(/^(?:> ?)*[ \t]*xmore/);
          const all = parse(out).marks;
          const bo = all.find((mark) => mark.id === 'wq3m');
          expect(bo?.entry.by, out).toBe('bo');
          for (const mark of all.filter((m) => m.entry.by === 'ada'))
            expect(mark.payload ?? '', out).not.toContain('wq3m');
          if (tracking) {
            const ids = all.filter((m) => m.entry.by === 'ada').map((m) => m.id);
            const back = applyChanges(
              out,
              rejectAll(out, (mark) => ids.includes(mark.id)),
            );
            expect(body(back)).toBe(body(doc));
          }
        }
      });
});
