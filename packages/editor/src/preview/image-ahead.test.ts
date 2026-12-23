// @vitest-environment happy-dom
// The pictures near what is drawn are loaded before their lines are (#2330): a picture first drawn
// as the page scrolls takes an image that has its pixels. happy-dom has no layout: what CodeMirror
// draws is the first lines of a long document. The journey `picture-scroll.spec.ts` scrolls
// through real layout.

import { forceParsing } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { AHEAD, heldAhead, leaveAhead, takeAhead } from './image-ahead.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** Paragraphs, then `count` pictures, a paragraph between each. */
function doc(count: number): string {
  const lines = Array.from({ length: 400 }, (_, n) => `Paragraph ${n} says a few words.\n`);
  for (let n = 0; n < count; n++) lines.push(`![Picture ${n}](p${n}.png)\n`, 'Between.\n');
  return lines.join('\n');
}

function editorOf(text: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: text,
    author,
    view: 'redlines',
    resolveImage: (src) => `app://${src}`,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  open.push(editor);
  return editor;
}

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

/** A loaded image of `url`, as a drawn picture's is. */
function loadedImage(url: string, width = 120): HTMLImageElement {
  const img = document.createElement('img');
  img.setAttribute('src', url);
  Object.defineProperty(img, 'complete', { value: true });
  Object.defineProperty(img, 'naturalWidth', { value: width });
  return img;
}

describe('the pictures near what is drawn', () => {
  it('are loaded, the nearest few past what is drawn and no more', async () => {
    const editor = editorOf(doc(10));
    await frame();
    const { to } = editor.view.viewport;
    expect(to, 'the pictures are past what is drawn').toBeLessThan(editor.view.state.doc.length);
    expect(heldAhead(editor.view)).toEqual(
      Array.from({ length: AHEAD }, (_, n) => `app://p${n}.png`),
    );
  });

  it('are taken by their picture when its line is drawn, and not loaded again', async () => {
    // An image still loading: happy-dom reads no file, and has every image complete at once.
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
    const editor = editorOf(doc(2));
    await frame();
    const img = takeAhead(editor.view, 'app://p0.png');
    expect(img?.getAttribute('src')).toBe('app://p0.png');
    expect(takeAhead(editor.view, 'app://p0.png'), 'taken once').toBeNull();
  });

  it('keep a drawn picture’s image as its line goes, a few of them', () => {
    const view = {} as EditorView;
    for (let n = 0; n < 20; n++)
      leaveAhead(view, `app://q${n}.png`, loadedImage(`app://q${n}.png`));
    expect(heldAhead(view).length).toBe(4 * AHEAD);
    expect(heldAhead(view).at(-1)).toBe('app://q19.png');
    // One whose file couldn't be read is not held.
    leaveAhead(view, 'app://bad.png', loadedImage('app://bad.png', 0));
    expect(heldAhead(view)).not.toContain('app://bad.png');
  });

  it('are let go when what is drawn moves away from them', async () => {
    const editor = editorOf(doc(10));
    await frame();
    expect(heldAhead(editor.view).length).toBeGreaterThan(0);
    // The end of the document is drawn: the pictures are drawn, and the first paragraphs far above.
    editor.view.dispatch({
      selection: { anchor: editor.view.state.doc.length },
      scrollIntoView: true,
    });
    editor.view.dispatch({ effects: [] });
    await frame();
    await frame();
    for (const url of heldAhead(editor.view)) {
      expect(url, 'none is held twice: a drawn one has its own').toMatch(/^app:\/\/p\d\.png$/);
    }
    expect(heldAhead(editor.view).length).toBeLessThanOrEqual(2 * AHEAD);
  });

  it('are none in a document with no pictures, and none of a picture held back', async () => {
    const editor = editorOf(doc(0));
    await frame();
    expect(heldAhead(editor.view)).toEqual([]);
  });

  it('are local and data pictures only: a remote one below the view is not fetched (#2330 review)', async () => {
    // A tracking pixel in a document someone sent is fetched only as its line comes near the
    // window, never on opening the document; one in another person's pending change, never.
    const lines = Array.from({ length: 400 }, (_, n) => `Paragraph ${n} says a few words.\n`);
    lines.push(
      '![Pixel](https://example.org/px.gif)\n',
      'Between.\n',
      '<!--ins k3x9-->![Theirs](https://example.org/theirs.gif)<!--/k3x9-->\n',
      'Between.\n',
      '![Local](here.png)\n',
      'Between.\n',
      '![Inline](data:image/gif;base64,R0lGODlhAQABAAAAACw=)\n',
    );
    const ledger =
      '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';
    const editor = editorOf(`${lines.join('\n')}${ledger}`);
    await frame();
    expect(editor.view.viewport.to).toBeLessThan(
      editor.view.state.doc.toString().indexOf('![Pixel]'),
    );
    const held = heldAhead(editor.view);
    expect(held).toContain('app://here.png');
    expect(held.some((url) => url.startsWith('data:image/gif'))).toBe(true);
    expect(held.filter((url) => /^https?:/.test(url))).toEqual([]);
  });

  it('take no image a picture drawn again was handed over (#1573)', async () => {
    const text = 'An intro.\n\n![A cat](cat.png)\n\nAn outro.\n';
    const editor = editorOf(text);
    await frame();
    const img = editor.view.contentDOM.querySelector<HTMLImageElement>('.rl-image-frame img')!;
    Object.defineProperty(img, 'complete', { value: true });
    Object.defineProperty(img, 'naturalWidth', { value: 120 });
    // Drawn again (a selection across the blocks): the new picture is made before the old one goes,
    // and takes its image; nothing is held.
    editor.view.dispatch({ selection: { anchor: 0, head: text.length } });
    expect(editor.view.contentDOM.querySelector('.rl-image-frame img')).toBe(img);
    expect(heldAhead(editor.view)).toEqual([]);
  });

  it('keep none of a picture’s listeners on an image held as its line goes', async () => {
    const text = 'An intro.\n\n![A cat](cat.png)\n\nAn outro.\n';
    const editor = editorOf(text);
    await frame();
    const img = editor.view.contentDOM.querySelector<HTMLImageElement>('.rl-image-frame img')!;
    Object.defineProperty(img, 'complete', { value: true });
    Object.defineProperty(img, 'naturalWidth', { value: 120 });
    const wrap = img.closest<HTMLElement>('.rl-image')!;
    const at = text.indexOf('![A cat]');
    editor.view.dispatch({ changes: { from: at, to: at + '![A cat](cat.png)'.length } });
    expect(heldAhead(editor.view)).toEqual(['app://cat.png']);
    // A late error on the held image tells the picture let go nothing.
    img.dispatchEvent(new Event('error'));
    expect(wrap.classList.contains('rl-image-missing')).toBe(false);
  });
});
