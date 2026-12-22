// @not-whole-tree: it reads only fixtures/, a change to which reruns every test; the other paths are inside a .docx
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

// A picture in a column or a callout fits the cell it stands in, less the cell's padding, keeping
// its proportions (#1541): Word cuts off what a fixed cell can't hold.

/** A PNG's bytes, of a size: the header alone, which is all the export reads of it. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const EMU = 635; // in a twip
/** The page's text width in twips: A4 less two margins of an inch, as the export writes it. */
const TEXT = 11906 - 2 * 1440;
/** The padding of a column's cell (6 pt a side), and of a callout's (8 pt a side, and its rule). */
const COLUMN_SIDES = 240;
const CALLOUT_SIDES = 380;

async function documentOf(text: string, pictures: Record<string, Uint8Array>): Promise<string> {
  const parts = readParts(await exportDocx(text, { images: (src) => pictures[src] }));
  return partText(parts, 'word/document.xml') ?? '';
}

/** The drawn size of every picture, in EMU, in order, with its two extents always the same. */
function extents(xml: string): [number, number][] {
  return [...xml.matchAll(/<w:drawing>[\s\S]*?<\/w:drawing>/g)].map(([drawing]) => {
    const sizes = [...drawing.matchAll(/<(?:wp:extent|a:ext) cx="(\d+)" cy="(\d+)"\/>/g)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(new Set(sizes).size).toBe(1);
    const [cx, cy] = sizes[0]!.split(' ').map(Number);
    return [cx!, cy!];
  });
}

/** A size `cx` wide in the proportions of `[width, height]`. */
const scaled = ([width, height]: [number, number], cx: number): [number, number] => [
  cx,
  Math.round((height * cx) / width),
];

const columns = (widths: string[], body: string) =>
  `::: {.columns}\n${widths.map((w) => `::: {.column${w ? ` width="${w}"` : ''}}\n${body}\n:::\n`).join('')}:::\n`;

describe('a picture in a box (#1541)', () => {
  // 1200 × 750 px is wider than the page's text, and so than any box.
  const wide = { 'sketch.png': png(1200, 750) };
  /** The drawn size of a picture outside any box: the page's width at most (images.ts). */
  const onPage = async (pictures: Record<string, Uint8Array>) =>
    extents(await documentOf('![A sketch](sketch.png)\n', pictures))[0]!;

  it('fits the 30% column of build 23’s Quarto document, and stays as it was outside one', async () => {
    const text = readFileSync(new URL('../../fixtures/build-23.qmd', import.meta.url), 'utf8');
    const pictures = { 'sketch.png': png(2560, 1600) };
    const page = await onPage(pictures);
    const xml = await documentOf(text, pictures);
    const cell = Math.round(TEXT * 0.3) - COLUMN_SIDES;
    expect(xml).toContain(`<w:tcW w:w="${Math.round(TEXT * 0.3)}" w:type="dxa"/>`);
    expect(extents(xml)).toEqual([scaled(page, cell * EMU), page]);
  });

  it('fits a narrow column and a wide one, and a small picture keeps its size', async () => {
    const page = await onPage(wide);
    const xml = await documentOf(columns(['10%', '90%'], '![A sketch](sketch.png)'), wide);
    expect(extents(xml)).toEqual([
      scaled(page, (Math.round(TEXT * 0.1) - COLUMN_SIDES) * EMU),
      scaled(page, (Math.round(TEXT * 0.9) - COLUMN_SIDES) * EMU),
    ]);
    const small = await documentOf(columns(['10%', '90%'], '![A dot](dot.png)'), {
      'dot.png': png(200, 100),
    });
    expect(extents(small)).toEqual([
      scaled([200, 100], (Math.round(TEXT * 0.1) - COLUMN_SIDES) * EMU),
      [200 * 9525, 100 * 9525],
    ]);
  });

  it('fits a callout, and a callout in a column', async () => {
    const page = await onPage(wide);
    const xml = await documentOf('::: {.callout-note}\n![A sketch](sketch.png)\n:::\n', wide);
    expect(extents(xml)).toEqual([scaled(page, (TEXT - CALLOUT_SIDES) * EMU)]);
    const nested = await documentOf(
      columns(['50%', '50%'], '::: {.callout-tip}\n![A sketch](sketch.png)\n:::'),
      wide,
    );
    const inner = (Math.round(TEXT * 0.5) - COLUMN_SIDES - CALLOUT_SIDES) * EMU;
    expect(extents(nested)).toEqual([scaled(page, inner), scaled(page, inner)]);
  });

  it('fits its cell inside a tracked insertion too', async () => {
    const page = await onPage(wide);
    const xml = await documentOf(
      `${columns(['30%', ''], 'Before <!--ins k3x9-->![A sketch](sketch.png)<!--/k3x9-->')}\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-11-19T14:02Z}\n-->\n`,
      wide,
    );
    expect(xml).toContain('<w:ins ');
    expect(extents(xml)[0]).toEqual(scaled(page, (Math.round(TEXT * 0.3) - COLUMN_SIDES) * EMU));
  });
});
