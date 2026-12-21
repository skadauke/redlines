// A cross-reference whose target isn't in the file (#1709) is printed as Quarto prints it, and as the
// editor draws it: in bold, with a question mark before the label, `?@sec-methods`.

import { describe, expect, it } from 'vitest';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx, type ExportOptions } from './build.ts';
import { isQuarto } from './quarto.ts';

/** The runs of the document part: each run's text, and whether it is bold. */
async function runs(source: string, options: ExportOptions = {}) {
  const xml = partText(readParts(await exportDocx(source, options)), 'word/document.xml') ?? '';
  return [...xml.matchAll(/<w:r>([\s\S]*?)<\/w:r>/g)].map((run) => ({
    text: [...run[1]!.matchAll(/<w:t\b[^>]*>([^<]*)</g)].map((t) => t[1]).join(''),
    bold: /<w:b\/>/.test(run[1]!),
  }));
}

const text = (found: { text: string }[]) => found.map((run) => run.text).join('');
/** The text with its bold stretches between `**`, however many runs each is written in. */
const marked = (found: { text: string; bold: boolean }[]) =>
  found
    .map((run) => (run.bold ? `**${run.text}**` : run.text))
    .join('')
    .replaceAll('****', '');

/** A part of a document opened by itself: its references' targets are in the file that includes it. */
const PART =
  '## Results\n\nThese follow the method in @sec-methods and the sketch in @fig-sketch.\n';

describe('a cross-reference with no target in the file (#1709)', () => {
  it('is bold ?@label in a Quarto file that has targets of its own', async () => {
    const found = await runs('# Intro {#sec-intro}\n\nSee @sec-intro and @fig-sketch.\n');
    expect(text(found)).toContain(' and ?@fig-sketch.');
    expect(marked(found)).toContain('**?@fig-sketch**');
    expect(text(found)).not.toContain('Figure ?');
  });

  it('is bold ?@label in a part of a Quarto document, which has no other Quarto syntax', async () => {
    const found = await runs(PART, { dialect: 'pandoc' });
    expect(text(found)).toContain('the method in ?@sec-methods and the sketch in ?@fig-sketch.');
    expect(marked(found)).toContain('**?@sec-methods**');
    expect(marked(found)).toContain('**?@fig-sketch**');
  });

  it('stays as written in a Markdown file, where it is no reference', async () => {
    for (const options of [{}, { dialect: 'gfm' as const }]) {
      expect(text(await runs(PART, options))).toContain('the method in @sec-methods and');
    }
  });

  it('is no reference in an address, after a letter of any script, or escaped', async () => {
    const found = await runs(
      'See <https://x.org/@sec-x> and https://x.org/@fig-y, 中@sec-x, é@sec-x and \\@sec-x; @sec-z.\n',
      { dialect: 'pandoc' },
    );
    const all = marked(found);
    expect(all).toContain('https://x.org/@sec-x');
    expect(all).toContain('https://x.org/@fig-y');
    expect(all).toContain('中@sec-x, é@sec-x and @sec-x; **?@sec-z**.');
    expect(all).not.toContain('**?@sec-x**');
  });

  it('stays as written in code, in a part of a Quarto document', async () => {
    const found = await runs('A `@sec-methods` in code, and @sec-methods.\n', {
      dialect: 'pandoc',
    });
    expect(text(found)).toContain('@sec-methods in code, and ?@sec-methods.');
  });

  it('makes a Quarto document of a .qmd text only where it has a reference outside code', () => {
    expect(isQuarto(PART, 'pandoc')).toBe(true);
    expect(isQuarto(PART)).toBe(false);
    expect(isQuarto(PART, 'gfm')).toBe(false);
    expect(isQuarto('Text and `@sec-x` in code.\n', 'pandoc')).toBe(false);
    expect(isQuarto('An address, ada@sec-x.org.\n', 'pandoc')).toBe(false);
  });
});
