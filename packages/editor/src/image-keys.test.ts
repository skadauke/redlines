// @vitest-environment happy-dom
// A selected picture's keys (#1884): ⌘L, ⌘E and ⌘R align it, ⇧⌘. and ⇧⌘, make it a step bigger or
// smaller, and ⌘K crops it. Without a selected picture the keys are what they were: the next
// binding's, without a word.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { undo } from './history/index.ts';
import { createEditor, type Editor } from './index.ts';
import { isWidenedNotice } from './tracked/intent.ts';

const mac = /Mac/.test(navigator.platform);
const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** An editor on `doc` with `from`–`to` selected, in a host with an Image menu and a crop. */
function load(doc: string, from: number, to = from, notices: string[] = []) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    onNotice: (message) => {
      if (!isWidenedNotice(message)) notices.push(message);
    },
    openImage: () => {},
    cropImage: () => Promise.resolve('cat-crop.png'),
    resolveImage: (src) => `app://${src}`,
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  editor.view.dispatch({ selection: { anchor: from, head: to } });
  return editor;
}

/** Presses a key in the editor, as the browser does: `Mod` is ⌘ on a Mac and Ctrl elsewhere. */
function press(editor: Editor, key: string, char = key.split('-').pop()!): KeyboardEvent {
  const parts = key.split(/-(?!$)/);
  const event = new KeyboardEvent('keydown', {
    key: char,
    ctrlKey: parts.includes('Mod') && !mac,
    metaKey: parts.includes('Mod') && mac,
    shiftKey: parts.includes('Shift'),
    bubbles: true,
    cancelable: true,
  });
  // The key's place, which CodeMirror reads for a shifted key: ⇧. types > on a US keyboard.
  const code = { '.': 190, ',': 188 }[parts.at(-1)!];
  if (code) Object.defineProperty(event, 'keyCode', { value: code });
  editor.view.contentDOM.dispatchEvent(event);
  return event;
}

const PICTURE = '![](cat.png)';
const text = (editor: Editor) => editor.view.state.doc.toString();

describe('a selected picture’s keys (#1884)', () => {
  it('⌘R, ⌘E and ⌘L align it, each with one Undo', () => {
    const editor = load(PICTURE, 0, PICTURE.length);
    expect(press(editor, 'Mod-r').defaultPrevented).toBe(true);
    expect(text(editor)).toBe('<img src="cat.png" align="right">');
    editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
    press(editor, 'Mod-e');
    expect(text(editor)).toBe('<img src="cat.png" align="center">');
    editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
    press(editor, 'Mod-l');
    expect(text(editor)).toBe(PICTURE);
    undo(editor.view);
    expect(text(editor)).toBe('<img src="cat.png" align="center">');
  });

  it('⇧⌘. and ⇧⌘, step its width by about 12%, up to the column (#2344)', () => {
    // The column is 720 px where nothing is laid out.
    const doc = '<img src="cat.png" width="200">';
    const notices: string[] = [];
    const editor = load(doc, 0, doc.length, notices);
    const selectAll = () =>
      editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
    expect(press(editor, 'Mod-Shift-.', '>').defaultPrevented).toBe(true);
    expect(text(editor)).toBe('<img src="cat.png" width="224">');
    selectAll();
    press(editor, 'Mod-Shift-,', '<');
    expect(text(editor)).toBe('<img src="cat.png" width="200">');
    // Steps up go as far as the column, and the last one stops at its width.
    const widths: number[] = [];
    for (let step = 0; step < 20; step++) {
      selectAll();
      press(editor, 'Mod-Shift-.', '>');
      widths.push(Number(/width="(\d+)"/.exec(text(editor))?.[1]));
    }
    const grown = widths.filter((width, i) => i === 0 || width !== widths[i - 1]);
    expect(grown).toEqual([224, 251, 281, 315, 353, 395, 442, 495, 554, 620, 694, 720]);
    expect(notices.at(-1)).toBe('This image is as wide as the text column.');
    selectAll();
    press(editor, 'Mod-Shift-,', '<');
    expect(text(editor)).toBe('<img src="cat.png" width="643">');
  });

  it('⇧⌘, steps it down to a width that still shows it, and says so there (#2344)', () => {
    const doc = '<img src="cat.png" width="60">';
    const notices: string[] = [];
    const editor = load(doc, 0, doc.length, notices);
    press(editor, 'Mod-Shift-,', '<');
    expect(text(editor)).toBe('<img src="cat.png" width="54">');
    for (let step = 0; step < 3; step++) {
      editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
      press(editor, 'Mod-Shift-,', '<');
    }
    expect(text(editor)).toBe('<img src="cat.png" width="48">');
    expect(notices.at(-1)).toBe(
      'This image is as small as a step makes it; drag its handle to make it smaller.',
    );
  });

  it('⇧⌘, from a picture wider than the column steps from the column’s width', () => {
    const doc = '<img src="cat.png" width="1600">';
    const editor = load(doc, 0, doc.length);
    press(editor, 'Mod-Shift-,', '<');
    expect(text(editor)).toBe('<img src="cat.png" width="643">');
  });

  it('⌘K starts the crop of a selected picture', () => {
    const editor = load(PICTURE, 0, PICTURE.length);
    const img = editor.view.contentDOM.querySelector<HTMLImageElement>('.rl-image img')!;
    Object.defineProperty(img, 'complete', { value: true });
    Object.defineProperty(img, 'naturalWidth', { value: 800 });
    Object.defineProperty(img, 'naturalHeight', { value: 400 });
    img.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);
    expect(press(editor, 'Mod-k').defaultPrevented).toBe(true);
    expect(editor.view.dom.querySelector('.rl-crop')).not.toBeNull();
  });

  it('a picture with Track Changes on is aligned as a tracked change', () => {
    const editor = load(PICTURE, 0, PICTURE.length);
    editor.setTracking(true, { inFile: false });
    press(editor, 'Mod-r');
    // An HTML block, written apart from the Markdown it replaces.
    expect(text(editor)).toMatch(
      /^<!--sub (\w{4}) !\[\]\(cat\.png\)-->\n\n<img src="cat\.png" align="right">\n<!--\/\1-->/,
    );
  });
});

