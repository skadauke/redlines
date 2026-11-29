import { describe, expect, it } from 'vitest';
import { parseXml } from '../import/xml.ts';
import type { ReportEntry } from '../shared/report.ts';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

const BIB = [
  '@book{knuth1984, author = {Knuth, Donald E.}, title = {The {TeX}book}, publisher = {Addison-Wesley}, year = {1984}}',
  '@book{lamport1994, author = {Lamport, Leslie}, title = {{LaTeX}: A Document Preparation System}, publisher = {Addison-Wesley}, year = {1994}}',
].join('\n');

const PART = `This paragraph comes from _part.qmd. It points back to @sec-methods and @knuth1984, and has a change of <!--ins w9rs-->Bo's<!--/w9rs--> own.

<!-- redlines
version: 1
people:
  bo: {name: Bo}
marks:
  w9rs: {by: bo, at: 2026-11-19T14:04Z}
-->
`;

const MAIN = `---
title: "A document"
bibliography: refs.bib
---

# Methods {#sec-methods}

It follows Knuth [@knuth1984], and Lamport [@lamport1994]. Ada's count is <!--ins v8pq-->42 <!--/v8pq-->17.

{{< include _part.qmd >}}

# References {#sec-refs}

::: {#refs}
:::

<!-- redlines
version: 1
people:
  ada: {name: Ada}
marks:
  v8pq: {by: ada, at: 2026-11-19T14:03Z}
-->
`;

async function exported(text: string, known: Record<string, string>) {
  const report: ReportEntry[] = [];
  const bytes = await exportDocx(text, { report, files: (path) => known[path] });
  const xml = partText(readParts(bytes), 'word/document.xml') ?? '';
  const paragraphs = xml
    .split('</w:p>')
    .map((p) =>
      [...p.matchAll(/<w:(?:t|delText)\b[^>]*>([^<]*)<\/w:(?:t|delText)>/g)]
        .map((m) => m[1]!.replaceAll('&apos;', "'"))
        .join(''),
    )
    .filter((p) => p !== '');
  return { xml, report, paragraphs };
}

describe('a Quarto include in Word (#1363)', () => {
  it('is the included text in its place, its references resolved, its change tracked by its author', async () => {
    const { xml, paragraphs, report } = await exported(MAIN, {
      'refs.bib': BIB,
      '_part.qmd': PART,
    });
    expect(paragraphs).toContain(
      "This paragraph comes from _part.qmd. It points back to Section 1 and Knuth (1984), and has a change of Bo's own.",
    );
    expect(xml).not.toContain('include');
    expect(xml).toMatch(/<w:ins [^>]*w:author="Bo"[^>]*>(?:(?!<\/w:ins>).)*Bo&apos;s/s);
    expect(xml).toMatch(/<w:ins [^>]*w:author="Ada"[^>]*>(?:(?!<\/w:ins>).)*42 /s);
    expect(report.map((entry) => entry.kind)).not.toContain('include');
    expect(() => parseXml(xml)).not.toThrow();
  });

  it('keeps both changes when the include uses an id the document does', async () => {
    const clash = PART.replaceAll('w9rs', 'v8pq');
    const { xml } = await exported(MAIN, { 'refs.bib': BIB, '_part.qmd': clash });
    expect(xml).toMatch(/<w:ins [^>]*w:author="Bo"[^>]*>(?:(?!<\/w:ins>).)*Bo&apos;s/s);
    expect(xml).toMatch(/<w:ins [^>]*w:author="Ada"[^>]*>(?:(?!<\/w:ins>).)*42 /s);
  });

  it('is left out, and said, when it can’t be read or includes itself', async () => {
    const missing = await exported(MAIN, { 'refs.bib': BIB });
    expect(missing.xml).not.toContain('include');
    expect(missing.report.map((entry) => entry.message)).toContain(
      'The include _part.qmd couldn’t be read, so its text is not in the Word file.',
    );
    const loop = await exported(MAIN, {
      'refs.bib': BIB,
      '_part.qmd': 'Once.\n\n{{< include _part.qmd >}}\n',
    });
    expect(loop.paragraphs.filter((p) => p === 'Once.')).toHaveLength(1);
    expect(loop.report.map((entry) => entry.kind)).toContain('include');
  });
});

describe('the list of works cited in Word (#1363)', () => {
  it('stands where ::: {#refs} does, in the document’s style', async () => {
    const { paragraphs } = await exported(MAIN, { 'refs.bib': BIB, '_part.qmd': PART });
    const at = paragraphs.indexOf('References');
    expect(paragraphs.slice(at, at + 3)).toEqual([
      'References',
      'Knuth, Donald E. 1984. The TeXbook. Addison-Wesley.',
      'Lamport, Leslie. 1994. LaTeX: A Document Preparation System. Addison-Wesley.',
    ]);
  });

  it('writes titles in italics', async () => {
    const { xml } = await exported(MAIN, { 'refs.bib': BIB });
    const title = /<w:r>(?:(?!<\/w:r>).)*>The TeXbook<\/w:t><\/w:r>/s.exec(xml)?.[0] ?? '';
    expect(title).toContain('<w:i/>');
  });

  it('stands at the end under a heading when there is no ::: {#refs}, and not at all when suppressed', async () => {
    const plain = MAIN.replace('# References {#sec-refs}\n\n::: {#refs}\n:::\n', '');
    const end = await exported(plain, { 'refs.bib': BIB });
    expect(end.paragraphs.slice(-3)).toEqual([
      'References',
      'Knuth, Donald E. 1984. The TeXbook. Addison-Wesley.',
      'Lamport, Leslie. 1994. LaTeX: A Document Preparation System. Addison-Wesley.',
    ]);
    const titled = await exported(
      plain.replace(
        'bibliography: refs.bib',
        'bibliography: refs.bib\nreference-section-title: Works cited',
      ),
      { 'refs.bib': BIB },
    );
    expect(titled.paragraphs.at(-3)).toBe('Works cited');
    const none = await exported(
      MAIN.replace('bibliography: refs.bib', 'bibliography: refs.bib\nsuppress-bibliography: true'),
      { 'refs.bib': BIB },
    );
    expect(none.paragraphs.join('\n')).not.toContain('Addison-Wesley');
  });

  it('is not written without a bibliography read', async () => {
    const { paragraphs } = await exported(MAIN, {});
    expect(paragraphs.join('\n')).not.toContain('Addison-Wesley');
  });
});
