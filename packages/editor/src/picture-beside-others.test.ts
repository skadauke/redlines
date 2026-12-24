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

/**
 * A picture pasted at `pos` as the host adds it (`addImages`): where the spot asks first (`ready`),
 * the person answers Make Edit before the picture is saved. What was asked and said is returned.
 */
async function pasteAsHost(
  editor: Editor,
  pos: number,
): Promise<{ asked: string[]; said: string[] }> {
  const asked: string[] = [];
  const said: string[] = [];
  editor.view.dispatch({ selection: { anchor: pos } });
  const spot = imageSpot(editor.view, undefined, (message) => said.push(message));
  if (!spot) return { asked, said };
  if (spot.ready && !(await spot.ready())) {
    spot.release();
    return { asked, said };
  }
  spot.insert(['p.png']);
  return { asked, said };
}

/** An asker that answers `answer`, and keeps the questions' titles in `asked`. */
function askerOf(answer: 'make' | 'cancel', asked: string[]): UntrackedAsker {
  return {
    ask: (_reason, words) => {
      asked.push(words.title);
      return Promise.resolve(answer);
    },
    skip: () => false,
  };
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
    it(`${name}: every caret`, async () => {
      const start = doc();
      const refused: number[] = [];
      for (const pos of carets(start)) {
        const asked: string[] = [];
        const editor = make(start, { askUntracked: askerOf('make', asked) });
        const { said } = await pasteAsHost(editor, pos);
        const file = editor.getDoc();
        if (file === start) {
          // Refused as it was before (#2443 review: the same at the base), and said why: never
          // nothing at all.
          expect(said, `caret ${pos}`).not.toEqual([]);
          refused.push(pos);
          editor.destroy();
          continue;
        }
        // Written at every other caret: tracked, or without tracking once the person said so.
        expect(file, `caret ${pos}`).toMatch(PICTURE);
        holdsInEveryOrder(start, file, asked.length === 0);
        editor.destroy();
      }
      // The same carets as at the base: on a loose list's opener line and at the end of its closer,
      // and at the file's start where it opens with a list.
      expect(refused.length, 'refused, as at the base').toBeLessThanOrEqual(4);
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
    const asked: string[] = [];
    const editor = make(start, { askUntracked: askerOf('make', asked) });
    // On the bullet of Bo's own new item, inside his replacement: the picture goes after the list,
    // without tracking, once the person says so.
    const { said } = await pasteAsHost(editor, start.indexOf('\n- x') + 1);
    expect(asked).toHaveLength(1);
    // The question names whose change it is, and where the picture goes.
    expect(asked[0]).toContain('Bo’s change');
    expect(asked[0]).toContain('after the list');
    expect(said).toEqual([]);
    const file = editor.getDoc();
    expect(file).toMatch(PICTURE);
    expect(parse(file).marks.filter(isAda)).toEqual([]);
    holdsInEveryOrder(start, file, false);
  });

  it('asks before the picture is saved: on Cancel nothing is saved and nothing is written', async () => {
    const start = byBo('- a\n- b\n- c\n', 12, '- x\n');
    const asked: string[] = [];
    const editor = make(start, { askUntracked: askerOf('cancel', asked) });
    editor.view.dispatch({ selection: { anchor: start.indexOf('\n- x') + 1 } });
    const spot = imageSpot(editor.view, undefined, () => {});
    // The host calls `ready` before it saves the picture, and saves nothing on false.
    expect(spot?.ready).toBeTypeOf('function');
    expect(await spot?.ready?.()).toBe(false);
    expect(asked).toHaveLength(1);
    spot?.release();
    expect(editor.getDoc()).toBe(start);
  });

  it('says why where nobody can be asked, and saves nothing', async () => {
    const start = byBo('- a\n- b\n- c\n', 12, '- x\n');
    const editor = make(start);
    const said: string[] = [];
    editor.view.dispatch({ selection: { anchor: start.indexOf('\n- x') + 1 } });
    const spot = imageSpot(editor.view, undefined, (message) => said.push(message));
    expect(await spot?.ready?.()).toBe(false);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('Bo’s change');
    expect(editor.getDoc()).toBe(start);
  });

  it('on an item’s bullet, the picture goes at the start of the item’s text, tracked', async () => {
    const start = byBo('- a\n- b\n- c\n', 12, '- x\n');
    for (const at of [start.indexOf('- b'), start.indexOf('- b') + 1]) {
      const asked: string[] = [];
      const editor = make(start, { askUntracked: askerOf('make', asked) });
      await pasteAsHost(editor, at);
      const file = editor.getDoc();
      expect(asked, `caret ${at}`).toEqual([]);
      expect(newestView(file).text).toBe('- a\n- ![](p.png)b\n- c\n- x\n');
      holdsInEveryOrder(start, file);
      editor.destroy();
    }
  });

  it('says where the picture went when it goes after the blocks, naming Bo’s change', async () => {
    const start = '- one\n\n- <!--ins bq4k-->two<!--/bq4k-->\n\n- three\n' + LEDGER;
    const editor = make(start);
    const { said } = await pasteAsHost(editor, 2);
    const file = editor.getDoc();
    expect(newestView(file).text).toBe('- one\n\n- two\n\n- three\n\n![](p.png)\n');
    expect(said).toEqual(['The picture went after the list, which keeps Bo Chen’s change whole.']);
    holdsInEveryOrder(start, file);
  });
});

