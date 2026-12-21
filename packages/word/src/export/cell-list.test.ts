// A list written as HTML in a table cell (#2025): GitHub's only way to put a list in a cell, which
// the editor and Quick Look draw as a list. In Word each item is a line of the cell, after a bullet
// or its number, not the items' words run together. Judged on the .docx's XML.
import { describe, expect, it } from 'vitest';
import type { ReportEntry } from '../shared/report.ts';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

const HEAD = '| A | B |\n| --- | --- |\n';

/** The lines of each cell of the document's tables, as Word shows them: a `<w:br/>` ends a line. */
async function cells(markdown: string): Promise<{ cells: string[][]; report: ReportEntry[] }> {
  const report: ReportEntry[] = [];
  const parts = readParts(await exportDocx(markdown, { report, carriers: false }));
  const document = partText(parts, 'word/document.xml') ?? '';
  const found = [...document.matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map((cell) =>
    [...(cell[1] ?? '').matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:br\/>/g)]
      .map((piece) => (piece[0] === '<w:br/>' ? '\n' : (piece[1] ?? '')))
      .join('')
      .replaceAll('&amp;', '&')
      .split('\n'),
  );
  return { cells: found, report };
}

describe('an HTML list in a table cell', () => {
  it('puts each item of a bulleted list on a line of its own, after a bullet', async () => {
    const { cells: found, report } = await cells(
      `${HEAD}| Apples | <ul><li>red</li><li>green</li></ul> |\n`,
    );
    expect(found[3]).toEqual(['• red', '• green']);
    expect(found[2]).toEqual(['Apples']);
    // Drawn, so not reported as left out.
    expect(report.filter((entry) => entry.kind === 'html')).toEqual([]);
  });

  it('numbers the items of a numbered list, from its start', async () => {
    const { cells: found } = await cells(
      `${HEAD}| x | <ol><li>one</li><li>two</li></ol> |\n| y | <ol start="4"><li>four</li><li>five</li></ol> |\n`,
    );
    expect(found[3]).toEqual(['1. one', '2. two']);
    expect(found[5]).toEqual(['4. four', '5. five']);
  });

  it('breaks before the list and after it, and drops the spaces between the tags', async () => {
    const { cells: found } = await cells(
      `${HEAD}| x | Fruit: <ul> <li>red</li> <li>**green**</li> </ul> and more |\n`,
    );
    expect(found[3]).toEqual(['Fruit:', '• red', '• green', 'and more']);
  });

  it('indents a list in an item', async () => {
    const { cells: found } = await cells(
      `${HEAD}| x | <ul><li>a<ul><li>b</li></ul></li><li>c</li></ul> |\n`,
    );
    expect(found[3]).toEqual(['• a', '\u00a0\u00a0\u00a0\u00a0• b', '• c']);
  });

  it('keeps a tracked insertion of the second item an insertion, on its own line', async () => {
    const markdown = `${HEAD}| x | <ul><li>red</li><li><!--ins k3x9-->green<!--/k3x9--></li></ul> |

<!-- redlines
version: 1
people:
  ada: {name: Ada Lovelace}
marks:
  k3x9: {by: ada, at: 2026-10-13T22:30Z}
-->
`;
    const { cells: found } = await cells(markdown);
    expect(found[3]).toEqual(['• red', '• green']);
    const document =
      partText(readParts(await exportDocx(markdown, { carriers: false })), 'word/document.xml') ??
      '';
    const inserted = [...document.matchAll(/<w:ins\b[\s\S]*?<\/w:ins>/g)].map((m) => m[0]);
    expect(inserted.join('')).toContain('>green<');
    expect(inserted.join('')).not.toContain('red');
  });

  it('puts the items of a list in a paragraph on lines of their own too', async () => {
    const report: ReportEntry[] = [];
    const parts = readParts(
      await exportDocx('Colors: <ul><li>red</li><li>green</li></ul> end.\n', {
        report,
        carriers: false,
      }),
    );
    const document = partText(parts, 'word/document.xml') ?? '';
    expect(document).toMatch(
      />Colors:<\/w:t>.*<w:br\/>.*>• <\/w:t>.*>red<\/w:t>.*<w:br\/>.*>green<\/w:t>.*<w:br\/>.*>end\.<\/w:t>/s,
    );
  });

  describe('two lists one after the other', () => {
    const cases: [string, string[]][] = [
      ['<ul><li>a</li></ul><ol><li>b</li></ol>', ['• a', '1. b']],
      ['<ol><li>a</li></ol><ul><li>b</li></ul>', ['1. a', '• b']],
      ['<ul><li>a</li></ul> <ol><li>b</li></ol>', ['• a', '1. b']],
      ['<ol><li>a</li></ol>between<ul><li>b</li></ul>', ['1. a', 'between', '• b']],
      ['<ul><li>a</li></ul> between <ol><li>b</li></ol>', ['• a', 'between', '1. b']],
    ];
    for (const [html, lines] of cases) {
      it(`keeps each item with its marker, in a cell: ${html}`, async () => {
        const { cells: found } = await cells(`${HEAD}| x | ${html} |\n`);
        expect(found[3]).toEqual(lines);
      });
      it(`keeps each item with its marker, in a paragraph: ${html}`, async () => {
        const parts = readParts(await exportDocx(`P: ${html} end.\n`, { carriers: false }));
        const document = partText(parts, 'word/document.xml') ?? '';
        const text = [...document.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:br\/>/g)]
          .map((piece) => (piece[0] === '<w:br/>' ? '\n' : (piece[1] ?? '')))
          .join('')
          .split('\n');
        expect(text).toEqual(['P:', ...lines, 'end.']);
      });
    }
  });

  it('starts a line for text after a list in an item, or after an item', async () => {
    const { cells: found } = await cells(
      `${HEAD}| x | <ul><li>a<ul><li>b</li></ul>more</li><li>c</li></ul> |\n| y | <ul><li>first</li>text</ul> |\n| z | <ul><li>a</li> tail |\n`,
    );
    expect(found[3]).toEqual(['• a', '\u00a0\u00a0\u00a0\u00a0• b', 'more', '• c']);
    expect(found[5]).toEqual(['• first', 'text']);
    expect(found[7]).toEqual(['• a', 'tail']);
  });
});
