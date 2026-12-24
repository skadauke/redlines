// @vitest-environment happy-dom
// A picture pasted or dropped beside another person's pending change, with Track Changes on
// (#2412, #2418): it goes where every order of deciding the two people's changes gives a sound
// file, theirs whole. Where it is, else after the blocks that hold their change, else in front of
// them; where only an untracked write leaves their change whole, the person is asked first.
import { newestView, parse } from '@redlines/format';
import { describe, expect, it, vi } from 'vitest';
import type { Editor, EditorOptions } from './index.ts';
import { PROJECT_IMAGE_TYPE } from './image-drop.ts';
import { imageSpot, lastBlockWord } from './images.ts';
import {
  askerOf,
  bos,
  byBo,
  carets,
  holdsInEveryOrder,
  isAda,
  make,
  paste,
  pasteAsHost,
  PICTURE,
} from './picture-beside-others-check.ts';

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
    expect(typeof spot?.ready).toBe('function');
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

// #2191 (from #2443's review): the notice named only the first block of the run the picture is
// put beside, "after the text" where it went after a list Bo added under a paragraph.
describe('the notice names the block the picture goes after (#2191)', () => {
  const kinds: [string, string, (start: string) => number][] = [
    ['the list', '- new item', (start) => start.indexOf('new item') + 1],
    ['the quote', '> a new quote', (start) => start.indexOf('new quote') + 1],
    ['the heading', '## A new heading', (start) => start.indexOf('new heading') + 1],
    ['the table', '| a | b |\n| - | - |\n| 1 | 2 |', (start) => start.indexOf('| 1') + 2],
    ['the text', 'A new paragraph.', (start) => start.indexOf('new paragraph') + 1],
  ];
  for (const [word, block, at] of kinds) {
    it(`a paragraph, then ${word} Bo added under it: after ${word}`, async () => {
      // Bo's change runs from the paragraph's end (its break) through the block he added.
      const start = byBo('Intro text here.\n\nAfter.\n', 16, `\n\n${block}`);
      const editor = make(start);
      const { said } = await pasteAsHost(editor, at(start));
      expect(said).toEqual([`The picture went after ${word}, which keeps Bo’s change whole.`]);
      const text = newestView(editor.getDoc()).text;
      expect(text.indexOf('![](p.png)')).toBeGreaterThan(text.indexOf(block.split('\n').at(-1)!));
      holdsInEveryOrder(start, editor.getDoc());
    });
  }

  it('names each kind of block the run ends with, its markers no part of it', () => {
    const rows: [string, string][] = [
      ['Intro.\n\n- one\n- two', 'the list'],
      ['Intro.\n\n1. one\n2. two', 'the list'],
      ['Intro.\n\n> quoted\n> more', 'the quote'],
      ['Intro.\n\n| a |\n| - |\n| 1 |', 'the table'],
      ['Intro.\n\n```js\ncode();\n```', 'the code block'],
      ['Intro.\n\n~~~\ncode\n~~~', 'the code block'],
      ['Intro.\n\n## Heading', 'the heading'],
      ['Intro.\n\nHeading\n=======', 'the heading'],
      ['Intro.\n\nMore text.', 'the text'],
      ['- one\n\nMore text.', 'the text'],
      ['Intro.\n\n<!--ins bq4k-->- one<!--/bq4k-->', 'the list'],
      ['Intro.\n\n- one<!--/bq4k-->\n<!--/bq4k-->', 'the list'],
    ];
    for (const [doc, word] of rows) {
      const editor = make(`${doc}\n`);
      expect(lastBlockWord(editor.view.state, { from: 0, to: doc.length }), doc).toBe(word);
    }
  });
});
