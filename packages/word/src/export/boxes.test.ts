import { describe, expect, it } from 'vitest';
import { parseXml } from '../import/xml.ts';
import type { ReportEntry } from '../shared/report.ts';
import { partText, readParts } from '../shared/zip.ts';
import { CALLOUT_COLORS } from './boxes.ts';
import { exportDocx } from './build.ts';

async function documentOf(text: string): Promise<string> {
  const report: ReportEntry[] = [];
  const parts = readParts(await exportDocx(text, { report }));
  return partText(parts, 'word/document.xml') ?? '';
}

const tables = (xml: string) => [...xml.matchAll(/<w:tbl>.*?<\/w:tbl>/gs)].map((m) => m[0]);
const texts = (xml: string) =>
  [...xml.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('');

describe('a callout where its fence is not alone on its line (#1458)', () => {
  const box = (xml: string) => tables(xml)[0] ?? '';

  it('is a box in a list item', async () => {
    const xml = await documentOf(
      '- An item\n\n  ::: {.callout-note}\n  ## Inside\n\n  In an item.\n  :::\n\n- Next item\n',
    );
    expect(tables(xml)).toHaveLength(1);
    expect(texts(box(xml))).toBe('InsideIn an item.');
    expect(texts(xml)).not.toContain(':::');
    expect(texts(xml)).toContain('Next item');
  });

  it('is a box in a list item of a file with CRLF line ends', async () => {
    const xml = await documentOf(
      '- An item\r\n\r\n  ::: {.callout-note}\r\n  In an item.\r\n  :::\r\n\r\n- Next item\r\n',
    );
    expect(tables(xml)).toHaveLength(1);
    expect(texts(xml)).not.toContain(':::');
  });

  it('is a box in a quote, its text still the quote’s', async () => {
    const xml = await documentOf('> ::: {.callout-tip}\n> In a quote.\n> :::\n\nAfter.\n');
    expect(tables(xml)).toHaveLength(1);
    expect(texts(box(xml))).toBe('TipIn a quote.');
    expect(box(xml)).toContain('w:val="Quote"');
    expect(texts(xml)).not.toContain(':::');
  });

  it('is a box inside a tracked change, its text tracked', async () => {
    const xml = await documentOf(
      `Before.\n\n<!--ins t7mn-->::: {.callout-warning}\nInserted.\n:::<!--/t7mn-->\n\nAfter.\n\n${LEDGER}`,
    );
    expect(tables(xml)).toHaveLength(1);
    expect(texts(xml)).not.toContain(':::');
    expect(box(xml)).toMatch(/<w:ins [^>]*w:author="Bo"[^>]*>(?:(?!<\/w:ins>).)*Inserted\./s);
    expect(() => parseXml(xml)).not.toThrow();
  });
});

const LEDGER = `<!-- redlines
version: 1
people:
  bo: {name: Bo}
marks:
  t7mn: {by: bo, at: 2026-11-19T14:02Z}
-->
`;

describe('a Quarto callout in Word, as Quarto writes it (#1363)', () => {
  it('is a box of one cell, a rule of its color at the left, its title in bold', async () => {
    for (const type of Object.keys(CALLOUT_COLORS) as (keyof typeof CALLOUT_COLORS)[]) {
      const xml = await documentOf(`::: {.callout-${type}}\n## Its title\n\nIts text.\n:::\n`);
      const [box, ...rest] = tables(xml);
      expect(rest).toEqual([]);
      expect(box).toContain(
        `<w:left w:val="single" w:sz="24" w:space="0" w:color="${CALLOUT_COLORS[type]}"/>`,
      );
      expect(box?.match(/<w:tc>/g)).toHaveLength(1);
      expect(texts(box ?? '')).toBe('Its titleIts text.');
      const title = /<w:p>(?:(?!<\/w:p>).)*Its title.*?<\/w:p>/s.exec(box ?? '')?.[0] ?? '';
      expect(title).toContain('<w:b/>');
      // Nothing of the Quote style it used to be.
      expect(xml).not.toContain('w:val="Quote"');
      expect(() => parseXml(xml)).not.toThrow();
    }
  });

  it('keeps a pending change in its title, and stands apart from the next box', async () => {
    const xml = await documentOf(
      `::: {.callout-warning}\n## A <!--ins t7mn-->plain <!--/t7mn-->warning\n\nWatch.\n:::\n\n::: {.callout-tip}\nA tip.\n:::\n\n${LEDGER}`,
    );
    const boxes = tables(xml);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatch(/<w:ins [^>]*w:author="Bo"[^>]*>.*plain /s);
    // A paragraph stands between two boxes, which would else be one table in Word.
    const between = xml.slice(xml.indexOf(boxes[0]!) + boxes[0]!.length, xml.indexOf(boxes[1]!));
    expect(between).toMatch(/^<w:p><w:pPr><w:spacing [^>]*w:line="120"/);
    expect(texts(boxes[1]!)).toBe('TipA tip.');
  });
});

describe('Quarto columns in Word (#1363)', () => {
  it('are a table with no borders, a cell to a column at its width', async () => {
    const xml = await documentOf(
      '::: {.columns}\n::: {.column width="30%"}\nLeft.\n:::\n::: {.column width="70%"}\nRight.\n:::\n:::\n\nAfter.\n',
    );
    const [row] = tables(xml);
    expect(row).toBeDefined();
    expect(row).toContain('<w:top w:val="nil"/>');
    expect(row).toContain('<w:insideV w:val="nil"/>');
    expect([...row!.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]))).toEqual([
      2708, 6318,
    ]);
    const cells = [...row!.matchAll(/<w:tc>.*?<\/w:tc>/gs)].map((m) => texts(m[0]));
    expect(cells).toEqual(['Left.', 'Right.']);
    expect(texts(xml)).toBe('Left.Right.After.');
  });

  it('share the row when they have no widths, and hold a callout', async () => {
    const xml = await documentOf(
      '::: {.columns}\n::: {.column}\n::: {.callout-note}\nNoted.\n:::\n:::\n::: {.column}\nPlain.\n:::\n:::\n',
    );
    const row = /<w:tbl><w:tblPr><w:tblW w:w="\d+" w:type="dxa"\/>.*<\/w:tbl>/s.exec(xml)?.[0];
    const grid = /<w:tblGrid>.*?<\/w:tblGrid>/.exec(row ?? '')?.[0] ?? '';
    expect([...grid.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => m[1])).toEqual([
      '4513',
      '4513',
    ]);
    // The callout is a table in the first cell, which ends with a paragraph, as Word wants.
    expect(row).toMatch(/<w:tc><w:tcPr>[^]*?<w:tbl>[^]*?Noted\.[^]*?<\/w:tbl><w:p>/);
    expect(() => parseXml(xml)).not.toThrow();
  });

  it('give a box inside a column the column’s width, not the page’s', async () => {
    const xml = await documentOf(
      '::: {.columns}\n::: {.column width="40%"}\n::: {.callout-tip}\nIn a column.\n:::\n:::\n::: {.column width="60%"}\nBeside.\n:::\n:::\n',
    );
    const grids = [...xml.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)].map((m) =>
      [...m[1]!.matchAll(/w:w="(\d+)"/g)].map((w) => Number(w[1])),
    );
    // The row of columns, then the callout in its first cell, less that cell's margins.
    expect(grids).toEqual([[3610, 5416], [3610 - 240]]);
  });
});

describe('the person’s own private characters (#1363)', () => {
  it('stay text in a Markdown file, and in a Quarto one, and make no box', async () => {
    const md = await documentOf('hello  and  end\n\nnext\n');
    expect(texts(md)).toBe('hello  and  endnext');
    const qmd = await documentOf(
      '::: {.callout-note}\nA note.\n:::\n\ncallout tip and /callout here.\n',
    );
    expect(tables(qmd)).toHaveLength(1);
    expect(texts(qmd)).toContain('callout tip and /callout here.');
  });
});
