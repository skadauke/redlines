// @vitest-environment happy-dom
// The old place of a moved block is struck with two lines, as a moved table row's old place is
// (#2235, format §3.14): each kind of block a move takes, the moves written as ⌥↑ and ⌥↓ write them
// with Track Changes on, or in the same fine form by hand where the keys move inside the block (a
// quote's lines, a list's items). A deletion that is no move keeps its one line, and Simple, which
// draws no deleted block, draws none.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewMode } from '../api.ts';
import { moveBlocks } from '../blocks/move.ts';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const bo = { handle: 'bo', name: 'Bo Chen' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, author = ada): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    dialect: 'pandoc',
    resolveImage: (path: string) => `file:///notes/${path}`,
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

/** The editor after ⌥↓ (or ⌥↑) with the caret after the first letter of `at`. */
function moved(doc: string, at: string, up = false): Editor {
  const editor = load(doc);
  editor.view.dispatch({ selection: { anchor: doc.indexOf(at) + 1 } });
  expect(moveBlocks(editor.view, up)).toBe(true);
  expect(editor.getDoc()).toContain('move: ');
  return editor;
}

/** The editor's drawing in `mode`, the caret at the end, away from every mark. */
function show(editor: Editor, mode: ViewMode = 'redlines'): HTMLElement {
  editor.setViewMode(mode);
  editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor.view.contentDOM;
}

/** A move of `payload` (its old text, escaped as a payload is) from under `Intro.` to under `After one.`. */
const byHand = (payload: string, block: string) =>
  `Intro.\n\n<!--del m2b4 ${payload}\\n\\n-->\n\nAfter one.\n\n<!--ins p5q6-->\n\n${block}<!--/p5q6--><!--split r7s8-->\n\nAfter two.\n\n<!-- redlines\nversion: 1\nmarks:\n  m2b4: {by: ada, at: 2026-12-22T09:30Z, group: k3x9, move: p5q6}\n  p5q6: {by: ada, at: 2026-12-22T09:30Z, group: k3x9, move: m2b4}\n  r7s8: {by: ada, at: 2026-12-22T09:30Z, group: k3x9}\n-->\n`;

/** The same blocks deleted, with no move. */
const deleted = (payload: string) =>
  `Intro.\n\n<!--del m2b4 ${payload}\\n\\n-->\n\nAfter one.\n\n<!-- redlines\nversion: 1\nmarks:\n  m2b4: {by: ada, at: 2026-12-22T09:30Z}\n-->\n`;

const AFTER = '\n\nAfter one.\n\nAfter two.\n';
const BEFORE = 'Before one.\n\nBefore two.\n\n';

/** The struck text at the old place: each struck span's text and whether it is struck twice. */
const struckText = (dom: HTMLElement) =>
  [...dom.querySelectorAll('.rl-struck .rl-del')].map((el) => [
    el.textContent,
    el.classList.contains('rl-moved'),
  ]);

