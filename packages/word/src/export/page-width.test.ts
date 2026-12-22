// @not-whole-tree: it reads only fixtures/, a change to which reruns every test; the other paths are inside a .docx
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

// A picture outside a box is no wider than the text of the page the export writes, in its
// proportions (#1545): wider, it stands out past the right margin.

/** A PNG's bytes, of a size: the header alone, which is all the export reads of it. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

async function documentOf(text: string, pictures: Record<string, Uint8Array>): Promise<string> {
  const parts = readParts(await exportDocx(text, { images: (src) => pictures[src] }));
  return partText(parts, 'word/document.xml') ?? '';
}

/** The text width of the written page, in EMU: its width less its margins, from the document. */
function textWidth(xml: string): number {
  const attribute = (element: string, name: string) =>
    Number(new RegExp(`<w:${element} [^>]*w:${name}="(\\d+)"`).exec(xml)?.[1]);
  return (attribute('pgSz', 'w') - attribute('pgMar', 'left') - attribute('pgMar', 'right')) * 635;
}

const extents = (xml: string): [number, number][] =>
  [...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);

describe('a picture on the page (#1545)', () => {
  it('is no wider than the page’s text, in build 23’s Quarto document', async () => {
    const text = readFileSync(new URL('../../fixtures/build-23.qmd', import.meta.url), 'utf8');
    const xml = await documentOf(text, { 'sketch.png': png(2560, 1600) });
    const figure = extents(xml).at(-1)!;
    expect(figure[0]).toBeLessThanOrEqual(textWidth(xml));
    expect(figure[0]).toBeGreaterThan(textWidth(xml) - 9525);
    expect(figure[1] / figure[0]).toBeCloseTo(1600 / 2560, 2);
  });

  it('is no wider than the page’s text when it is given a width past it, and a small one keeps its size', async () => {
    const xml = await documentOf(
      '![Wide](wide.png)\n\n<img src="wide.png" alt="Given" width="640">\n\n![Small](small.png)\n',
      { 'wide.png': png(3000, 1000), 'small.png': png(300, 200) },
    );
    const [wide, given, small] = extents(xml);
    for (const size of [wide!, given!]) {
      expect(size[0]).toBeLessThanOrEqual(textWidth(xml));
      expect(size[1] / size[0]).toBeCloseTo(1 / 3, 2);
    }
    expect(small).toEqual([300 * 9525, 200 * 9525]);
  });
});
