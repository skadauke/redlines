// Where a picture stands in the Word file (#1866): at the left when the file gives it no alignment,
// as the editor, the printed page, Quick Look and GitHub draw it, and where its tag says otherwise.

import { describe, expect, it } from 'vitest';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

/** A PNG's bytes, of a size: the header alone, which is all the export reads of it. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const files: Record<string, Uint8Array> = { 'figure.png': png(622, 400) };

/** How each paragraph that holds a picture is placed: its `w:jc`, or `left` for none. */
async function placed(text: string): Promise<string[]> {
  const bytes = await exportDocx(text, { images: (src) => files[src] });
  const document = partText(readParts(bytes), 'word/document.xml') ?? '';
  return [...document.matchAll(/<w:p>(?:(?!<\/w:p>).)*<\/w:p>/gs)]
    .map((paragraph) => paragraph[0])
    .filter((paragraph) => paragraph.includes('<w:drawing>'))
    .map((paragraph) => /<w:jc w:val="(\w+)"\/>/.exec(paragraph)?.[1] ?? 'left');
}

describe('where a picture stands in the Word file (#1866)', () => {
  it('is the left for a picture with no alignment, a dragged-in tag and a Markdown image alike', async () => {
    expect(
      await placed(
        '<img src="figure.png" width="311">\n\n![Plain](figure.png)\n\n<img src="figure.png" align="left">\n',
      ),
    ).toEqual(['left', 'left', 'left']);
  });

  it('is where the file places it: centered, or at the right', async () => {
    expect(
      await placed(
        '<img src="figure.png" width="311" align="center">\n\n<img src="figure.png" align="Right">\n',
      ),
    ).toEqual(['center', 'right']);
  });

  it('centers a picture in a centered paragraph or division, and prints none of their tags', async () => {
    const text =
      '<p align="center"><img src="figure.png" width="100"></p>\n\n' +
      '<div align="center">\n  <img src="figure.png" alt="Logo" width="100">\n</div>\n\n' +
      '<p><img src="figure.png"></p>\n';
    expect(await placed(text)).toEqual(['center', 'center', 'left']);
    const bytes = await exportDocx(text, { images: (src) => files[src] });
    const document = partText(readParts(bytes), 'word/document.xml') ?? '';
    expect(document).not.toMatch(/&lt;(?:p|div|img|\/)/);
  });

  it('leaves a picture among words in its line, whatever its tag says', async () => {
    expect(await placed('Words <img src="figure.png" width="40" align="center"> more.\n')).toEqual([
      'left',
    ]);
  });
});
