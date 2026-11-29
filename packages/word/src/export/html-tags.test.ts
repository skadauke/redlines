// Inline HTML the format doesn't draw (#1456): a tag GitHub and the editor drop goes, with its text
// kept and a line in the report; a tag GFM escapes, and a `<` that starts no tag, are written as
// text, as they are shown.
import { describe, expect, it } from 'vitest';
import type { ReportEntry } from '../shared/report.ts';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

/** The text of the document's runs, and the report, for `markdown`. */
async function exported(markdown: string): Promise<{ text: string; report: ReportEntry[] }> {
  const report: ReportEntry[] = [];
  const parts = readParts(await exportDocx(markdown, { report }));
  const document = partText(parts, 'word/document.xml') ?? '';
  const text = [...document.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)]
    .map((found) => found[1])
    .join('')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
  return { text, report };
}

describe('an inline tag the format doesn’t draw', () => {
  it('goes, as it does on GitHub and in the editor, keeps its text, and is reported', async () => {
    const { text, report } = await exported('A <x>b</x> c, and <u>under</u>.\n');
    expect(text).toBe('A b c, and under.');
    const html = report.filter((entry) => entry.kind === 'html');
    expect(html).toHaveLength(1);
    expect(html[0]?.message).toContain('<x>, <u>');
  });

  it('leaves a code span, a lone < and a tag-like word in a sentence as they are', async () => {
    const { text, report } = await exported('Use `<x>` and a < b, or 3 <4 here.\n');
    expect(text).toBe('Use <x> and a < b, or 3 <4 here.');
    expect(report.filter((entry) => entry.kind === 'html')).toEqual([]);
  });

  it('writes a tag GFM escapes as the text it is shown as', async () => {
    const { text, report } = await exported('A <title>name</title> here.\n');
    expect(text).toBe('A <title>name</title> here.');
    expect(report.filter((entry) => entry.kind === 'html')).toEqual([]);
  });

  it('reports nothing for the tags it draws, or whose loss is plain in Word', async () => {
    const { report } = await exported(
      'H<sub>2</sub>O, x<sup>2</sup>, <b>bold</b>, <i>it</i>, <a href="x">a</a> and <br> a line.\n',
    );
    expect(report.filter((entry) => entry.kind === 'html')).toEqual([]);
  });

  it('reports the elements the editor draws and the export doesn’t, keeping their text', async () => {
    const { text, report } = await exported(
      'Press <kbd>Esc</kbd>, a <mark>mark</mark>, <span>span</span>, <small>s</small>, <abbr>A</abbr>.\n',
    );
    expect(text).toBe('Press Esc, a mark, span, s, A.');
    const html = report.filter((entry) => entry.kind === 'html');
    expect(html).toHaveLength(1);
    for (const name of ['<kbd>', '<mark>', '<span>', '<small>', '<abbr>']) {
      expect(html[0]?.message).toContain(name);
    }
  });
});
