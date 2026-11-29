import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ReportEntry } from '../shared/report.ts';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';
import { isQuarto } from './quarto.ts';

// Quarto's syntax shown in code, or written in a comment, doesn't make a file Quarto (#1537): such a
// file exports as Markdown, with the carriers of a round trip and without the Quarto notice.

const fixture = (name: string) =>
  readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');

async function exported(text: string) {
  const report: ReportEntry[] = [];
  const parts = readParts(await exportDocx(text, { report }));
  const document = partText(parts, 'word/document.xml') ?? '';
  return {
    report: report.map((entry) => entry.kind),
    source: Object.keys(parts).includes('customXml/redlines-source.xml'),
    bookmarks: (document.match(/<w:bookmarkStart\b[^>]*w:name="_rl_/g) ?? []).length,
  };
}

describe('Quarto syntax in code or a comment (#1537)', () => {
  it('is not Quarto in a fence, a code span or an HTML comment', () => {
    for (const text of [
      '# Plain\n\n```text\n::: {.callout-tip}\nA tip.\n:::\n```\n',
      '- An item\n\n  ```text\n    ::: {.callout-tip}\n  A tip.\n    :::\n  ```\n',
      '~~~~\n::: {.columns}\n~~~~\n',
      '````markdown\n```{r}\nx <- 1\n```\n````\n',
      '```\n{{< include _part.qmd >}}\n```\n',
      '```\n# Methods {#sec-methods}\n```\n',
      'A heading such as `# Intro {#sec-intro}` has an id.\n',
      '---\nbibliography: refs.bib\n---\n\nA citation is written `[@knuth1984]`.\n',
      '<!--\n::: {.callout-note}\nNot yet.\n:::\n-->\n\nPlain.\n',
      'Plain.<!--del k3x9  See {#sec-gone}.-->\n',
    ]) {
      expect(isQuarto(text), text).toBe(false);
    }
  });

  it('is Quarto outside code, after a change’s markers and after a code block', () => {
    for (const text of [
      '```text\nCode.\n```\n\n::: {.callout-tip}\nA tip.\n:::\n',
      '<!--ins k3x9-->::: {.callout-tip}\nA tip.\n:::<!--/k3x9-->\n',
      '> ::: {.callout-note}\n> A note.\n> :::\n',
      '```{r}\nx <- 1\n```\n',
      '# Intro {#sec-intro}\n\nText with `code`.\n',
      '{{< include _part.qmd >}}\n',
      '---\nbibliography: refs.bib\n---\n\nAs shown [@knuth1984].\n',
    ]) {
      expect(isQuarto(text), text).toBe(true);
    }
  });

  it('exports a Markdown file that shows a callout fence with its carriers', async () => {
    const plain = await exported('# Plain\n\nA paragraph.\n');
    const fenced = await exported(
      '# Plain\n\nA paragraph.\n\n```text\n::: {.callout-tip}\nA tip.\n:::\n```\n',
    );
    expect(plain).toEqual({ report: [], source: true, bookmarks: 2 });
    expect(fenced).toMatchObject({ report: [], source: true });
    expect(fenced.bookmarks).toBeGreaterThan(plain.bookmarks);
  });

  it('exports build 23’s Markdown file with its carriers, and its Quarto file as Quarto', async () => {
    const md = await exported(fixture('build-23.md'));
    expect(md.report).not.toContain('quarto');
    expect(md.source).toBe(true);
    expect(md.bookmarks).toBeGreaterThan(50);

    const qmd = await exported(fixture('build-23.qmd'));
    expect(qmd.report).toContain('quarto');
    expect(qmd.source).toBe(false);
    expect(qmd.bookmarks).toBe(0);
  });
});
