// An inline `<br>` in a paragraph is a line break in Word (#1506), as the editor and GitHub draw
// it, and as a hard break in Markdown is: `<br>`, `<br/>` and `<br />` alike.
import { describe, expect, it } from 'vitest';
import { importDocx } from '../import/import.ts';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

/** The document's XML, without the carriers that would hand the source back on import. */
async function exported(markdown: string): Promise<Uint8Array> {
  return exportDocx(markdown, { carriers: false });
}

const documentOf = async (markdown: string) =>
  partText(readParts(await exported(markdown)), 'word/document.xml') ?? '';

describe('an inline <br>', () => {
  for (const tag of ['<br>', '<br/>', '<br />', '<BR>']) {
    it(`${tag} in a paragraph is a line break between its texts`, async () => {
      const document = await documentOf(`Line one${tag}line two.\n`);
      expect(document).toMatch(/>Line one<\/w:t>.*<w:br\/>.*>line two\.<\/w:t>/s);
      expect(document).not.toContain('&lt;br');
    });
  }

  it('comes back from Word as a line break: a hard break in a paragraph, a <br> in a cell', async () => {
    const paragraph = importDocx(await exported('Line one<br>line two.\n')).markdown;
    expect(paragraph).toMatch(/Line one\\\nline two\./);
    const table = importDocx(
      await exported('| A | B |\n| --- | --- |\n| one<br>two | three |\n'),
    ).markdown;
    expect(table).toContain('one<br>two');
  });

  it('inside a tracked insertion is part of the inserted run', async () => {
    const document = await documentOf(`Kept <!--ins k3x9-->new<br>line<!--/k3x9--> text.

<!-- redlines
version: 1
people:
  ada: {name: Ada Lovelace}
marks:
  k3x9: {by: ada, at: 2026-10-13T22:30Z}
-->
`);
    const inserted = [...document.matchAll(/<w:ins\b[\s\S]*?<\/w:ins>/g)].map((m) => m[0]).join('');
    expect(inserted).toContain('<w:br/>');
    expect(inserted).toContain('>new<');
    expect(inserted).toContain('>line<');
  });
});
