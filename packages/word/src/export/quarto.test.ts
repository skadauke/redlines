import { describe, expect, it } from 'vitest';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';
import { parseBibtex } from '@redlines/citations';
import { Boxes } from './boxes.ts';
import { codeSpan, isQuarto, quartoToMarkdown } from './quarto.ts';

const DOC = `---
title: "Quarto @fig-never"
---

# Introduction {#sec-intro}

::: {.callout-note}
## A note

Says something. See @sec-methods.
:::

::: {.callout-important title="Important"}
In the fence.
:::

::: {.columns}
::: {.column width="50%"}
Left.
:::
::: {.column width="50%"}
Right.
:::
:::

# Methods {#sec-methods}

The method is in @sec-intro, then @fig-sketch, @tbl-owners and @eq-mass.

![A sketch](sketch.png){#fig-sketch}

| Milestone | Owner |
|-----------|-------|
| Review    | Ada   |

: Who owns what {#tbl-owners}

$$ E = mc^2 $$ {#eq-mass}

Water is H~2~O, a square is x^2^, and \`code @fig-sketch x^2^\` stays. Not ~~struck~~.

\`\`\`{r}
#| label: fig-plot
x <- c(1, 2)
\`\`\`
`;

describe('a Quarto document for the Word export (#1215)', () => {
  it('knows a Quarto document by its syntax, and leaves any other text alone', () => {
    expect(isQuarto(DOC)).toBe(true);
    expect(isQuarto('# Title\n\nSome **text** with x^2^ and H~2~O.\n')).toBe(false);
    expect(isQuarto('::: {.callout-tip}\nHi\n:::\n')).toBe(true);
  });

  const boxes = new Boxes(DOC);
  const out = quartoToMarkdown(DOC, undefined, boxes);

  it('marks a callout as a box that starts with its title (#1363)', () => {
    expect(out).toContain(
      `${boxes.calloutOpen('note')}\n\n**A note**\n\nSays something. See Section 2.\n\n${boxes.close('callout')}`,
    );
    expect(out).toContain(
      `${boxes.calloutOpen('important')}\n\n**Important**\n\nIn the fence.\n\n${boxes.close('callout')}`,
    );
    expect(out).not.toContain(':::');
    expect(out).not.toMatch(/^>/m);
  });

  it('marks columns, with their widths, and keeps their paragraphs apart (#1363)', () => {
    expect(out).toMatch(
      new RegExp(
        `${boxes.columnsOpen()}\\n+${boxes.columnOpen(50)}\\n+Left\\.\\n+${boxes.close('column')}\\n+${boxes.columnOpen(50)}\\n+Right\\.\\n+${boxes.close('column')}\\n+${boxes.close('columns')}`,
      ),
    );
  });

  it('drops the fences of other divs and keeps their paragraphs apart', () => {
    expect(quartoToMarkdown('::: {.aside}\nOne.\n\nTwo.\n:::\n\nThree.\n')).toMatch(
      /^\n*One\.\n\nTwo\.\n+Three\.\n$/,
    );
  });

  it('drops attributes, and numbers the targets in the order they are written', () => {
    expect(out).toContain('# Introduction\n');
    expect(out).toContain('![A sketch](sketch.png)\n');
    expect(out).toContain('Table 1: Who owns what');
    expect(out).toContain('The method is in Section 1, then Figure 1, Table 1 and Equation 1.');
    expect(out).not.toMatch(/\{#/);
  });

  it('writes a display formula as its TeX with its number', () => {
    expect(out).toContain('`E = mc^2`    (1)');
    expect(out).not.toContain('$$');
  });

  it('writes a superscript and a subscript, and leaves strike and code alone', () => {
    expect(out).toContain('H<sub>2</sub>O');
    expect(out).toContain('x<sup>2</sup>,');
    expect(out).toContain('`code @fig-sketch x^2^`');
    expect(out).toContain('~~struck~~');
  });

  it('never touches the front matter, a chunk or the ledger', () => {
    expect(out.startsWith('---\ntitle: "Quarto @fig-never"\n---')).toBe(true);
    const chunk = '```{r}\n# @fig-sketch ::: {#sec-x} $$ x^2^\n```\n';
    expect(quartoToMarkdown(`# H {#sec-h}\n\n${chunk}`)).toBe(`# H\n\n${chunk}`);
    const withLedger = `${DOC}\n<!-- redlines\nversion: 1\ncomments:\n  k3x9:\n    text: |-\n      See @fig-sketch\n-->\n`;
    expect(quartoToMarkdown(withLedger).endsWith('      See @fig-sketch\n-->\n')).toBe(true);
  });

  it('exports with no Quarto syntax in a text of the document, and says so', async () => {
    const report: { kind: string; message: string }[] = [];
    const parts = readParts(await exportDocx(DOC, { report }));
    const xml = partText(parts, 'word/document.xml') ?? '';
    const texts = [...xml.matchAll(/<w:t\b[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(texts.join('\n').replace('code @fig-sketch x^2^', '')).not.toMatch(
      /:::|\{#|@(?:sec|fig|tbl|eq)-|\$\$|\^2\^/,
    );
    expect(texts).toContain('A note');
    expect(xml).toContain('<w:vertAlign w:val="superscript"/>');
    expect(report.map((r) => r.kind)).toContain('quarto');
    expect(Object.keys(parts)).not.toContain('customXml/redlines-source.xml');
  });
});

describe('citations in the Word export (#1171)', () => {
  const BIB = [
    '@book{knuth1984, author = {Donald E. Knuth}, title = {The TeXbook}, year = {1984}}',
    '@article{lamport1994, author = {Lamport, Leslie}, title = {LaTeX}, year = {1994}}',
  ].join('\n');
  const DOC = [
    '---',
    'title: T',
    'bibliography: refs.bib',
    '---',
    '',
    'As @knuth1984 shows [@lamport1994, p. 4; @knuth1984], and [-@knuth1984] and [@nobody]. `[@knuth1984]`',
    '',
  ].join('\n');
  const files =
    (known: Record<string, string>) =>
    (path: string): Uint8Array | undefined =>
      known[path] === undefined ? undefined : new TextEncoder().encode(known[path]);

  it('writes the bibliography’s print of a citation, as the editor draws it', () => {
    const out = quartoToMarkdown(DOC, {
      bib: parseBibtex(BIB),
      style: 'chicago-author-date',
    });
    expect(out).toContain(
      'As Knuth (1984) shows (Lamport 1994, 4; Knuth 1984), and (1984) and (**nobody?**). `[@knuth1984]`',
    );
  });

  it('writes a locator in brackets after a citation that is part of the sentence as its own (#1540)', () => {
    const citations = { bib: parseBibtex(BIB), style: 'chicago-author-date' as const };
    const doc = (body: string) => DOC.replace(/^As .*$/m, body);
    expect(quartoToMarkdown(doc('As @knuth1984 [p. 97] says.'), citations)).toContain(
      'As Knuth (1984, 97) says.',
    );
    expect(quartoToMarkdown(doc('@knuth1984 [pp. 3-5, and elsewhere].'), citations)).toContain(
      'Knuth (1984, 3–5, and elsewhere).',
    );
    // Brackets that are no locator stay text, and a link stays a link.
    expect(
      quartoToMarkdown(doc('@knuth1984 [emphasis mine] and @knuth1984 [x](u).'), citations),
    ).toContain('Knuth (1984) [emphasis mine] and Knuth (1984) [x](u).');
  });

  it('leaves `\\@key` as text, and reads a citation after `\\[` or `\\\\` as pandoc does (#1628)', () => {
    const citations = { bib: parseBibtex(BIB), style: 'chicago-author-date' as const };
    const doc = (body: string) => DOC.replace(/^As .*$/m, body);
    const out = quartoToMarkdown(
      doc('Plain \\@knuth1984 and \\[@knuth1984; @lamport1994] but @knuth1984 and \\\\@knuth1984.'),
      citations,
    );
    expect(out).toContain(
      'Plain \\@knuth1984 and \\[Knuth (1984); Lamport (1994)] but Knuth (1984) and \\\\Knuth (1984).',
    );
    // An escaped `@` in a bracket is text of the prefix, and the key after it is the citation.
    expect(quartoToMarkdown(doc('[see \\@a and @knuth1984]'), citations)).toContain(
      '(see @a and Knuth 1984)',
    );
  });

  it('writes a key the bibliography lacks as the editor draws it, and names it (#1540)', async () => {
    const missing = new Set<string>();
    const citations = { bib: parseBibtex(BIB), style: 'chicago-author-date' as const };
    const body = 'See [@nobody2001, p. 4], @no_body [p. 2] and <https://x.org/@handle>.';
    const out = quartoToMarkdown(
      DOC.replace(/^As .*$/m, body),
      citations,
      undefined,
      undefined,
      missing,
    );
    expect(out).toContain(
      'See (**nobody2001?**, 4), **no\\_body?** (2) and <https://x.org/@handle>.',
    );
    expect([...missing]).toEqual(['nobody2001', 'no_body']);
    const report: { kind: string; message: string }[] = [];
    const parts = readParts(await exportDocx(DOC, { report, images: files({ 'refs.bib': BIB }) }));
    const xml = partText(parts, 'word/document.xml') ?? '';
    expect(xml).toMatch(/<w:b\/>[\s\S]*?nobody\?/);
    expect(report.find((r) => r.kind === 'citation')?.message).toBe(
      'The bibliography has no entry “nobody”, so it is written as Quarto prints it: the key in bold, with a question mark.',
    );
  });

  it('reads the bibliography and the style beside the document, through the picture reader', async () => {
    const apa = '<style><id>http://www.zotero.org/styles/apa</id><title>APA</title></style>';
    const report: { kind: string; message: string }[] = [];
    const parts = readParts(
      await exportDocx(DOC.replace('refs.bib', 'refs.bib\ncsl: apa.csl'), {
        report,
        images: files({ 'refs.bib': BIB, 'apa.csl': apa }),
      }),
    );
    const xml = partText(parts, 'word/document.xml') ?? '';
    const text = [...xml.matchAll(/<w:t\b[^>]*>([^<]*)</g)].map((m) => m[1]).join('');
    expect(text).toContain('Knuth (1984) shows (Lamport, 1994, p. 4; Knuth, 1984)');
    expect(report.map((r) => r.kind)).not.toContain('bibliography');
  });

  it('reads the bibliography through the reader of named files, where the picture reader refuses it (#1353)', async () => {
    const report: { kind: string; message: string }[] = [];
    const known: Record<string, string> = { 'refs.bib': BIB };
    const parts = readParts(
      await exportDocx(DOC, {
        report,
        // The app's picture reader gives nothing that isn't a picture.
        images: () => Promise.reject(new Error('not a picture')),
        files: (path) => Promise.resolve(known[path]),
      }),
    );
    const xml = partText(parts, 'word/document.xml') ?? '';
    const text = [...xml.matchAll(/<w:t\b[^>]*>([^<]*)</g)].map((m) => m[1]).join('');
    expect(text).toContain('Knuth (1984) shows (Lamport 1994, 4; Knuth 1984)');
    expect(report.map((r) => r.kind)).not.toContain('bibliography');
  });

  it('writes the citations as typed, and says so, where the bibliography can’t be read', async () => {
    const report: { kind: string; message: string }[] = [];
    const parts = readParts(await exportDocx(DOC, { report, images: files({}) }));
    const xml = partText(parts, 'word/document.xml') ?? '';
    expect(xml).toContain('@knuth1984');
    expect(report.find((r) => r.kind === 'bibliography')?.message).toContain('refs.bib');
  });
});

describe('math in the Word export (#1173)', () => {
  it('writes an inline formula as its TeX in code, with no dollars, and leaves money alone', () => {
    const out = quartoToMarkdown(
      '# T {#sec-t}\n\nMass $m$ and $E = mc^2$, costs $5 and $6, \\$x\\$ and `$c$`.\n',
    );
    expect(out).toContain('Mass `m` and `E = mc^2`, costs $5 and $6, \\$x\\$ and `$c$`.');
  });

  it('writes a display formula as a paragraph of its TeX, numbered', () => {
    const out = quartoToMarkdown(
      '# T {#sec-t}\n\n$$\n\\int_0^1 x\\,dx\n$$ {#eq-int}\n\nSee @eq-int.\n',
    );
    expect(out).toContain('`\\int_0^1 x\\,dx`    (1)');
    expect(out).toContain('See Equation 1.');
  });
});

describe('TeX in a code span (#1173)', () => {
  it('fences a text with a backtick by a longer fence, and pads one that starts or ends with it', () => {
    expect(codeSpan('x')).toBe('`x`');
    expect(codeSpan('a`b')).toBe('``a`b``');
    expect(codeSpan('`x`')).toBe('`` `x` ``');
    expect(codeSpan('x`')).toBe('`` x` ``');
    expect(codeSpan('a``b`')).toBe('``` a``b` ```');
  });

  it('writes a display with backticks at its ends as a span, never a fence', () => {
    const out = quartoToMarkdown('# T {#sec-t}\n\n$$ `x` $$\n\n$$ y` $$ {#eq-y}\n');
    expect(out).toContain('\n`` `x` ``\n');
    expect(out).toContain('`` y` ``    (1)');
    expect(out).not.toMatch(/^```/m);
  });
});