/** Bo's insertion, written by hand, in the ledger's form. */
const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  bq4k: {by: bo, at: 2026-12-22T09:30Z}\n-->\n';

/** Bo's comment, in the ledger's form: a thread. */
const THREAD =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nthreads:\n  bq4k:\n    by: bo\n    at: 2026-12-22T09:30Z\n    text: |-\n      A note.\n-->\n';

describe('a picture beside Bo’s change with Track Changes off (#2443 review)', () => {
  const rows: [string, string, number][] = [
    ['a paragraph', 'Alpha <!--ins bq4k-->beta<!--/bq4k--> gamma.\n\nNext para.\n', 1],
    ['a comment', 'Alpha <!--cmt bq4k-->beta<!--/bq4k--> gamma.\n\nNext para.\n', 1],
    ['a tight list item', '- one\n- <!--ins bq4k-->two<!--/bq4k-->\n- three\n', 8],
    ['the next item', '- one\n- <!--ins bq4k-->two<!--/bq4k-->\n- three\n', 2],
  ];
  for (const [name, body, at] of rows) {
    it(`${name}: written at the caret, plainly, and nothing is asked`, async () => {
      const start = body + (name === 'a comment' ? THREAD : LEDGER);
      const asked: string[] = [];
      const editor = make(start, { tracking: false, askUntracked: askerOf('make', asked) });
      const { said } = await pasteAsHost(editor, at);
      const file = editor.getDoc();
      expect(asked).toEqual([]);
      expect(said).toEqual([]);
      expect(file.slice(0, at + '![](p.png)'.length)).toBe(start.slice(0, at) + '![](p.png)');
      expect(bos(file)).toBe(bos(start));
      holdsInEveryOrder(start, file, false);
    });
  }
});

/** An editor with no layout of its own: line n is 20 px high, from (n - 1) × 20. */
function laidOut(doc: string, options: Partial<EditorOptions> = {}): Editor {
  const editor = make(doc, options);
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

describe('a picture dropped beside Bo’s new paragraph with Track Changes off (#2443 review)', () => {
  const docs: [string, () => string][] = [
    ['after a paragraph', () => byBo('Lead.\n\nEnd.\n', 5, "\n\nBo's paragraph.")],
    ['after a list', () => byBo('- one\n- two\n', 11, "\n\nBo's paragraph.")],
  ];
  for (const [name, doc] of docs) {
    it(`${name}: every line, written where it was dropped, and nothing is asked`, () => {
      const start = doc();
      const lines = start.split('\n<!-- redlines')[0]!.split('\n').length;
      for (let line = 1; line <= lines; line++) {
        const asked: string[] = [];
        const said: string[] = [];
        const editor = laidOut(start, {
          tracking: false,
          askUntracked: askerOf('make', asked),
          onNotice: (message) => said.push(message),
        });
        dropOnLine(editor, line);
        const file = editor.getDoc();
        expect(asked, `line ${line}`).toEqual([]);
        if (file === start) {
          // Refused as at the base, on the blank line under Bo's split, and said.
          expect(said, `line ${line}`).not.toEqual([]);
          editor.destroy();
          continue;
        }
        expect(file, `line ${line}`).toMatch(PICTURE);
        holdsInEveryOrder(start, file, false);
        editor.destroy();
      }
    });
  }
});