describe('keys in a row, the picture staying selected (#1884)', () => {
  /** The picture the document shows now: the last image written, the new one of a substitution. */
  const last = (editor: Editor) =>
    text(editor)
      .match(/<img [^>]*>|!\[\]\(cat\.png\)/g)!
      .at(-1)!;
  for (const tracking of [false, true]) {
    const named = tracking ? 'on' : 'off';
    it(`⌘R, ⌘E, ⌘R again and ⌘L, with no selecting between, Track Changes ${named}`, () => {
      const notices: string[] = [];
      const editor = load(PICTURE, 0, PICTURE.length, notices);
      if (tracking) editor.setTracking(true, { inFile: false });
      for (const [key, align] of [
        ['Mod-r', 'right'],
        ['Mod-e', 'center'],
        ['Mod-r', 'right'],
        ['Mod-l', null],
      ] as const) {
        expect(press(editor, key).defaultPrevented, key).toBe(true);
        expect(last(editor), key).toBe(align ? `<img src="cat.png" align="${align}">` : PICTURE);
        // The picture shown is still the selection, so that the next key is for it.
        const { main } = editor.view.state.selection;
        expect(editor.view.state.sliceDoc(main.from, main.to), key).toBe(last(editor));
      }
      expect(notices).toEqual([]);
      // Aligned back to where it was, it is as it was: no substitution of the picture by itself (#2031).
      expect(text(editor)).toBe(PICTURE);
    });

    it(`⇧⌘. three times and ⇧⌘, once, with no selecting between, Track Changes ${named}`, () => {
      const doc = '<img src="cat.png" width="200">';
      const editor = load(doc, 0, doc.length);
      if (tracking) editor.setTracking(true, { inFile: false });
      for (const [key, char, width] of [
        ['Mod-Shift-.', '>', 224],
        ['Mod-Shift-.', '>', 251],
        ['Mod-Shift-.', '>', 281],
        ['Mod-Shift-,', '<', 251],
      ] as const) {
        expect(press(editor, key, char).defaultPrevented, `${key} to ${width}`).toBe(true);
        expect(last(editor), `${key} to ${width}`).toBe(`<img src="cat.png" width="${width}">`);
        const { main } = editor.view.state.selection;
        expect(editor.view.state.sliceDoc(main.from, main.to)).toBe(last(editor));
      }
    });
  }
});

