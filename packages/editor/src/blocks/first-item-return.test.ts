// @vitest-environment happy-dom
// Return at the start of a list's first item, Track Changes on, with another person's pending mark
// in the list (#2368). In a quote or a callout under a line of its own text, the new item and the
// blank line it needs go in at the end of that line, one insertion, as in the text of an item: Bo's
// marks stay his, and it reads as Track Changes off. Where a task item's own text holds Bo's mark and
// no such line is above it, the format folds the mark (#2393): the key asks to make the edit without
// tracking, and never to accept Bo's change.
import { applyChanges, newestView, parse, reject, TAKES_IN } from '@redlines/format';
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';
import { expectSound, readAs } from '../../../format/src/oracle.ts';
import { checkInvariants, runScript } from './script.ts';

const body = (file: string) =>
  file.replace(/\r\n/g, '\n').split('\n\n<!-- redlines')[0]!.replace(/\n+$/, '');
const bos = (file: string) =>
  parse(file)
    .marks.filter((mark) => mark.entry.by === 'bo')
    .map((mark) => mark.id)
    .sort()
    .join(',');
/** The file with every mark but Bo's rejected. */
function rejectAda(file: string): string {
  let text = file;
  for (let n = 0; n < 20; n++) {
    const mark = parse(text).marks.find((m) => m.kind !== 'cmt' && m.entry.by !== 'bo');
    if (!mark) break;
    text = applyChanges(text, reject(text, mark.id));
  }
  return text;
}

const run = (shape: string, eol: 'lf' | 'crlf', tc: boolean) =>
  runScript({
    name: shape,
    doc: eol === 'crlf' ? shape.replaceAll('⏎', '\r\n') : shape,
    keys: ['Enter'],
    tc,
    others: 'bo',
    expect: {},
  });

const written = [
  // A callout's title above.
  '> [!NOTE]⏎> * [ ] ‸aa<ins>Z</ins>⏎> * [ ] bb',
  '> [!NOTE]⏎> * [ ] ‸<ins>Z</ins>aa⏎> * [ ] bb',
  '> [!NOTE]⏎> * [x] ‸aa<ins>Z</ins>⏎> * [x] bb',
  '> [!NOTE]⏎> * ‸aa⏎> * bb cc<ins>Z</ins>',
  '> [!NOTE]⏎> * ‸aa⏎> * bb cc<del xx>',
  '> [!NOTE]⏎> * ‸aa<ins>Z</ins>⏎> * bb cc',
  '> [!NOTE]⏎> * [ ] ‸<ins>Z</ins>aa⏎> * [ ] bb cc',
  '> [!NOTE]⏎> * ‸aa⏎>⏎> * bb cc<ins>Z</ins>',
  '> [!TIP] Title⏎> * [ ] ‸aa<ins>Z</ins>⏎> * [ ] bb',
  // A paragraph of the quote above.
  '> tt⏎> * [ ] ‸aa<ins>Z</ins>⏎> * [ ] bb',
  '> tt⏎> * ‸aa<ins>Z</ins>⏎> * bb',
  '> tt⏎> * ‸aa⏎> * bb<ins>Z</ins>',
  '> > tt⏎> > * [ ] ‸aa<ins>Z</ins>⏎> > * [ ] bb',
  // No mark of Bo's in the item: as before.
  '> * [ ] ‸aa⏎> * [ ] bb<ins>Z</ins>',
  '> * ‸aa<ins>Z</ins>⏎> * bb',
];

describe('Return at the start of a first item, written (#2368)', () => {
  for (const shape of written)
    for (const eol of ['lf', 'crlf'] as const)
      it(`${shape} (${eol})`, () => {
        const off = run(shape, eol, false);
        const on = run(shape, eol, true);
        checkInvariants(on);
        expect(on.refusals).toEqual([]);
        expectSound(shape, on.file);
        expect(readAs(body(newestView(on.file).text))).toBe(
          readAs(body(newestView(off.file).text)),
        );
        // Bo's marks stay his, none taken into a replacement of Ada's.
        expect(bos(on.file)).toBe(bos(on.start));
        expect(body(rejectAda(on.file))).toBe(body(on.start));
      });
});

const asked = [
  '> * [ ] ‸aa<ins>Z</ins>⏎> * [ ] bb',
  '> * [ ] ‸<ins>Z</ins>aa⏎> * [ ] bb',
  '> * [x] ‸aa<ins>Z</ins>⏎> * [x] bb',
  '* [ ] ‸aa<ins>Z</ins>⏎* [ ] bb',
];

// With a paragraph above the list, the narrower write that leaves Bo's mark out is sound (#2483,
// `keptOut`): written, not asked.
const keptOutShapes = ['tt⏎⏎> * [ ] ‸aa<ins>Z</ins>⏎> * [ ] bb', 'tt⏎⏎* [ ] ‸aa<del xx>⏎* [ ] bb'];