describe('the old place of a moved block is struck twice (#2235)', () => {
  const KINDS: [string, () => Editor, string][] = [
    ['a paragraph', () => moved('Intro.\n\nMoved text.' + AFTER, 'Moved'), 'Moved text.'],
    ['a heading', () => moved('Intro.\n\n## Moved heading' + AFTER, 'Moved'), 'Moved heading'],
    [
      'a list item',
      () => moved('Intro.\n\n- one\n- Moved item\n- three' + AFTER, 'Moved'),
      'Moved item',
    ],
    [
      'a whole list',
      () => load(byHand('- Moved one\\n- Moved two', '- Moved one\n- Moved two')),
      'Moved one',
    ],
    ['a quote', () => load(byHand('> Moved quote', '> Moved quote')), 'Moved quote'],
    ['a code block', () => moved(BEFORE + '```\nMoved code\n```\n', 'Moved', true), 'Moved code'],
    [
      'a callout',
      () => moved(BEFORE + '::: {.callout-note}\nMoved callout.\n:::\n', 'Moved', true),
      'Moved callout.',
    ],
  ];
  for (const [name, make, text] of KINDS) {
    it(`${name}: its struck text has two lines`, () => {
      const dom = show(make());
      const spans = struckText(dom);
      expect(spans.some(([t]) => String(t).includes(text))).toBe(true);
      expect(spans.every(([, twice]) => twice)).toBe(true);
      // The new place keeps its double underline.
      expect(dom.querySelector('.rl-ins.rl-moved')).not.toBeNull();
    });
  }

  it('a table: its ghost is struck twice, as a moved row is', () => {
    const editor = moved('Intro.\n\n| Moved | B |\n| - | - |\n| 1 | 2 |' + AFTER, 'Moved');
    const ghost = show(editor).querySelector('.rl-ghost-table');
    expect(ghost?.classList.contains('rl-ghost-moved')).toBe(true);
    expect(ghost?.querySelector('.rl-del')?.textContent).toBe('Moved');
  });

  it('a picture: two lines through it, and its description when it is remote', () => {
    const local = show(moved('Intro.\n\n![Moved picture](figure.png)' + AFTER, 'Moved'));
    expect(local.querySelector('.rl-struck .rl-image-struck.rl-image-moved img')).not.toBeNull();
    const remote = show(
      moved('Intro.\n\n![Moved harbor](https://example.com/h.png)' + AFTER, 'Moved'),
    );
    const box = remote.querySelector('.rl-struck .rl-image-struck.rl-image-moved');
    expect(box?.querySelector('.rl-del.rl-moved')?.textContent).toBe('Moved harbor');
  });

  it('a deletion that is no move keeps its one line', () => {
    for (const payload of ['Gone text.', '> Gone quote', '![Gone](figure.png)']) {
      const dom = show(load(deleted(payload)));
      expect(dom.querySelector('.rl-struck')).not.toBeNull();
      expect(dom.querySelector('.rl-moved, .rl-image-moved, .rl-ghost-moved')).toBeNull();
    }
    const table = show(load(deleted('\\| A \\| B \\|\\n\\| - \\| - \\|\\n\\| 1 \\| 2 \\|')));
    expect(table.querySelector('.rl-ghost-table')).not.toBeNull();
    expect(table.querySelector('.rl-ghost-moved')).toBeNull();
  });

  it('Simple draws no deleted block, moved or not', () => {
    const dom = show(moved('Intro.\n\nMoved text.' + AFTER, 'Moved'), 'simple');
    expect(dom.querySelector('.rl-struck')).toBeNull();
    expect(dom.querySelector('.rl-del')).toBeNull();
  });

  it('a moved block that another person then edited at its new place', () => {
    const editor = moved('Intro.\n\nMoved text.' + AFTER, 'Moved');
    const file = editor.getDoc();
    const theirs = load(file, bo);
    const at = file.lastIndexOf('Moved text.') + 'Moved'.length;
    theirs.view.dispatch({
      changes: { from: at, insert: ' and edited' },
      selection: { anchor: at + ' and edited'.length },
      userEvent: 'input.type',
    });
    expect(theirs.getDoc()).toContain('bo:');
    const dom = show(theirs);
    expect(struckText(dom)).toEqual([['Moved text.', true]]);
    expect(dom.querySelector('.rl-ins.rl-moved')).not.toBeNull();
  });

  it('a move beside another person’s pending insertion: the old place is struck twice', () => {
    // Ada moves Bo's pending paragraph down: a block that holds another person's pending change
    // stays, and the block it passes moves the other way (#1373), as a move of its own.
    const doc = `Intro.\n\n<!--ins w7bk-->Bo's paragraph.<!--/w7bk-->${AFTER}\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  w7bk: {by: bo, at: 2026-12-22T09:00Z}\n-->\n`;
    const dom = show(moved(doc, "Bo's"));
    expect(struckText(dom)).toEqual([['After one.', true]]);
  });

  it('a move inside another person’s pending insertion is a replacement, struck once', () => {
    // Written as a widened substitution, it is no move in the file (format §3.14): it is drawn as
    // the replacement it is.
    const doc = `Intro.\n\n<!--ins w7bk-->Bo one.\n\nBo two.<!--/w7bk-->${AFTER}\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  w7bk: {by: bo, at: 2026-12-22T09:00Z}\n-->\n`;
    const editor = load(doc);
    editor.view.dispatch({ selection: { anchor: doc.indexOf('Bo two') + 1 } });
    expect(moveBlocks(editor.view, false)).toBe(true);
    expect(editor.getDoc()).toMatch(/<!--sub /);
    const dom = show(editor);
    expect(dom.querySelector('.rl-del')).not.toBeNull();
    expect(dom.querySelector('.rl-moved')).toBeNull();
  });
});
