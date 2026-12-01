// @vitest-environment happy-dom
// Pointing an image at another file (Crop, #624): the reference changes and nothing else does, with
// Track Changes off and on, and one Undo takes it back.
import { forceParsing } from '@codemirror/language';
import { newestView, parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { undo } from './history/index.ts';
import {
  imageInSelection,
  imageSources,
  imageSrcsText,
  setImageSrc,
  setImageSrcs,
} from './image-size.ts';
import { createEditor, type Editor } from './index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, at = 0): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    openImage: () => {},
  });
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: at } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

const text = (editor: Editor) => editor.view.state.doc.toString();

describe('An image pointed at its cropped copy, Track Changes off', () => {
  it('changes the address of a Markdown image and keeps its alt text and title', () => {
    const editor = load('Words ![A cat](images/cat.png "Tip") more', 8);
    expect(setImageSrc(editor.view, 'images/cat-crop-1.png')).toBe(true);
    expect(text(editor)).toBe('Words ![A cat](images/cat-crop-1.png "Tip") more');
    expect(imageInSelection(editor.view.state)?.src).toBe('images/cat-crop-1.png');
  });

  it('writes a path with a space as a link destination does', () => {
    const editor = load('![](images/my cat.png)'.replace(' ', '%20'), 1);
    setImageSrc(editor.view, 'images/my cat-crop-1.png');
    expect(text(editor)).toBe('![](images/my%20cat-crop-1.png)');
    expect(imageInSelection(editor.view.state)?.src).toBe('images/my%20cat-crop-1.png');
    // Pointed at the file it points at already: nothing to write.
    expect(setImageSrc(editor.view, 'images/my cat-crop-1.png')).toBe(false);
  });

  it('keeps the width and the alignment of a tag, and its other attributes as written', () => {
    const editor = load('<img src="a.png" alt="Old" width="200" align="right">', 2);
    expect(setImageSrc(editor.view, 'a-crop-1.png')).toBe(true);
    expect(text(editor)).toBe('<img src="a-crop-1.png" alt="Old" width="200" align="right">');
  });

  it('keeps the size block of a pandoc image', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: '![Cat](cat.png){width=300px}',
      author: { handle: 'ada', name: 'Ada' },
      dialect: 'pandoc',
    });
    open.push(editor);
    editor.view.dispatch({ selection: { anchor: 2 } });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    expect(setImageSrc(editor.view, 'cat-crop-1.png')).toBe(true);
    expect(text(editor)).toBe('![Cat](cat-crop-1.png){width=300px}');
  });

  it('does nothing where the image points there already or there is no image', () => {
    const editor = load('![A cat](cat.png)\n\nWords', 1);
    expect(setImageSrc(editor.view, 'cat.png')).toBe(false);
    editor.view.dispatch({ selection: { anchor: text(editor).indexOf('Words') } });
    expect(setImageSrc(editor.view, 'other.png')).toBe(false);
    expect(text(editor)).toBe('![A cat](cat.png)\n\nWords');
  });

  it('is one change that one Undo takes back', () => {
    const editor = load('![A cat](cat.png)', 1);
    setImageSrc(editor.view, 'cat-crop-1.png');
    expect(undo(editor.view)).toBe(true);
    expect(text(editor)).toBe('![A cat](cat.png)');
  });
});

