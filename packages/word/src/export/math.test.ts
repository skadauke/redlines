import { describe, expect, it } from 'vitest';
import { readSource } from '../carriers/index.ts';
import { parseXml } from '../import/xml.ts';
import type { ReportEntry } from '../shared/report.ts';
import { importDocx } from '../import/import.ts';
import { partText, readParts, setPartText, writeParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';
import { Formulas, mathTokens, omml } from './math.ts';

const inline = (tex: string) => omml({ tex, display: false }) ?? '';
const display = (tex: string) => omml({ tex, display: true }) ?? '';
/** The text of an equation's runs, in order. */
const texts = (xml: string) => [...xml.matchAll(/<m:t[^>]*>([^<]*)<\/m:t>/g)].map((m) => m[1]);

async function exported(text: string, carriers = false) {
  const report: ReportEntry[] = [];
  const parts = readParts(await exportDocx(text, { carriers, report }));
  return { document: partText(parts, 'word/document.xml') ?? '', report, parts };
}

describe('a formula as Office Math (#1362)', () => {
  it('writes fractions, scripts and roots', () => {
    const fraction = display('\\frac{a+1}{b}');
    expect(fraction).toMatch(
      /^<m:oMath><m:f><m:num>.*<\/m:num><m:den>.*<\/m:den><\/m:f><\/m:oMath>$/,
    );
    expect(texts(fraction)).toEqual(['a', '+', '1', 'b']);
    expect(inline('x^2')).toMatch(/<m:sSup><m:e>.*>x<.*<\/m:e><m:sup>.*>2<.*<\/m:sup><\/m:sSup>/);
    expect(inline('x_i')).toMatch(/<m:sSub><m:e>.*<\/m:e><m:sub>.*>i<.*<\/m:sub><\/m:sSub>/);
    expect(inline('x_i^2')).toContain('<m:sSubSup>');
    expect(inline('\\sqrt{x}')).toContain(
      '<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>',
    );
    const root = inline('\\sqrt[3]{y}');
    expect(root).toMatch(/<m:rad><m:deg>.*>3<.*<\/m:deg><m:e>.*>y<.*<\/m:e><\/m:rad>/);
    expect(inline('\\binom{n}{k}')).toContain('<m:fPr><m:type m:val="noBar"/></m:fPr>');
  });

  it('writes Greek letters as their characters, and names of functions upright', () => {
    expect(texts(inline('\\alpha + \\beta = \\Gamma'))).toEqual(['α', '+', 'β', '=', 'Γ']);
    expect(inline('\\sin x')).toContain(
      '<m:rPr><m:sty m:val="p"/></m:rPr><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t xml:space="preserve">sin</m:t>',
    );
    expect(inline('\\text{if } x')).toContain('<m:rPr><m:nor/></m:rPr>');
  });

  it('writes a matrix in its brackets, and a fence that grows', () => {
    const matrix = display('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}');
    expect(matrix).toMatch(
      /^<m:oMath><m:d><m:dPr><m:begChr m:val="\("\/><m:endChr m:val="\)"\/><\/m:dPr><m:e><m:m>(<m:mr>(<m:e>.*?<\/m:e>){2}<\/m:mr>){2}<\/m:m><\/m:e><\/m:d><\/m:oMath>$/,
    );
    expect(texts(matrix)).toEqual(['a', 'b', 'c', 'd']);
    expect(display('\\left[ x \\right]')).toContain('<m:begChr m:val="["/><m:endChr m:val="]"/>');
    // A parenthesis that doesn't grow is a character, as `f(x)` is.
    expect(inline('f(x)')).not.toContain('<m:d>');
  });

  it('writes sums and integrals with their limits, and accents', () => {
    const sum = display('\\sum_{i=1}^{n} x_i');
    expect(sum).toContain('<m:chr m:val="∑"/><m:limLoc m:val="undOvr"/>');
    expect(sum).toMatch(/<m:e><m:sSub>.*>x<.*<\/m:sSub><\/m:e><\/m:nary>/);
    expect(display('\\int_0^1 f(x)\\,dx')).toContain(
      '<m:chr m:val="∫"/><m:limLoc m:val="subSup"/>',
    );
    expect(inline('\\hat{x}')).toContain('<m:acc><m:accPr><m:chr m:val="̂"/></m:accPr>');
    expect(inline('\\vec{v}')).toContain('<m:chr m:val="⃗"/>');
    expect(inline('\\overline{AB}')).toContain('<m:bar><m:barPr><m:pos m:val="top"/></m:barPr>');
  });

  it('is null for TeX that Temml can’t read', () => {
    expect(omml({ tex: '\\frac{', display: false })).toBeNull();
  });
});

describe('finding formulas in Markdown', () => {
  it('replaces each by a token as long as it, and leaves money, code and changes alone', () => {
    const text = [
      'Where $x^2$ and $$\\frac{a}{b}$$ go; it costs $5 and $6.',
      '',
      'Code `$x$` and an escaped \\$ stay, as does $a<!--ins k3x9-->+b<!--/k3x9-->$.',
      '',
      '```',
      '$y$',
      '```',
    ].join('\n');
    const formulas = new Formulas();
    const tokens = mathTokens(text, formulas);
    expect(tokens).toHaveLength(text.length);
    expect(formulas.list).toEqual([
      { tex: 'x^2', display: false },
      { tex: '\\frac{a}{b}', display: true },
    ]);
    expect(tokens).toContain('costs $5 and $6.');
    expect(tokens).toContain('Code `$x$`');
    expect(tokens).toContain('$a<!--ins k3x9-->+b<!--/k3x9-->$');
    expect(tokens).toContain('```\n$y$\n```');
  });
});

describe('Export to Word writes formulas as equations (#1362)', () => {
  it('writes an inline formula in its sentence and a display alone', async () => {
    const { document, report } = await exported(
      'The sides $a^2 + b^2 = c^2$ of it.\n\n$$\n\\frac{1}{\\sqrt{2}}\n$$\n',
    );
    expect(document).toMatch(
      /<w:t xml:space="preserve">The sides <\/w:t><\/w:r><m:oMath>.*?<\/m:oMath><w:r><w:t xml:space="preserve"> of it\.<\/w:t>/,
    );
    expect(document).toMatch(/<w:p><m:oMathPara><m:oMath><m:f>/);
    expect(document).not.toContain('$');
    expect(report).toEqual([]);
    // The document declares the namespace of Office Math, and reads as XML.
    expect(document).toMatch(
      /xmlns:m="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/math"/,
    );
    expect(() => parseXml(document)).not.toThrow();
  });

  it('keeps the Markdown as written in the round trip’s source', async () => {
    const text = 'Where $x_1$ is *it*.\n\nNext.\n';
    const { parts } = await exported(text, true);
    const source = readSource(parts);
    expect(source?.markdown).toBe(text);
    expect(source?.blocks.map(({ from, to }) => text.slice(from, to))).toEqual([
      'Where $x_1$ is *it*.',
      'Next.',
    ]);
  });

  it('numbers a Quarto display formula at the right, and writes the reference', async () => {
    const qmd = [
      '---',
      'title: T',
      '---',
      '',
      'The inline formula $a^2 + b^2 = c^2$ sits in a line, and @eq-mass stands alone:',
      '',
      '$$ E = mc^2 $$ {#eq-mass}',
      '',
    ].join('\n');
    const { document } = await exported(qmd);
    const numbered =
      /<w:p>(?:(?!<\/w:p>).)*\(1\)(?:(?!<\/w:p>).)*<\/w:p>/s.exec(document)?.[0] ?? '';
    expect(numbered).toContain(
      '<w:tab w:val="center" w:pos="4513"/><w:tab w:val="right" w:pos="9026"/>',
    );
    expect(numbered).toMatch(
      /<w:r><w:tab\/><\/w:r><m:oMath>.*<\/m:oMath><w:r><w:tab\/><w:t xml:space="preserve">\(1\)<\/w:t><\/w:r>/,
    );
    expect(texts(numbered)).toEqual(['E', '=', 'm', 'c', '2']);
    expect(document).toContain('and Equation 1 stands alone');
    expect(document).toMatch(/The inline formula <\/w:t><\/w:r><m:oMath><m:sSup>/);
    expect(document.match(/<m:oMath>/g)).toHaveLength(2);
  });

  it('keeps a text that holds the tokens’ own characters whole, its formulas as TeX', async () => {
    const text = 'Odd  and  marks, $x^2$ too.\n';
    const { document } = await exported(text);
    expect(document).toContain('Odd  and  marks, $x^2$ too.');
    expect(document).not.toContain('<m:oMath>');
  });

  it('keeps TeX it can’t write, and a formula in a tracked change, and says so', async () => {
    const ledger = [
      '<!-- redlines',
      'version: 1',
      'people:',
      '  bo: {name: Bo}',
      'marks:',
      '  k3x9: {by: bo, at: 2026-11-19T14:02Z}',
      '-->',
    ].join('\n');
    const { document, report } = await exported(
      `Bad $\\frac{$ here, and <!--ins k3x9-->new $y^2$<!--/k3x9--> text.\n\n${ledger}\n`,
    );
    expect(document).toContain('Bad $\\frac{$ here');
    expect(document).toMatch(/<w:ins [^>]*><w:r>(?:(?!<\/w:r>).)*\$y\^2\$/s);
    expect(document).not.toContain('<m:oMath>');
    const math = report.filter((entry) => entry.kind === 'math');
    expect(math).toHaveLength(1);
    expect(math[0]?.message).toMatch(/^2 formulas are written as their TeX/);
  });
});

describe('a formula comes back from Word (#1362)', () => {
  /** Exports `text`, changes the written document as Word would, and imports it again. */
  async function roundTrip(text: string, edit: (xml: string) => string = (xml) => xml) {
    const parts = readParts(await exportDocx(text));
    setPartText(parts, 'word/document.xml', edit(partText(parts, 'word/document.xml') ?? ''));
    return importDocx(writeParts(parts)).markdown;
  }

  const TEXT = 'Where $\\frac{a}{b}$ and $x_1$ here.\n\n$$ E = mc^2 $$\n\nNext.\n';

  it('as it was written, inline and as a display, when Word left it alone', async () => {
    expect(await roundTrip(TEXT)).toBe(TEXT);
  });

  it('as it was written when Word changed another block, and as TeX in a block it changed', async () => {
    const elsewhere = await roundTrip(TEXT, (xml) => xml.replace('>Next.<', '>Then.<'));
    expect(elsewhere).toBe(TEXT.replace('Next.', 'Then.'));
    const here = await roundTrip(TEXT, (xml) => xml.replace('>Where <', '>Here <'));
    expect(here).toContain('Here $\\frac{a}{b}$ and $x_1$ here.');
    expect(here).toContain('$$ E = mc^2 $$');
  });

  it('as TeX from an equation of the shapes the export writes', async () => {
    const shapes = [
      '\\sqrt[3]{y}',
      '\\binom{n}{k}',
      '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
      '\\sum_{i=1}^{n} x_i',
      '\\hat{x}',
      '\\alpha_i^2',
    ];
    const text = `Changed: ${shapes.map((tex) => `$${tex}$`).join(', ')}.\n`;
    const back = await roundTrip(text, (xml) => xml.replace('>Changed: <', '>Edited: <'));
    const read = [...back.matchAll(/\$([^$]+)\$/g)].map((m) => m[1]!);
    expect(read).toHaveLength(shapes.length);
    // Each reads as the same equation again.
    shapes.forEach((tex, i) =>
      expect(omml({ tex: read[i]!, display: false })).toBe(omml({ tex, display: false })),
    );
  });

  it('with the keyboard’s characters for Temml’s look-alikes, and a prime as TeX’s', async () => {
    const back = await roundTrip("Changed: $a-b*c \\cdot d$ and $f'$.\n", (xml) =>
      xml.replace('>Changed: <', '>Edited: <'),
    );
    expect(back).toBe("Edited: $a-b*c\\cdot d$ and $f'$.\n");
  });

  it('says so when part of an equation has no TeX form', async () => {
    const parts = readParts(await exportDocx('A $x$ here.\n'));
    const r = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;
    const cases = [
      `<m:oMath><m:phant><m:e>${r('x')}</m:e></m:phant></m:oMath>`,
      `<m:oMath><m:unknown>${r('y')}</m:unknown></m:oMath>`,
      '<m:oMath></m:oMath>',
      `<m:oMath><m:f><m:num>${r('1')}</m:num><m:den/></m:f></m:oMath>`,
    ];
    for (const omath of cases) {
      const xml = (partText(parts, 'word/document.xml') ?? '').replace(
        /<m:oMath>.*?<\/m:oMath>/s,
        omath,
      );
      setPartText(parts, 'word/document.xml', xml.replace('>A <', '>The <'));
      const { report } = importDocx(writeParts(parts));
      expect(report.entries.map((entry) => entry.kind)).toContain('equation');
    }
  });

  it('as TeX, unescaped, when it stayed TeX', async () => {
    const back = await roundTrip('A $\\undefinedcommand{x}$ here.\n', (xml) =>
      xml.replace('>A $', '>The $'),
    );
    expect(back).toBe('The $\\undefinedcommand{x}$ here.\n');
  });

  it('from a numbered Quarto display, as its TeX', async () => {
    const back = await roundTrip('---\ntitle: T\n---\n\n$$ E = mc^2 $$ {#eq-mass}\n');
    expect(back).toContain('$E=mc^2$');
    expect(back).toContain('(1)');
  });

  it('numbers a display in a quote, with its tab stops where the schema puts them', async () => {
    const { document, report } = await exported(
      '---\ntitle: T\n---\n\n> $$ E = mc^2 $$ {#eq-mass}\n\nSee @eq-mass.\n',
    );
    const numbered =
      /<w:p>(?:(?!<\/w:p>).)*\(1\)(?:(?!<\/w:p>).)*<\/w:p>/s.exec(document)?.[0] ?? '';
    expect(numbered).toMatch(/<w:pPr><w:pStyle w:val="Quote"\/>(?:<[^>]*>)*?<w:tabs>/);
    expect(numbered).toContain('<m:oMath>');
    expect(document).not.toContain('{#eq');
    expect(report.filter((entry) => entry.kind === 'math')).toEqual([]);
  });
});
