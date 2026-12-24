// @vitest-environment happy-dom
// A picture pasted or dropped beside another person's pending change, with Track Changes on
// (#2412, #2418): it goes where every order of deciding the two people's changes gives a sound
// file, theirs whole. Where it is, else after the blocks that hold their change, else in front of
// them; where only an untracked write leaves their change whole, the person is asked first.
import { forceParsing } from '@codemirror/language';
import {
  acceptAll,
  applyChanges,
  newestView,
  parse,
  rejectAll,
  type MarkRange,
} from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UntrackedAsker } from './tracked/ask.ts';
import { createEditor, type Editor, type EditorOptions } from './index.ts';
import { PROJECT_IMAGE_TYPE } from './image-drop.ts';
import { imageSpot } from './images.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function make(doc: string, options: Partial<EditorOptions> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking: true,
    projectImageLink: (path) => `img/${path.split('/').at(-1)}`,
    ...options,
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 1000);
  return editor;
}

/** A document with Bo's pending change, written by the editor as Bo typed it. */
function byBo(doc: string, from: number, insert: string): string {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'bo', name: 'Bo' },
    tracking: true,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 1000);
  editor.view.dispatch({ changes: { from, insert }, userEvent: 'input.type' });
  const out = editor.getDoc();
  editor.destroy();
  return out;
}

const PICTURE = /!\[\]\((?:img\/shot|p)\.png\)/;
const isBo = (mark: MarkRange) => mark.entry.by === 'bo';
const isAda = (mark: MarkRange) => mark.entry.by !== 'bo';

/** Bo's pending changes with their text. */
function bos(file: string): string {
  return parse(file)
    .marks.filter(isBo)
    .map((m) => `${m.id} ${m.kind} ${m.payload ?? ''} ${m.segments.length}`)
    .join(',');
}

/** The blocks of a newest view, without the picture and the blank lines. */
const blocks = (view: string) =>
  view
    .replace(PICTURE, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line)
    .join('\n');

/**
 * Every order of deciding Ada's change and Bo's, each accepted or rejected: never throws; Ada's
 * rejected gives what Bo's decision alone gives; Ada's accepted gives the same blocks with the
 * picture, which is never in front of an item's marker. Bo's change is as it was in the file.
 */
function holdsInEveryOrder(doc: string, file: string, adaTracked = true): void {
  expect(bos(file), 'Bo’s changes as they were').toBe(bos(doc));
  for (const theirs of [acceptAll, rejectAll]) {
    const want = newestView(applyChanges(doc, theirs(doc, isBo))).text;
    for (const own of [acceptAll, rejectAll]) {
      const adaFirst = applyChanges(file, own(file, isAda));
      const boFirst = applyChanges(file, theirs(file, isBo));
      for (const decided of [
        applyChanges(adaFirst, theirs(adaFirst, isBo)),
        applyChanges(boFirst, own(boFirst, isAda)),
      ]) {
        const got = newestView(decided).text;
        if (own === rejectAll && adaTracked) expect(got).toBe(want);
        else {
          expect(blocks(got)).toBe(blocks(want));
          expect(got).toMatch(PICTURE);
          expect(got).not.toMatch(/\)(?:[-*+]|\d+[.)]) /);
        }
      }
    }
  }
}

/** The places a caret can be in the body: never inside a marker's text. */
function carets(doc: string): number[] {
  const body = doc.split('\n<!-- redlines')[0]!;
  const out: number[] = [];
  for (let pos = 0; pos <= body.length; pos++) {
    if (/<!--(?:(?!-->)[\s\S])*$/.test(body.slice(0, pos))) continue;
    out.push(pos);
  }
  return out;
}

/** A picture pasted at `pos`, as the host writes it once it is saved. */
function paste(editor: Editor, pos: number): void {
  editor.view.dispatch({ selection: { anchor: pos } });
  imageSpot(editor.view, undefined, () => {})?.insert(['p.png']);
}