describe('An image pointed at its cropped copy, Track Changes on', () => {
  it('is an ordinary tracked edit: a substitution of the image, the original kept in it', () => {
    const editor = load('Words ![A cat](images/cat.png) more', 8);
    editor.setTracking(true, { inFile: false });
    expect(setImageSrc(editor.view, 'images/cat-crop-1.png')).toBe(true);
    const file = text(editor);
    expect(parse(file).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(file).toMatch(
      /Words <!--sub \w{4} !\[A cat\]\(images\/cat\.png\)-->!\[A cat\]\(images\/cat-crop-1\.png\)<!--\/\w{4}--> more/,
    );
    expect(newestView(file).text).toBe('Words ![A cat](images/cat-crop-1.png) more');
  });

  it('keeps the width of a tag in the new text, and the old tag in the change', () => {
    const editor = load('<img src="a.png" width="200">', 2);
    editor.setTracking(true, { inFile: false });
    expect(setImageSrc(editor.view, 'a-crop-1.png')).toBe(true);
    expect(newestView(text(editor)).text).toBe('<img src="a-crop-1.png" width="200">');
    expect(text(editor)).toContain('<img src="a.png" width="200">');
  });
});

describe('Every image of the document pointed elsewhere at once (Save As, #1350)', () => {
  const DOC = [
    'One ![A](../images/a.png) and <img src="../images/b.png" width="80">.',
    '',
    'Two ![A again](../images/a.png), and ![C](c.png).',
    '',
  ].join('\n');

  it('lists the addresses as written, each once', () => {
    expect(imageSources(load(DOC).view.state)).toEqual([
      '../images/a.png',
      '../images/b.png',
      'c.png',
    ]);
  });

  it('points them all, Track Changes off, as one change that one Undo takes back', () => {
    const editor = load(DOC);
    const to = new Map([
      ['../images/a.png', 'images/a.png'],
      ['../images/b.png', 'images/b.png'],
    ]);
    expect(setImageSrcs(editor.view, to)).toBe(3);
    expect(text(editor)).toBe(DOC.replaceAll('../images/', 'images/'));
    expect(undo(editor.view)).toBe(true);
    expect(text(editor)).toBe(DOC);
    // Nothing to point anywhere: nothing changes.
    expect(setImageSrcs(editor.view, new Map([['c.png', 'c.png']]))).toBe(0);
  });

  it('writes each as a tracked substitution, Track Changes on, and the newest text is right', () => {
    const editor = load(DOC);
    editor.setTracking(true, { inFile: false });
    expect(setImageSrcs(editor.view, new Map([['../images/a.png', 'images/a.png']]))).toBe(2);
    const file = text(editor);
    expect(parse(file).warnings).toEqual([]);
    expect(parse(file).marks.map((mark) => mark.kind)).toEqual(['sub', 'sub']);
    expect(newestView(file).text).toBe(DOC.replaceAll('../images/a.png', 'images/a.png'));
    expect(undo(editor.view)).toBe(true);
    expect(text(editor)).toBe(DOC);
  });

  it('lists and points the link definitions that reference-style images use', () => {
    const doc = [
      'A ![a][r] and ![Shot][] and ![plain].',
      '',
      '[r]: ../i/ref.png "Tip"',
      '[shot]: <../i/my shot.png>',
      '[plain]: ../i/plain.png',
      '[link]: ../i/not-a-picture.png',
      '',
    ].join('\n');
    const editor = load(doc);
    expect(imageSources(editor.view.state)).toEqual([
      '../i/ref.png',
      '../i/my shot.png',
      '../i/plain.png',
    ]);
    const to = new Map([
      ['../i/ref.png', 'images/ref.png'],
      ['../i/my shot.png', 'images/my shot.png'],
      ['../i/plain.png', 'images/plain.png'],
      ['../i/not-a-picture.png', 'images/no.png'],
    ]);
    expect(setImageSrcs(editor.view, to)).toBe(3);
    expect(text(editor)).toBe(
      doc
        .replace('../i/ref.png', 'images/ref.png')
        .replace('<../i/my shot.png>', 'images/my%20shot.png')
        .replace('../i/plain.png', 'images/plain.png'),
    );
  });

  it('keeps another person’s pending change, and asks first with Track Changes off', async () => {
    const doc = [
      'x <!--ins k3x9-->![f](../i/f.png)<!--/k3x9--> y',
      '',
      '<!-- redlines',
      'version: 1',
      'marks:',
      '  k3x9: {by: bo, at: 2026-11-01T10:00Z}',
      'people:',
      '  bo: {name: Bo}',
      '-->',
      '',
    ].join('\n');
    const asked: string[] = [];
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking: false,
      view: 'redlines',
      askUntracked: {
        ask: (reason) => {
          asked.push(reason);
          return Promise.resolve('cancel');
        },
        skip: () => false,
      },
    });
    open.push(editor);
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    // The question is up, and nothing has changed yet; Cancel leaves Bo's insertion as it was.
    expect(setImageSrcs(editor.view, new Map([['../i/f.png', 'images/f.png']]))).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toHaveLength(1);
    expect(text(editor).split('\n')[0]).toBe('x <!--ins k3x9-->![f](../i/f.png)<!--/k3x9--> y');
    // With Track Changes on, the new address is a substitution inside Bo's insertion.
    editor.setTracking(true, { inFile: false });
    expect(setImageSrcs(editor.view, new Map([['../i/f.png', 'images/f.png']]))).toBe(1);
    const first = text(editor).split('\n')[0]!;
    expect(first).toMatch(/^x <!--ins k3x9--><!--sub \w{4} !\[f\]\(\.\.\/i\/f\.png\)-->/);
    expect(first).toContain('![f](images/f.png)');
    expect(parse(editor.getDoc()).warnings).toEqual([]);
  });
});

describe('Embedded pictures and files (#1604)', () => {
  const URI = 'data:image/png;base64,iVBORw0KGgo+/=';
  const DOC = `One ![Cat](${URI}) and <img src="${URI}" width="80">.\n\nTwo ![Dog](pics/dog.png).\n`;

  it('lists an embedded picture by its address, once', () => {
    expect(imageSources(load(DOC).view.state)).toEqual([URI, 'pics/dog.png']);
  });

  it('points an embedded picture at a file, untracked even with Track Changes on, as one Undo', () => {
    const editor = load(DOC);
    editor.setTracking(true, { inFile: false });
    expect(setImageSrcs(editor.view, new Map([[URI, 'pics/cat.png']]), { tracked: false })).toBe(2);
    const file = text(editor);
    expect(parse(file).marks).toEqual([]);
    expect(file).toBe(DOC.replaceAll(URI, 'pics/cat.png'));
    expect(undo(editor.view)).toBe(true);
    expect(text(editor)).toBe(DOC);
  });

  it('writes a data address as it is, never percent coded, and makes a copy’s text without changing the editor', () => {
    const editor = load(DOC);
    editor.setTracking(true, { inFile: false });
    const copy = imageSrcsText(editor.view.state, new Map([['pics/dog.png', URI]]));
    expect(copy).toBe(DOC.replace('pics/dog.png', URI));
    expect(text(editor)).toBe(DOC);
    expect(parse(copy).marks).toEqual([]);
  });
});
