// @vitest-environment happy-dom
// A letter typed after a `- ` line right under a paragraph that holds another person's pending
// insertion (#2427): the line is the underline of a setext heading, and the letter makes it a list
// item. The change is written on the underline's line alone, at the end of the text and in a quote
// as anywhere else, and the other person's insertion stays live and theirs.

import { acceptAll, applyChanges, newestView, parse, rejectAll } from '@redlines/format';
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

let seed = 29;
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

/** The bodies, with the caret at `‸`, and the newest view's lines after the letter. */
const SHAPES: [string, string, string][] = [
  ['at the end of the text', 'two <!--ins wq3m-->new<!--/wq3m-->\n- ‸', 'two new\n- x'],
  ['a block after it', 'two <!--ins wq3m-->new<!--/wq3m-->\n- ‸\n\nend', 'two new\n- x\n\nend'],
  ['in a quote, at the end', '> two <!--ins wq3m-->new<!--/wq3m-->\n> - ‸', '> two new\n> - x'],
  [
    'in a quote, a block after it',
    '> two <!--ins wq3m-->new<!--/wq3m-->\n> - ‸\n\nend',
    '> two new\n> - x\n\nend',
  ],
  [
    'in a quote that goes on',
    '> two <!--ins wq3m-->new<!--/wq3m-->\n> - ‸\n>\n> end',
    '> two new\n> - x\n>\n> end',
  ],
];

/** Ada's ids, which the run picks, as `ID`. */
const withIds = (text: string) =>
  [...text.matchAll(/<!--(?:sub|split) (\w{4})/g)].reduce(
    (t, m) => t.replaceAll(m[1]!, 'ID'),
    text,
  );

/** The body Track Changes writes: the underline's line alone is Ada's replacement. */
function tracked(shape: string, nl = '\n'): string {
  const line = /\n((?:> )?- )‸/.exec(shape)![1]!;
  return shape
    .replace(`\n${line}‸`, `<!--sub ID \\n${line}--><!--split ID-->\n${line}x<!--/ID-->`)
    .replaceAll('\n', nl);
}

describe('a letter on a setext underline under another person’s insertion (#2427)', () => {
  for (const [name, shape, reads] of SHAPES)
    for (const tracking of [true, false])
      it(`${name}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
        const doc = shape.replace('‸', '') + LEDGER;
        const editor = load(doc, tracking);
        typeAt(editor, shape.indexOf('‸'), 'x');
        const out = editor.view.state.doc.toString();
        expect(withIds(body(out))).toBe(tracking ? tracked(shape) : shape.replace('‸', 'x'));
        expect(newestView(out).text.replace(/\n+$/, ''), out).toBe(reads);
        // Bo's insertion is live and his, and no change of Ada's holds it.
        const all = parse(out).marks;
        expect(all.find((mark) => mark.id === 'wq3m')?.entry.by, out).toBe('bo');
        expect(body(out), out).toContain('two <!--ins wq3m-->new<!--/wq3m-->');
        const own = all.filter((mark) => mark.entry.by === 'ada');
        for (const mark of own) expect(mark.payload ?? '', out).not.toContain('wq3m');
        if (!tracking) return;
        // Only the underline's line is Ada's change: rejecting it gives the text back, and
        // accepting it leaves Bo's insertion pending.
        const ids = own.map((mark) => mark.id);
        expect(ids.length, out).toBeGreaterThan(0);
        const mine = (mark: { id: string }) => ids.includes(mark.id);
        expect(body(applyChanges(out, rejectAll(out, mine)))).toBe(body(doc));
        const accepted = applyChanges(out, acceptAll(out, mine));
        expect(body(accepted), accepted).toContain('<!--ins wq3m-->new<!--/wq3m-->');
      });
});

describe('the same in a file with CRLF line ends (#2427)', () => {
  for (const [name, shape] of [SHAPES[0]!, SHAPES[3]!])
    it(name, () => {
      const doc = (shape.replace('‸', '') + LEDGER).replaceAll('\n', '\r\n');
      const editor = load(doc, true);
      typeAt(editor, shape.indexOf('‸'), 'x');
      const out = editor.getDoc();
      expect(withIds(out.split('\r\n\r\n<!-- redlines')[0]!)).toBe(tracked(shape, '\r\n'));
    });
});