describe('a picture pasted into a list that holds Bo’s change (#2412)', () => {
  const docs: [string, () => string][] = [
    [
      'a new item in the middle (a replacement of the list)',
      () => byBo('- a\n- b\n- c\n', 4, '- x\n'),
    ],
    ['a new first item', () => byBo('- a\n- b\n', 0, '- x\n')],
    ['a new item in a numbered list', () => byBo('1. a\n2. b\n3. c\n', 5, '2. x\n')],
    ['a new item in a loose list', () => byBo('- a\n\n- b\n\n- c\n', 5, '- x\n\n')],
    ['a new last item, typed after the list', () => byBo('- a\n- b\n- c\n', 12, '- x\n')],
    ['a new last item, typed on its line', () => byBo('- a\n- b\n', 7, '\n- x')],
  ];
  for (const [name, doc] of docs) {
    it(`${name}: every caret`, () => {
      const start = doc();
      let written = 0;
      for (const pos of carets(start)) {
        const editor = make(start);
        paste(editor, pos);
        const file = editor.getDoc();
        if (file === start) continue;
        written++;
        holdsInEveryOrder(start, file);
      }
      expect(written, 'written at some caret').toBeGreaterThan(0);
    });
  }

  it('the issue’s rows: the picture goes after the list, which keeps every item', () => {
    const start = byBo('- a\n- b\n- c\n', 4, '- x\n');
    const editor = make(start);
    paste(editor, start.indexOf('- b') + 2);
    const file = editor.getDoc();
    expect(newestView(file).text).toBe('- a\n- x\n- b\n- c\n\n![](p.png)\n');
    holdsInEveryOrder(start, file);
  });

  it('asks before writing it untracked where no tracked write leaves Bo’s change whole', async () => {
    const start = byBo('- a\n- b\n- c\n', 12, '- x\n');
    const ask = vi.fn<UntrackedAsker['ask']>(() => Promise.resolve('make' as const));
    const editor = make(start, { askUntracked: { ask, skip: () => false } });
    // On the bullet of an item: the picture goes after its block, as a block of its own.
    paste(editor, start.indexOf('- c'));
    expect(editor.getDoc(), 'held until the answer').toBe(start);
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(editor.getDoc()).not.toBe(start));
    const file = editor.getDoc();
    expect(parse(file).marks.filter(isAda)).toEqual([]);
    holdsInEveryOrder(start, file, false);
  });

  it('writes nothing where the answer is Cancel', async () => {
    const start = byBo('- a\n- b\n- c\n', 12, '- x\n');
    const ask = vi.fn<UntrackedAsker['ask']>(() => Promise.resolve('cancel' as const));
    const editor = make(start, { askUntracked: { ask, skip: () => false } });
    // On the bullet of an item: the picture goes after its block, as a block of its own.
    paste(editor, start.indexOf('- c'));
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(editor.getDoc()).toBe(start);
  });
});

/** An editor with no layout of its own: line n is 20 px high, from (n - 1) × 20. */
function laidOut(doc: string): Editor {
  const editor = make(doc);
  const { view } = editor;
  const box = (n: number) => {
    const line = view.state.doc.line(n);
    return { from: line.from, to: line.to, top: (n - 1) * 20, bottom: (n - 1) * 20 + 20 };
  };
  type Block = ReturnType<typeof view.lineBlockAt>;
  vi.spyOn(view, 'documentTop', 'get').mockReturnValue(0);
  vi.spyOn(view, 'lineBlockAt').mockImplementation(
    (pos) => box(view.state.doc.lineAt(pos).number) as Block,
  );
  vi.spyOn(view, 'lineBlockAtHeight').mockImplementation(
    (height) =>
      box(Math.min(view.state.doc.lines, Math.max(1, Math.floor(height / 20) + 1))) as Block,
  );
  vi.spyOn(view, 'coordsAtPos').mockImplementation((pos) => {
    const n = view.state.doc.lineAt(pos).number;
    return { top: (n - 1) * 20 + 2, bottom: n * 20 - 2, left: pos, right: pos };
  });
  return editor;
}

/** Drops the sidebar's picture with the pointer over line `n`. */
function dropOnLine(editor: Editor, n: number): void {
  const data = new DataTransfer();
  data.setData(PROJECT_IMAGE_TYPE, '/p/shot.png');
  const event = new MouseEvent('drop', {
    clientX: 10,
    clientY: (n - 1) * 20 + 10,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'dataTransfer', { value: data });
  editor.view.contentDOM.dispatchEvent(event);
}

describe('a picture dropped next to Bo’s new paragraph (#2418)', () => {
  const docs: [string, () => string][] = [
    ['after a list', () => byBo('- one\n- two\n', 11, "\n\nBo's paragraph.")],
    [
      'after a list, a paragraph below',
      () => byBo('- one\n- two\n\nEnd.\n', 11, "\n\nBo's paragraph."),
    ],
    ['in front of a list', () => byBo('- one\n- two\n', 0, "Bo's paragraph.\n\n")],
    [
      'between a paragraph and a list',
      () => byBo('Lead.\n\n- one\n- two\n', 5, "\n\nBo's paragraph."),
    ],
    ['after a loose list', () => byBo('- one\n\n- two\n', 12, "\n\nBo's paragraph.")],
    ['after a numbered list', () => byBo('1. one\n2. two\n', 13, "\n\nBo's paragraph.")],
  ];
  for (const [name, doc] of docs) {
    it(`${name}: every line`, () => {
      const start = doc();
      const lines = start.split('\n<!-- redlines')[0]!.split('\n').length;
      let written = 0;
      for (let line = 1; line <= lines; line++) {
        const editor = laidOut(start);
        dropOnLine(editor, line);
        const file = editor.getDoc();
        if (file === start) continue;
        written++;
        holdsInEveryOrder(start, file);
      }
      expect(written, 'written on some line').toBeGreaterThan(0);
    });
  }
});
