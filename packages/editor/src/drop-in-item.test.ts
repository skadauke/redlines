// @vitest-environment happy-dom
// A picture dropped on a list item lands in that item (#2191): under the block of the item the
// pointer is over, the innermost where items nest, as the item's own paragraph, after a blank
// line, at the item's indent (with `>` on the blank line in a quote). The list becomes loose, as
// any list with a blank line between its items' blocks is. Above a list's first item, below its
// last and between two lists, the pointer is over no item's line, and the picture goes between
// the blocks, as before.
import { forceParsing } from '@codemirror/language';
import { acceptAll, applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { Transaction } from '@codemirror/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type EditorOptions } from './index.ts';
import { PROJECT_IMAGE_TYPE } from './image-drop.ts';
import { dropTrials } from './images.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** An editor with no layout of its own: line n is 20 px high, from (n - 1) × 20. */
function load(doc: string, options: Partial<EditorOptions> = {}) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking: false,
    projectImageLink: (path) => `img/${path.split('/').at(-1)}`,
    ...options,
  });
  open.push(editor);
  const { view } = editor;
  forceParsing(view, view.state.doc.length, 1000);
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
function dropOnLine(editor: Editor, n: number) {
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

const P = '![](img/shot.png)';

/** The document, the line the pointer is over, and the file the drop writes. */
const rows: [name: string, doc: string, line: number, file: string][] = [
  ['the second of three items', '- a\n- b\n- c\n', 2, `- a\n- b\n\n  ${P}\n\n- c\n`],
  ['the first item', '- a\n- b\n', 1, `- a\n\n  ${P}\n\n- b\n`],
  ['the last item', '- a\n- b\n\nAfter.\n', 2, `- a\n- b\n\n  ${P}\n\nAfter.\n`],
  ['the last item, at the end of the file', '- a\n- b\n', 2, `- a\n- b\n\n  ${P}\n`],
  ['a nested item: the innermost', '- a\n  - b\n- c\n', 2, `- a\n  - b\n\n    ${P}\n\n- c\n`],
  [
    'an item over its nested list: under its own paragraph, in it',
    '- a\n  - b\n',
    1,
    `- a\n\n  ${P}\n\n  - b\n`,
  ],
  ['a task: the box is its text', '- [ ] t\n- [x] u\n', 1, `- [ ] t\n\n  ${P}\n\n- [x] u\n`],
  ['a numbered item', '1. a\n2. b\n', 1, `1. a\n\n   ${P}\n\n2. b\n`],
  ['an item in a quote', '> - a\n> - b\n', 1, `> - a\n>\n>   ${P}\n>\n> - b\n`],
  ['an item’s second paragraph', '- a\n\n  more\n- b\n', 3, `- a\n\n  more\n\n  ${P}\n\n- b\n`],
  ['an empty item: its text', '- \n- b\n', 1, `- ${P}\n- b\n`],
  ['above a list: before it', 'Para.\n\n- a\n', 2, `Para.\n\n${P}\n\n- a\n`],
  ['below a list: after it', '- a\n\nPara.\n', 2, `- a\n\n${P}\n\nPara.\n`],
  ['between two lists', '- a\n\n1. b\n', 2, `- a\n\n${P}\n\n1. b\n`],
];

describe('a picture dropped on a list item (#2191)', () => {
  for (const [name, doc, line, file] of rows) {
    it(name, () => {
      const editor = load(doc);
      dropOnLine(editor, line);
      expect(editor.view.state.doc.toString()).toBe(file);
    });
    it(`${name}, Track Changes on`, () => {
      const editor = load(doc, { tracking: true });
      dropOnLine(editor, line);
      const text = editor.getDoc();
      // One change: an insertion, or, where the edit is widened (a numbered list), a replacement.
      const kinds = parse(text).marks.map((m) => m.kind);
      expect(
        kinds.filter((k) => k !== 'split'),
        'one change',
      ).toHaveLength(1);
      expect(newestView(text).text).toBe(newestView(file).text);
      expect(newestView(applyChanges(text, rejectAll(text))).text).toBe(doc);
      expect(newestView(applyChanges(text, acceptAll(text))).text).toBe(file);
    });
  }

  it('onto an item with another person’s pending insertion: theirs stays theirs', () => {
    const ledger =
      '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:30Z}\n-->\n';
    const doc = `- a <!--ins k3x9-->bo<!--/k3x9-->\n- b\n${ledger}`;
    const editor = load(doc, { tracking: true });
    dropOnLine(editor, 1);
    const text = editor.getDoc();
    const theirs = (file: string) =>
      parse(file)
        .marks.filter((m) => m.entry.by === 'bo')
        .map((m) => `${m.id} ${m.kind}`);
    expect(theirs(text)).toEqual(['k3x9 ins']);
    expect(text).toContain('<!--ins k3x9-->bo<!--/k3x9-->');
    expect(newestView(text).text).toBe(`- a bo\n\n  ${P}\n\n- b\n`);
    const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
    expect(newestView(applyChanges(text, rejectAll(text, mine))).text).toBe(newestView(doc).text);
  });
});

const BO_LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:30Z}\n-->\n';

