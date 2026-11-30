// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor, undo } from '@redlines/editor';
import { parse } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationOptions } from './ui/notifications.ts';
import {
  copyName,
  copySavedText,
  embeddedSources,
  fromDataUri,
  pictureType,
  saveCopyWithPictures,
  saveEmbeddedAsFiles,
  toDataUri,
} from './pictures-inside.ts';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 250, 251, 252,
]);
const made: Editor[] = [];
afterEach(() => {
  for (const editor of made.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
function load(doc: string, tracking = false): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking,
  });
  made.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

describe('data addresses', () => {
  it('round-trips the bytes of a picture, and names its type by its bytes then its link', () => {
    const uri = toDataUri(PNG, 'image/png');
    expect(uri).toMatch(/^data:image\/png;base64,/);
    expect(fromDataUri(uri)).toEqual({ type: 'image/png', bytes: PNG });
    expect(pictureType(PNG, 'x.jpg')).toBe('image/png');
    expect(pictureType(Uint8Array.from([0, 0]), 'x.svg')).toBe('image/svg+xml');
    expect(fromDataUri('data:text/plain;base64,AAAA')).toBeNull();
  });

  it('finds the pictures inside the text, once each, and names a copy beside its document', () => {
    expect(
      embeddedSources(['a.png', 'data:image/png;base64,AA', 'data:image/png;base64,AA']),
    ).toEqual(['data:image/png;base64,AA']);
    expect(copyName('Report.md')).toBe('Report (Pictures Inside).md');
    expect(copyName('Notes.qmd')).toBe('Notes (Pictures Inside).qmd');
    expect(copyName('Untitled')).toBe('Untitled (Pictures Inside).md');
  });
});

describe('Save a Copy with Pictures Inside…', () => {
  const DOC =
    'A ![Cat](pics/cat.png) and <img src="pics/cat.png" width="80"> and ![Web](https://x.test/a.png).\n';

  it('writes each local picture inside the copy, leaves the document and the web alone, and says so', async () => {
    const editor = load(DOC, true);
    const saveAs = vi.fn().mockResolvedValue('/docs/Report (Pictures Inside).md');
    const shown: NotificationOptions[] = [];
    await saveCopyWithPictures({
      host: { saveAs },
      state: editor.view.state,
      name: 'Report.md',
      path: '/docs/Report.md',
      images: () => Promise.resolve(PNG),
      show: (options) => shown.push(options),
    });
    const uri = toDataUri(PNG, 'image/png');
    expect(saveAs).toHaveBeenCalledWith(
      DOC.replaceAll('pics/cat.png', uri),
      'Report (Pictures Inside).md',
      '/docs',
    );
    // The copy is no tracked change, and the document is as it was.
    expect(parse(saveAs.mock.calls[0]![0] as string).marks).toEqual([]);
    expect(editor.getDoc()).toBe(DOC);
    expect(shown[0]!.text).toContain('with 1 picture inside');
    expect(shown[0]!.text).toContain('GitHub');
    expect(shown[0]!.text).toContain('unchanged');
    expect(shown[0]!.kind).toBe('news');
  });

  it('keeps a picture it can’t read as a link and says so; a cancelled panel says nothing', async () => {
    const editor = load(DOC);
    const shown: NotificationOptions[] = [];
    const saveAs = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('/docs/c.md');
    const parts = {
      host: { saveAs },
      state: editor.view.state,
      name: 'c.md',
      path: null,
      images: () => Promise.resolve(undefined),
      show: (options: NotificationOptions) => shown.push(options),
    };
    expect(await saveCopyWithPictures(parts)).toBeNull();
    expect(shown).toEqual([]);
    await saveCopyWithPictures(parts);
    expect(saveAs.mock.calls[1]![0]).toBe(DOC);
    expect(shown[0]!.text).toContain('1 picture couldn’t be read');
    expect(shown[0]!.text).toContain('“pics/cat.png”');
    // A picture the copy couldn't hold stays said: a warning.
    expect(shown[0]!.kind).toBe('warning');
    expect(copySavedText('c.md', 0, [], 0)).toBe('Saved “c.md”.');
  });
});

describe('Save as Files', () => {
  const URI = toDataUri(PNG, 'image/png');
  const DOC = `A ![Cat](${URI}) and <img src="${URI}" width="80">.\n`;

  it('writes the picture as a file, points the text at it untracked with Track Changes on, and one Undo takes it back', async () => {
    const editor = load(DOC, true);
    const addImages = vi.fn().mockResolvedValue({ paths: ['images/picture-1.png'], refused: [] });
    const shown: NotificationOptions[] = [];
    const saved = await saveEmbeddedAsFiles({
      host: { addImages },
      view: editor.view,
      path: '/docs/a.md',
      folderName: () => 'images',
      show: (options) => shown.push(options),
    });
    expect(saved).toBe(1);
    const [path, folder, source] = addImages.mock.calls[0] as [string, string, { files: File[] }];
    expect([path, folder]).toEqual(['/docs/a.md', 'images']);
    expect(source.files[0]!.name).toBe('picture-1.png');
    expect(source.files[0]!.type).toBe('image/png');
    expect(editor.getDoc()).toBe(DOC.replaceAll(URI, 'images/picture-1.png'));
    expect(parse(editor.getDoc()).marks).toEqual([]);
    expect(shown[0]!.text).toContain('doesn’t mark this');
    expect(undo(editor.view)).toBe(true);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('leaves a picture inside the text when its file couldn’t be written, and says why', async () => {
    const editor = load(DOC);
    const shown: NotificationOptions[] = [];
    const saved = await saveEmbeddedAsFiles({
      host: { addImages: () => Promise.resolve({ paths: [], refused: ['Too large.'] }) },
      view: editor.view,
      path: '/docs/a.md',
      folderName: () => 'images',
      show: (options) => shown.push(options),
    });
    expect(saved).toBe(0);
    expect(editor.getDoc()).toBe(DOC);
    expect(shown[0]!.text).toContain('Too large.');
    expect(shown[0]!.timeout).toBeUndefined();
    expect(shown[0]!.kind).toBe('warning');
  });
});

describe('a CRLF file and a pending deletion', () => {
  it('keeps the file’s line breaks in the copy', async () => {
    const doc = 'A ![x](pics/a.png)\r\n\r\nB\r\n';
    const editor = load(doc);
    expect(editor.getDoc()).toBe(doc);
    const saveAs = vi.fn().mockResolvedValue('/d/a (Pictures Inside).md');
    await saveCopyWithPictures({
      host: { saveAs },
      state: editor.view.state,
      name: 'a.md',
      path: null,
      images: () => Promise.resolve(PNG),
      show: () => {},
    });
    const copy = saveAs.mock.calls[0]![0] as string;
    expect(copy).toBe(doc.replace('pics/a.png', toDataUri(PNG, 'image/png')));
    // With nothing to embed it is the file as it is.
    await saveCopyWithPictures({
      host: { saveAs },
      state: load('Plain\r\n').view.state,
      name: 'b.md',
      path: null,
      images: () => Promise.resolve(undefined),
      show: () => {},
    });
    expect(saveAs.mock.calls[1]![0]).toBe('Plain\r\n');
  });

  it('says a picture inside a pending change stays inside the text', async () => {
    const uri = toDataUri(PNG, 'image/png');
    const editor = load(`A <!--del k3x9 ![x](${uri})--> B ![y](${uri})\n`);
    const shown: NotificationOptions[] = [];
    await saveEmbeddedAsFiles({
      host: { addImages: () => Promise.resolve({ paths: ['images/picture-1.png'], refused: [] }) },
      view: editor.view,
      path: '/d/a.md',
      folderName: () => 'images',
      show: (options) => shown.push(options),
    });
    expect(shown[0]!.text).toContain('1 picture in a pending change stays inside the text');
    expect(shown[0]!.timeout).toBeUndefined();
  });

  it('counts a picture whose save failed apart from one in a pending change, and names it', async () => {
    const uri = toDataUri(PNG, 'image/png');
    const other = toDataUri(new Uint8Array([...PNG, 1]), 'image/png');
    const editor = load(`A ![x](${uri}) B ![y](${other}) <!--del k3x9 ![z](${uri})-->\n`);
    const shown: NotificationOptions[] = [];
    const addImages = vi
      .fn()
      .mockResolvedValueOnce({ paths: ['images/picture-1.png'], refused: [] })
      .mockResolvedValueOnce({ paths: [], refused: ['Too large.'] });
    await saveEmbeddedAsFiles({
      host: { addImages },
      view: editor.view,
      path: '/d/a.md',
      folderName: () => 'images',
      show: (options) => shown.push(options),
    });
    const text = shown[0]!.text;
    expect(text).toContain('1 picture in a pending change stays inside the text');
    expect(text).toContain(
      '1 picture couldn’t be saved, and stays inside the text: the 2nd picture.',
    );
    expect(text).toContain('Too large.');
  });

  it('does not call a picture whose save failed a pending change', async () => {
    const uri = toDataUri(PNG, 'image/png');
    const other = toDataUri(new Uint8Array([...PNG, 1]), 'image/png');
    const editor = load(`A ![x](${uri}) B ![y](${other})\n`);
    const shown: NotificationOptions[] = [];
    await saveEmbeddedAsFiles({
      host: {
        addImages: vi
          .fn()
          .mockResolvedValueOnce({ paths: ['images/picture-1.png'], refused: [] })
          .mockRejectedValueOnce(new Error('Disk full.')),
      },
      view: editor.view,
      path: '/d/a.md',
      folderName: () => 'images',
      show: (options) => shown.push(options),
    });
    expect(shown[0]!.text).not.toContain('pending change');
    expect(shown[0]!.text).toContain('the 2nd picture');
  });

  it('keeps the card a warning when a picture wasn’t saved and no reason came', async () => {
    const uri = toDataUri(PNG, 'image/png');
    const other = toDataUri(new Uint8Array([...PNG, 1]), 'image/png');
    const editor = load(`A ![x](${uri}) B ![y](${other})\n`);
    const shown: NotificationOptions[] = [];
    await saveEmbeddedAsFiles({
      host: {
        addImages: vi
          .fn()
          .mockResolvedValueOnce({ paths: ['images/picture-1.png'], refused: [] })
          .mockResolvedValueOnce({ paths: [], refused: [] }),
      },
      view: editor.view,
      path: '/d/a.md',
      folderName: () => 'images',
      show: (options) => shown.push(options),
    });
    expect(shown[0]!.kind).toBe('warning');
    expect(shown[0]!.timeout).toBeUndefined();
  });
});
