import { describe, expect, it } from 'vitest';
import { partText, readParts } from '../shared/zip.ts';
import { twips, WORD_LOOK } from '../look.ts';
import { exportDocx } from './build.ts';

async function documentOf(text: string): Promise<string> {
  const parts = readParts(await exportDocx(text, { carriers: false }));
  return partText(parts, 'word/document.xml') ?? '';
}

const paragraphs = (document: string) =>
  [...document.matchAll(/<w:p>.*?<\/w:p>/gs)].map((m) => m[0]);
const spacingOf = (p: string) => /<w:spacing ([^>]*)\/>/.exec(p)?.[1] ?? '';

const TEXT = `A table, a quote and code.

| Left | Right |
| --- | --- |
| a | b |

> A quote

\`\`\`js
const a = 1;
const b = 2;
\`\`\`

Done.
`;

describe('the space between blocks (#1179)', () => {
  it('opens the block after a table', async () => {
    const document = await documentOf(TEXT);
    const after = paragraphs(document.slice(document.indexOf('</w:tbl>')))[0] as string;
    expect(after).toContain('A quote');
    expect(spacingOf(after)).toMatch(/w:before="120"/);
  });

  it('keeps the lines of a code block together and spaces its last line from what follows', async () => {
    const document = await documentOf(TEXT);
    const lines = paragraphs(document).filter((p) => /const [ab] = /.test(p));
    expect(lines).toHaveLength(2);
    expect(spacingOf(lines[0] as string)).toMatch(/w:after="0"/);
    expect(spacingOf(lines[1] as string)).toMatch(/w:after="120"/);
    for (const line of lines) expect(line).toContain('<w:shd ');
  });

  it('spaces a table that follows a code block', async () => {
    const document = await documentOf('```\nx\n```\n\n| A |\n| --- |\n| b |\n');
    const code = paragraphs(document).find((p) => p.includes('>x<')) as string;
    expect(spacingOf(code)).toMatch(/w:after="120"/);
  });
});

describe('two code blocks side by side (#1179)', () => {
  it('are two blocks with a gap between them', async () => {
    const document = await documentOf('```\none\ntwo\n```\n\n```\nthree\n```\n');
    const by = (word: string) =>
      paragraphs(document).find((p) => p.includes(`>${word}<`)) as string;
    expect(spacingOf(by('one'))).toMatch(/w:after="0"/);
    expect(spacingOf(by('two'))).toMatch(/w:after="120"/);
    expect(spacingOf(by('three'))).toMatch(/w:after="120"/);
  });
});

