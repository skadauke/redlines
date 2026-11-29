import { describe, expect, it } from 'vitest';
import { importDocx } from '../import/import.ts';
import type { ReportEntry } from '../shared/report.ts';
import { partText, readParts, setPartText, writeParts } from '../shared/zip.ts';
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

const LEDGER = `<!-- redlines
version: 1
people:
  bo: {name: Bo}
marks:
  k3x9: {by: bo, at: 2026-11-19T14:02Z}
-->
`;

async function exported(text: string, files: Record<string, Uint8Array>) {
  const report: ReportEntry[] = [];
  const bytes = await exportDocx(text, { report, images: (src) => files[src] });
  return { bytes, report, document: partText(readParts(bytes), 'word/document.xml') ?? '' };
}

/** The drawn sizes, in pixels, of a document's pictures, in order. */
const sizes = (document: string) =>
  [...document.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => [
    Math.round(Number(m[1]) / 9525),
    Math.round(Number(m[2]) / 9525),
  ]);

describe('a picture resized in Redlines, written as an <img> (#1322)', () => {
  const files = { 'images/sketch.png': png(1200, 800) };

  it('is in the Word file at the width it was given, beside a Markdown picture', async () => {
    const { document, report } = await exported(
      '<img src="images/sketch.png" alt="A sketch" width="680">\n\n![Plain](images/sketch.png)\n\nInline <img src="images/sketch.png" alt="Small" width="100"> here.\n',
      files,
    );
    expect(document.match(/<w:drawing>/g)).toHaveLength(3);
    // 680 is wider than the page, so it is the page's 624; the Markdown one is its own size, shrunk
    // to the page as before; the inline one is 100.
    expect(sizes(document)).toEqual([
      [624, 416],
      [624, 416],
      [100, 67],
    ]);
    expect(document).toContain('descr="A sketch"');
    expect(report).toEqual([]);
  });

  it('is tracked the same way inside a change', async () => {
    const { document } = await exported(
      `New <!--ins k3x9--><img src="images/sketch.png" alt="Added" width="300"><!--/k3x9--> here.\n\n${LEDGER}`,
      files,
    );
    expect(document).toMatch(/<w:ins [^>]*w:author="Bo"[^>]*>(?:(?!<\/w:ins>).)*<w:drawing>/s);
    expect(sizes(document)).toEqual([[300, 200]]);
  });

  it('says so when its file can’t be found', async () => {
    const { document, report } = await exported(
      '<img src="images/gone.png" alt="Gone" width="200">\n',
      files,
    );
    expect(document).toContain('[Image: Gone]');
    expect(report.map((entry) => entry.kind)).toContain('image');
  });

  it('comes back from Word as an <img> with its width, and a Markdown picture as one', async () => {
    const { bytes } = await exported(
      'A <img src="images/sketch.png" alt="Small" width="300"> and ![Plain](images/sketch.png).\n\nLast.\n',
      files,
    );
    const parts = readParts(bytes);
    const document = partText(parts, 'word/document.xml') ?? '';
    setPartText(parts, 'word/document.xml', document.replace('>A <', '>The <'));
    const back = importDocx(writeParts(parts)).markdown;
    expect(back).toMatch(
      /^The <img src="media\/image1\.png" alt="Small" width="300"> and !\[Plain\]\(media\/image1\.png\)\./,
    );
  });
});