/** A document with Bo's pending change, written by the editor as Bo typed it. */
function byBo(doc: string, from: number, to: number, insert: string): string {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'bo', name: 'Bo' },
    tracking: true,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 1000);
  editor.view.dispatch({
    changes: { from, to, insert },
    userEvent: insert ? 'input.type' : 'delete',
  });
  const out = editor.getDoc();
  editor.destroy();
  return out;
}

/** Bo's pending changes with their text: what the drop must leave as it was. */
function bos(file: string): string {
  return parse(file)
    .marks.filter((m) => m.entry.by === 'bo')
    .map((m) => `${m.id} ${m.kind} ${m.payload ?? ''} ${m.segments.length}`)
    .join(',');
}

describe('where the item can’t take the picture as it is, the list’s own gap does (#2260)', () => {
  // The item's gap would fold Bo's change into a replacement of the whole list, split his
  // replacement around the picture, be read as code, or be refused: the picture goes between
  // blocks, where it went before. Code in an item and a quote's blank line always take it; beside
  // Bo's changes, the list's own gap may be refused, as before, which leaves the file as it was.
  const rows: [name: string, doc: () => string, lines: number[]][] = [
    [
      'an item of a numbered list with Bo’s insertion',
      () => `1. a <!--ins k3x9-->bo<!--/k3x9-->\n2. b\n${BO_LEDGER}`,
      [1, 2],
    ],
    ['a list where Bo deleted an item', () => byBo('- a\n- b\n- c\n', 4, 8, ''), [1, 2, 3]],
    ['a list where Bo inserted the last item', () => byBo('- a\n- b\n', 7, 7, '\n- x'), [1, 2, 3]],
    [
      'a list where Bo inserted an item',
      () => byBo('- a\n- b\n- c\n', 4, 4, '- x\n'),
      [1, 2, 3, 4, 5],
    ],
    ['code in an item', () => '- a\n\n  ```\n  x\n  ```\n- b\n', [3, 4, 5]],
    ['the blank `>` line after a quoted list', () => '> - a\n> - b\n>\n> After.\n', [3]],
  ];
  for (const [name, make, lines] of rows) {
    for (const line of lines) {
      for (const tracking of [false, true]) {
        it(`${name}, line ${line}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
          const doc = make();
          const editor = load(doc, { tracking });
          dropOnLine(editor, line);
          const text = editor.getDoc();
          if (name.startsWith('an item') || name.startsWith('a list')) {
            // Where the list's own gap is refused too, as it was before (#2191), the file is left
            // as it was: never a fold.
            if (!text.includes(P)) {
              expect(text).toBe(doc);
              return;
            }
          }
          expect(text, 'written, not refused').toContain(P);
          expect(bos(text), 'Bo’s changes as they were').toBe(bos(doc));
          if (!tracking) return;
          const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
          const rejected = applyChanges(text, rejectAll(text, mine));
          expect(newestView(rejected).text, 'mine rejected, the start').toBe(newestView(doc).text);
          expect(bos(rejected)).toBe(bos(doc));
          const accepted = applyChanges(text, acceptAll(text, mine));
          expect(bos(accepted)).toBe(bos(doc));
        });
      }
    }
  }
});

/** A drag over line `n`, as the sidebar's picture comes. */
function dragOverLine(editor: Editor, n: number) {
  const data = new DataTransfer();
  data.setData(PROJECT_IMAGE_TYPE, '/p/shot.png');
  const event = new MouseEvent('dragover', {
    clientX: 10,
    clientY: (n - 1) * 20 + 10,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'dataTransfer', { value: data });
  editor.view.contentDOM.dispatchEvent(event);
}

describe('a drag over a list tries an item only where another person’s change is in it (#2260)', () => {
  // A list of 40 items, and Bo's insertion in a paragraph above it and in a second list below it.
  const items = Array.from({ length: 40 }, (_, i) => `- item ${i + 1}`).join('\n');
  const doc =
    `A <!--ins k3x9-->bo<!--/k3x9--> paragraph.\n\n${items}\n\nMiddle.\n\n` +
    `- x <!--ins k3x8-->bo<!--/k3x8-->\n- y\n${BO_LEDGER.replace(
      '  k3x9:',
      '  k3x8: {by: bo, at: 2026-12-22T09:30Z}\n  k3x9:',
    )}`;
  for (const tracking of [false, true]) {
    it(`no trial over a list that holds none, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const editor = load(doc, { tracking });
      const before = dropTrials.count;
      for (let n = 3; n <= 42; n++) dragOverLine(editor, n);
      expect(dropTrials.count - before, 'trials over 40 new items').toBe(0);
      dropOnLine(editor, 10);
      expect(newestView(editor.getDoc()).text).toContain(`- item 8\n\n  ${P}\n\n- item 9`);
    });
    it(`a trial over the list that holds Bo’s, once per item, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const editor = load(doc, { tracking });
      const before = dropTrials.count;
      dragOverLine(editor, 46);
      dragOverLine(editor, 46);
      dragOverLine(editor, 47);
      expect(dropTrials.count - before).toBe(2);
    });
  }
});

describe('a file’s links come once it is saved: the item is asked again then (#2260)', () => {
  // The places round 1 found folding Bo's change (bo-ins-ordered 1, bo-item-inserted-last 2,
  // bo-item-deleted 2), where Bo's change comes after the drop and before the links.
  for (const [name, start, line, from, to, insert] of [
    ['types in a numbered item', '1. a\n2. b\n', 1, 4, 4, ' bo'],
    ['inserts the last item', '- a\n- b\n', 2, 7, 7, '\n- x'],
    ['deletes the item above', '- a\n- b\n- c\n', 2, 0, 4, ''],
  ] as const) {
    it(`Bo ${name} meanwhile: theirs stays as it was`, () => {
      const notices: string[] = [];
      const editor = load(start, { tracking: true, onNotice: (m) => notices.push(m) });
      // A file dropped on the text: the point is over line `line`'s text.
      const { view } = editor;
      vi.spyOn(view.root, 'elementFromPoint').mockReturnValue(view.contentDOM);
      vi.spyOn(view, 'posAtCoords').mockImplementation(
        (at: { y: number }) => view.state.doc.line(Math.floor(at.y / 20) + 1).from,
      );
      const spot = editor.imageSpot({ x: 10, y: (line - 1) * 20 + 10 });
      expect(spot, 'the item’s gap').not.toBeNull();
      // Bo's change arrives while the file is saved: the text between the two files' common ends.
      const withBo = byBo(start, from, to, insert);
      let head = 0;
      while (head < start.length && start[head] === withBo[head]) head++;
      let tail = 0;
      while (
        tail < start.length - head &&
        start[start.length - 1 - tail] === withBo[withBo.length - 1 - tail]
      )
        tail++;
      editor.view.dispatch({
        changes: {
          from: head,
          to: start.length - tail,
          insert: withBo.slice(head, withBo.length - tail),
        },
        annotations: Transaction.remote.of(true),
      });
      expect(editor.getDoc()).toBe(withBo);
      forceParsing(editor.view, editor.view.state.doc.length, 1000);
      const written = spot!.insert(['/p/shot.png']);
      const text = editor.getDoc();
      expect(bos(text), 'Bo’s change as it was').toBe(bos(withBo));
      // Where the item no longer takes it, the picture goes to the list's own gap: it keeps its link.
      expect(written, 'the picture is written').toBe(true);
      expect(newestView(text).text).toContain('![](/p/shot.png)');
      expect(notices).toEqual([]);
      const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
      expect(bos(applyChanges(text, rejectAll(text, mine)))).toBe(bos(withBo));
      expect(bos(applyChanges(text, acceptAll(text, mine)))).toBe(bos(withBo));
    });
  }
});

/**
 * The save-time flow: a picture dropped over line `line`'s text, Bo's change arriving while the file
 * is saved, then the links. `jump` makes the clock jump, so that the parse stops short as it does in
 * a long list.
 */
function saveTime(
  start: string,
  line: number,
  withBo: string,
  parse: 'parsed' | 'unparsed' | 'jumping' = 'parsed',
) {
  const jump = parse === 'jumping';
  const notices: string[] = [];
  const editor = load(start, { tracking: true, onNotice: (m) => notices.push(m) });
  const { view } = editor;
  vi.spyOn(view.root, 'elementFromPoint').mockReturnValue(view.contentDOM);
  vi.spyOn(view, 'posAtCoords').mockImplementation(
    (at: { y: number }) => view.state.doc.line(Math.floor(at.y / 20) + 1).from,
  );
  const spot = editor.imageSpot({ x: 10, y: (line - 1) * 20 + 10 });
  expect(spot, 'the item’s gap').not.toBeNull();
  let head = 0;
  while (head < start.length && start[head] === withBo[head]) head++;
  let tail = 0;
  while (
    tail < start.length - head &&
    start[start.length - 1 - tail] === withBo[withBo.length - 1 - tail]
  )
    tail++;
  if (jump) {
    let clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 25));
  }
  view.dispatch({
    changes: {
      from: head,
      to: start.length - tail,
      insert: withBo.slice(head, withBo.length - tail),
    },
    annotations: Transaction.remote.of(true),
  });
  expect(editor.getDoc()).toBe(withBo);
  if (parse === 'parsed') forceParsing(view, view.state.doc.length, 1000);
  const written = spot!.insert(['/p/shot.png']);
  vi.restoreAllMocks();
  return { written, text: editor.getDoc(), notices };
}

/** Bo's marks as they were after the write, after Ada's change is accepted and rejected. */
function expectBosKept(text: string, withBo: string) {
  const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
  expect(bos(text), 'Bo’s change as it was').toBe(bos(withBo));
  expect(bos(applyChanges(text, rejectAll(text, mine)))).toBe(bos(withBo));
  expect(bos(applyChanges(text, acceptAll(text, mine)))).toBe(bos(withBo));
}

describe('at save time, the list’s own gap: read to the list’s end and asked as a drop is (#2321)', () => {
  for (const parse of ['unparsed', 'jumping'] as const) {
    it(`a list longer than the parse reaches, Bo’s deletion of the item above meanwhile, ${parse}`, () => {
      const items = Array.from({ length: 6000 }, (_, i) => `- item ${i} with some words in it`);
      const start = `${items.join('\n')}\n\nAfter.\n`;
      const withBo = byBo(start, 0, items[0]!.length + 1, '');
      const { written, text, notices } = saveTime(start, 2, withBo, parse);
      expectBosKept(text, withBo);
      if (written) {
        // Never into the middle of the list: right under it, or in the item it was dropped on.
        const view = newestView(text).text;
        const link = view.indexOf('![](/p/shot.png)');
        expect(link).toBeGreaterThan(-1);
        const inItem = view.indexOf('- item 1 with some words in it\n\n  ![](/p/shot.png)') >= 0;
        expect(inItem || link > view.indexOf('- item 5999'), 'under the list or in its item').toBe(
          true,
        );
        expect(notices).toEqual([]);
      } else expect(notices).toHaveLength(1);
    }, 120_000);
  }

  // Bo deletes the item above, so that the item no longer takes the picture, and has a change at
  // the list's end, where its own gap is.
  for (const [name, start, insert] of [
    ['Bo inserted an item after the last', '- a\n- b\n- c\n', '\n- x'],
    ['Bo split the last item’s end, a paragraph after', '- a\n- b\n- c\n', '\n\nafter'],
    ['Bo split the last item’s end, before text', '- a\n- b\n- c\n\nText.\n', '\n\nmore'],
  ] as const) {
    it(`${name}: theirs as it was, or the notice`, () => {
      const first = byBo(start, 0, 4, '');
      const end = first.indexOf('- c') + 3;
      const withBo = byBo(first, end, end, insert);
      expect(parse(withBo).marks.filter((m) => m.entry.by === 'bo').length).toBeGreaterThan(1);
      const { written, text, notices } = saveTime(start, 2, withBo);
      expectBosKept(text, withBo);
      if (written) {
        expect(newestView(text).text).toContain('![](/p/shot.png)');
        expect(notices).toEqual([]);
      } else expect(notices).toHaveLength(1);
    });
  }
});