describe('a picture aligned, aligned back and aligned again, Track Changes on (#2031)', () => {
  const selectedText = (editor: Editor) => {
    const { main } = editor.view.state.selection;
    return editor.view.state.sliceDoc(main.from, main.to);
  };
  it('is one substitution of the picture, never one inside another, and stays selected', () => {
    const notices: string[] = [];
    const editor = load(PICTURE, 0, PICTURE.length, notices);
    editor.setTracking(true, { inFile: false });
    for (const [key, shown] of [
      ['Mod-r', '<img src="cat.png" align="right">'],
      ['Mod-e', '<img src="cat.png" align="center">'],
      ['Mod-l', PICTURE],
      ['Mod-r', '<img src="cat.png" align="right">'],
      ['Mod-e', '<img src="cat.png" align="center">'],
    ] as const) {
      expect(press(editor, key).defaultPrevented, key).toBe(true);
      expect(text(editor).match(/<!--sub /g) ?? [], key).toHaveLength(shown === PICTURE ? 0 : 1);
      expect(selectedText(editor), key).toBe(shown);
    }
    expect(text(editor)).toMatch(
      /^<!--sub (\w{4}) !\[\]\(cat\.png\)-->\n\n<img src="cat\.png" align="center">\n<!--\/\1-->/,
    );
    expect(notices).toEqual([]);
  });

  it('in a file with the person’s own pending alignment, writes that one again', () => {
    const doc =
      'Above.\n\n<!--sub k3x9 ![](cat.png)-->\n\n![](cat.png)\n<!--/k3x9-->\n\nBelow.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n  k3x9: {by: ada, at: 2026-10-31T09:00Z}\n-->\n';
    const from = doc.lastIndexOf(PICTURE);
    const editor = load(doc, from, from + PICTURE.length);
    editor.setTracking(true, { inFile: false });
    press(editor, 'Mod-r');
    const body = editor.getDoc().split('<!-- redlines')[0]!;
    expect(body.match(/<!--sub /g)).toHaveLength(1);
    expect(body).toContain('<img src="cat.png" align="right">');
    expect(selectedText(editor)).toBe('<img src="cat.png" align="right">');
  });
});

describe('a picture alone in a list item’s second paragraph (#1884)', () => {
  // A width of its own: nothing lays the picture out here, and a step goes from its width.
  const SIZED = '<img src="cat.png" width="200">';
  const ITEM = `- First paragraph.\n\n  ${SIZED}\n`;
  const from = ITEM.indexOf(SIZED);
  const to = from + SIZED.length;
  for (const tracking of [false, true]) {
    it(`stays selected after a key, so the next key is for it, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const notices: string[] = [];
      const editor = load(ITEM, from, to, notices);
      if (tracking) editor.setTracking(true, { inFile: false });
      for (const [key, char] of [
        ['Mod-Shift-.', '>'],
        ['Mod-Shift-.', '>'],
        ['Mod-e', 'e'],
      ] as const) {
        expect(press(editor, key, char).defaultPrevented, key).toBe(true);
        const { main } = editor.view.state.selection;
        expect(editor.view.state.sliceDoc(main.from, main.to), key).toMatch(/^<img src="cat\.png"/);
      }
      expect(notices).toEqual([]);
      const shown = text(editor)
        .match(/<img [^>]*>/g)!
        .at(-1)!;
      expect(shown).toMatch(/width="251"/);
      expect(shown).toMatch(/align="center"/);
    });
  }
});

describe('a key for the alignment a picture has (#1884)', () => {
  it('says so, as a table’s column does, and writes nothing', () => {
    const notices: string[] = [];
    const editor = load(PICTURE, 0, PICTURE.length, notices);
    // A picture with no alignment stands at the left (#1866).
    expect(press(editor, 'Mod-l').defaultPrevented).toBe(true);
    expect(text(editor)).toBe(PICTURE);
    expect(notices).toEqual(['The image is already aligned this way.']);
    press(editor, 'Mod-e');
    press(editor, 'Mod-e');
    expect(text(editor)).toBe('<img src="cat.png" align="center">');
    expect(notices).toEqual([
      'The image is already aligned this way.',
      'The image is already aligned this way.',
    ]);
  });
});

describe('the keys without a selected picture (#1884)', () => {
  it('go on to the next binding: the caret beside a picture, and words around one', () => {
    for (const [doc, from, to] of [
      [PICTURE, 0, 0],
      [`Words ${PICTURE} more`, 0, 6 + PICTURE.length + 5],
      ['One two.', 0, 3],
    ] as const) {
      const editor = load(doc, from, to);
      const taken: string[] = [];
      editor.commands.register([
        { id: 'test.after', title: 'After', shortcut: 'Mod-e', run: () => !!taken.push('e') },
      ]);
      press(editor, 'Mod-e');
      press(editor, 'Mod-r');
      press(editor, 'Mod-Shift-.', '>');
      expect(text(editor)).toBe(doc);
      expect(taken).toEqual(['e']);
      editor.destroy();
    }
  });
});