describe('the space of the export, a copy’s (#1361)', () => {
  const COPY_OUT = `## Copy out

The **bold** word.

- First item
  - Nested item
- [ ] A checklist item

| Left | Right |
| :--- | ---: |
| a | b |

## Under the table

\`\`\`js
const total = items.length;
\`\`\`
`;
  const gap = `w:after="${twips(WORD_LOOK.gap)}"`;

  async function stylesOf(text: string): Promise<string> {
    const parts = readParts(await exportDocx(text, { carriers: false }));
    return partText(parts, 'word/styles.xml') ?? '';
  }

  it('gives every block the same space after it, and the text its size and line height', async () => {
    const styles = await stylesOf(COPY_OUT);
    const defaults = /<w:docDefaults>.*?<\/w:docDefaults>/s.exec(styles)?.[0] ?? '';
    expect(defaults).toContain(gap);
    expect(defaults).toContain('w:line="276"');
    expect(defaults).toContain(`<w:sz w:val="${WORD_LOOK.size * 2}"/>`);
    const heading2 = /<w:style [^>]*w:styleId="Heading2".*?<\/w:style>/s.exec(styles)?.[0] ?? '';
    expect(heading2).toContain(`w:before="${twips(WORD_LOOK.headingBefore[1])}"`);
    expect(heading2).toContain(`<w:sz w:val="${WORD_LOOK.headings[1] * 2}"/>`);
  });

  it('keeps a list’s items together, a checklist’s too, with the space after its last line', async () => {
    const document = await documentOf(COPY_OUT);
    const line = (text: string) => paragraphs(document).find((p) => p.includes(text)) as string;
    expect(spacingOf(line('First item'))).toBe('w:after="0"');
    expect(spacingOf(line('Nested item'))).toBe('w:after="0"');
    const task = line('A checklist item');
    expect(task).toContain('<w:pStyle w:val="ListParagraph"/>');
    // The checklist item is the last before the table, and keeps the space after it.
    expect(document.indexOf('<w:tbl>')).toBeGreaterThan(document.indexOf('A checklist item'));
    expect(spacingOf(task)).not.toMatch(/w:after="0"/);
  });

  it('keeps a quoted list’s items together, as a copy does', async () => {
    const document = await documentOf('> - One\n> - Two\n>\n> After.\n');
    const line = (text: string) => paragraphs(document).find((p) => p.includes(text)) as string;
    expect(spacingOf(line('One'))).toBe('w:after="0"');
    expect(spacingOf(line('Two'))).not.toMatch(/w:after="0"/);
  });

  it('keeps the space between two lists side by side', async () => {
    const document = await documentOf('- a\n- b\n\n1. c\n2. d\n\n- [ ] e\n');
    const line = (text: string) =>
      paragraphs(document).find(
        (p) => p.includes(`>${text}<`) || p.includes(` ${text}<`),
      ) as string;
    expect(spacingOf(line('a'))).toBe('w:after="0"');
    expect(spacingOf(line('b'))).not.toMatch(/w:after="0"/);
    expect(spacingOf(line('c'))).toBe('w:after="0"');
    expect(spacingOf(line('d'))).not.toMatch(/w:after="0"/);
    // No style joins them: the space is each list's last line's own.
    const styles = await stylesOf('- a\n');
    expect(styles).not.toContain('<w:contextualSpacing/>');
  });

  it('pads a table’s cells, shades its header row, and leaves no space after a cell’s text', async () => {
    const document = await documentOf(COPY_OUT);
    const table = /<w:tbl>.*?<\/w:tbl>/s.exec(document)?.[0] ?? '';
    const y = twips(WORD_LOOK.table.padY);
    const x = twips(WORD_LOOK.table.padX);
    expect(table).toContain(
      `<w:tblCellMar><w:top w:type="dxa" w:w="${y}"/><w:left w:type="dxa" w:w="${x}"/><w:bottom w:type="dxa" w:w="${y}"/><w:right w:type="dxa" w:w="${x}"/></w:tblCellMar>`,
    );
    const cells = paragraphs(table);
    expect(cells).toHaveLength(4);
    for (const cell of cells) expect(spacingOf(cell)).toBe('w:after="0"');
    const shaded = [...table.matchAll(/<w:shd w:fill="F2F2F2"/g)];
    expect(shaded).toHaveLength(2);
  });

  it('lets a heading after a table keep its own space above it', async () => {
    const document = await documentOf(COPY_OUT);
    const heading = paragraphs(document).find((p) => p.includes('Under the table')) as string;
    expect(heading).not.toContain('<w:spacing');
  });

  it('gives code room inside its shading, with its edge at the column’s', async () => {
    const document = await documentOf(COPY_OUT);
    const code = paragraphs(document).find((p) => p.includes('const total')) as string;
    const { padY, padX, fill } = WORD_LOOK.code;
    expect(code).toContain(`<w:top w:val="single" w:color="${fill}" w:sz="4" w:space="${padY}"/>`);
    expect(code).toContain(`<w:left w:val="single" w:color="${fill}" w:sz="4" w:space="${padX}"/>`);
    expect(code).toContain(`<w:ind w:left="${twips(padX + 0.5)}" w:right="${twips(padX + 0.5)}"/>`);
    expect(code).toContain(`<w:shd w:fill="${fill}"`);
  });
});

describe('inline code (#1179)', () => {
  it('has a light gray shading on its run, and the text around it has none', async () => {
    const document = await documentOf('Some `inline code` here.\n');
    const runs = [...document.matchAll(/<w:r>.*?<\/w:r>/gs)].map((m) => m[0]);
    const code = runs.find((r) => r.includes('inline code')) as string;
    const shd = /<w:shd ([^>]*)\/>/.exec(code)?.[1] ?? '';
    expect(shd).toContain('w:fill="F2F2F2"');
    expect(shd).toContain('w:val="clear"');
    expect(code).toContain('Courier New');
    for (const r of runs.filter((r) => !r.includes('inline code'))) {
      expect(r).not.toContain('<w:shd ');
    }
  });
});