describe("Return at the start of a first task item that holds Bo's mark, a paragraph above (#2483)", () => {
  for (const shape of keptOutShapes)
    for (const eol of ['lf', 'crlf'] as const)
      it(`${shape} (${eol}): written, Bo's mark his own, sound`, () => {
        const on = run(shape, eol, true);
        const off = run(shape, eol, false);
        expect(on.refusals).toEqual([]);
        checkInvariants(on);
        expectSound(shape, on.file);
        expect(bos(on.file)).toBe(bos(on.start));
        expect(readAs(body(newestView(on.file).text))).toBe(
          readAs(body(newestView(off.file).text)),
        );
      });
});

/** Return pressed at the start of the first item's text in a real editor whose host asks, answered
 * with `answer`: the file after, and the questions asked. */
async function answered(file: string, answer: UntrackedAnswer) {
  const asked: { reason: string; title: string }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: file,
    author: { handle: 'ada', name: 'Ada' },
    tracking: true,
    view: 'redlines',
    askUntracked: {
      ask: (reason, words) => {
        asked.push({ reason, title: words.title });
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  open.push(editor);
  const { view } = editor;
  // (In the editor's own text, whose line breaks are one character each.)
  const box = /\[[ x]\] /.exec(view.state.doc.toString())!;
  view.dispatch({ selection: { anchor: box.index + box[0].length } });
  forceParsing(view, view.state.doc.length, 5000);
  runScopeHandlers(
    view,
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    'editor',
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  return { file: editor.getDoc(), asked };
}

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

describe("Return at the start of a first task item that holds Bo's mark, nothing above: asked (#2368)", () => {
  for (const shape of asked)
    for (const eol of ['lf', 'crlf'] as const) {
      it(`${shape} (${eol}): asks to make it without tracking, never to accept Bo's change`, async () => {
        const on = run(shape, eol, true);
        // Nothing is written until the person answers; Bo's mark is never taken in.
        expect(on.refusals).toEqual([TAKES_IN]);
        expect(on.file).toBe(on.start);
        const off = run(shape, eol, false);
        const made = await answered(on.start, 'make');
        expect(made.asked.map((question) => question.reason)).not.toContain('accept-pending');
        expect(made.asked).toHaveLength(1);
        // Make: Track Changes off's file, Bo's mark live.
        expect(body(made.file)).toBe(body(off.file));
        expect(bos(made.file)).toBe(bos(on.start));
      });
      it(`${shape} (${eol}): Cancel leaves the file as it was`, async () => {
        const on = run(shape, eol, true);
        const cancelled = await answered(on.start, 'cancel');
        expect(cancelled.asked).toHaveLength(1);
        expect(cancelled.file).toBe(on.start);
      });
    }
});

describe("Return at the start of a first plain item whose text starts with Bo's insertion (#2368)", () => {
  for (const eol of ['lf', 'crlf'] as const)
    it(`under a callout's title, never written into Bo's insertion (${eol})`, () => {
      const shape = '> [!NOTE]⏎> * ‸<ins>Z</ins>aa⏎> * bb cc';
      const on = run(shape, eol, true);
      // Asked about, or written, Bo's insertion holds only his text: no line break of Ada's in it.
      expect(on.file).not.toMatch(/<!--ins [a-z0-9]{4}-->\r?\n/);
      expect(bos(on.file)).toBe(bos(on.start));
    });
});

// The same write in a CRLF file: before, the first task under a callout's title took a replacement
// of the item that read otherwise in some order, and the caret landed a character late (#2362).
const crlfShapes = [
  '> [!NOTE]⏎> * [ ] ‸aa⏎> * [ ] bb cc⏎> * [ ] dd<ins>Z</ins>',
  '> [!NOTE]⏎> * [ ] ‸aa⏎> * [ ] bb cc⏎> * [ ] dd<del xx>',
  '> [!NOTE]⏎> * [ ] ‸aa<ins>Z</ins>⏎> * [ ] bb cc⏎> * [ ] dd',
  '> [!NOTE]⏎> * [ ] ‸aa⏎>⏎> * [ ] bb cc⏎>⏎> * [ ] dd<ins>Z</ins>',
  '> [!NOTE]⏎> * [x] ‸aa⏎> * [x] bb cc⏎> * [x] dd<ins>Z</ins>',
];

describe("Return at the start of a callout's first task, CRLF (#2362)", () => {
  for (const shape of crlfShapes)
    it(shape, () => {
      const on = run(shape, 'crlf', true);
      const off = run(shape, 'crlf', false);
      checkInvariants(on);
      expectSound(shape, on.file);
      expect(readAs(body(newestView(on.file).text))).toBe(readAs(body(newestView(off.file).text)));
      expect(bos(on.file)).toBe(bos(on.start));
      // The caret stays at the start of the item's text, as in the LF file.
      expect(on.caret).toBe(run(shape, 'lf', true).caret);
    });
});
