// Math in the preview of a Quarto file (#1216): formulas are typeset as MathML, and dollar signs that
// are not math, and code, are left as they are.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { putMath, takeMath } from './math.ts';
import { renderPreview } from './render.ts';

/** The lines both readers hold (packages/format/src/fixtures/math-lines.json), the same for both. */
const LINES = (
  JSON.parse(
    readFileSync(
      new URL('../../../../packages/format/src/fixtures/math-lines.json', import.meta.url),
      'utf8',
    ),
  ) as { cases: { text: string; tex: string[] }[] }
).cases;

describe('the lines Quick Look and the editor read alike (#1965)', () => {
  it.each(LINES.map((line) => [line.text, line.tex] as const))('%j holds %j', (text, tex) => {
    const html = renderPreview(`${text}\n`, 'a.md');
    expect(html.match(/<math\b/g)?.length ?? 0).toBe(tex.length);
  });
});

const FIXTURE = readFileSync(new URL('../fixtures/math.qmd', import.meta.url), 'utf8');
const MARKDOWN = readFileSync(new URL('../fixtures/math.md', import.meta.url), 'utf8');
const bodyOf = (html: string) => html.slice(html.indexOf('<body'));
const textOf = (html: string) =>
  bodyOf(html)
    .replace(/<math[\s\S]*?<\/math>/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&');

describe('formulas taken out of the text', () => {
  it('reads inline math and displays, with the labels', () => {
    const { text, formulas } = takeMath(
      'Mass $m$ and $$ E = mc^2 $$ {#eq-mass} and\n\n$$\nx_1\n+ y\n$$ {#eq-two}\n',
    );
    expect(formulas).toMatchObject([
      { tex: 'm', display: false },
      { tex: 'E = mc^2', display: true, label: 'eq-mass' },
      { tex: 'x_1\n+ y', display: true, label: 'eq-two' },
    ]);
    // Words that nothing reads as markup stand in, so no emphasis is made of `_` or `*`.
    expect(text).not.toContain('$');
    expect(text).not.toContain('x_1');
    expect(text).toMatch(/Mass RLMATHQX[a-j]+XQ and RLMATHQX[a-j]+XQ and/);
  });

  it('leaves money, escaped dollars, code and a fence as text', () => {
    const source = [
      'It costs $5 and $6, \\$x\\$ and `$c$`, and a $ lone one.',
      '',
      '```r',
      'x <- "$a$ and $$b$$"',
      '```',
    ].join('\n');
    expect(takeMath(source)).toMatchObject({ text: source, formulas: [] });
  });

  it('puts a formula back as MathML, with the number of its equation', () => {
    const taken = takeMath('$$ a^2 $$ {#eq-sq}');
    const html = putMath(`<p>${taken.text}</p>`, taken, new Map([['eq-sq', 'Equation 3']]));
    expect(html).toContain('<math');
    expect(html).toContain('class="rl-math rl-math-display"');
    expect(html).toContain('<span class="rl-math-number">(3)</span>');
    expect(html).not.toContain('RLMATHQX');
  });
});

describe('the preview of a .md file with math (#1855)', () => {
  const page = renderPreview(MARKDOWN, 'math.md');
  const body = bodyOf(page);

  it('typesets its formulas as the app draws them', () => {
    expect(body.match(/<math/g)?.length).toBe(4);
    expect(body).toContain('<span class="rl-math">');
    expect(body).toContain('class="rl-math rl-math-display"');
    expect(body).toContain('<msqrt>');
    expect(body).toContain('<mfrac>');
  });

  it('leaves a price, a code span and a code block as they are written', () => {
    const text = textOf(page);
    expect(text).not.toContain('$$');
    expect(text).not.toContain('$a^2');
    expect(text).not.toContain('RLMATHQX');
    expect(text).toContain('It costs $5 and $6 here');
    expect(text).toContain('$x$ is code');
    expect(text).toContain('$HOME and $PATH');
  });

  it('numbers a labelled display, as the app does in any file', () => {
    const html = renderPreview('$$ E = mc^2 $$ {#eq-mass}\n', 'label.md');
    expect(bodyOf(html)).toContain('<span class="rl-math-number">(1)</span>');
    expect(textOf(html)).not.toContain('{#eq-');
  });
});

/**
 * Ordinary prose with dollars in it, addresses that hold some, and code, in a Markdown file: no
 * formula at all. Kept here, not in fixtures/, which the raw-markup check reads: its dollars are
 * what that check looks for, on purpose.
 */
const PROSE = [
  '# Budget notes',
  '',
  'The lunch cost $5 and the taxi $12, so $17 in all; the hotel was US$90 or $95 with breakfast.',
  '',
  'A search link: [prices](https://example.com/find?q=$item&max=$limit), the page https://example.com/a$b/c$d itself, and <https://example.com/x$y$z>.',
  '',
  '<div class="note">A note in HTML: $x^2$ stays as it is written.</div>',
  '',
  'Set the path in a shell:',
  '',
  '    export PATH=$HOME/bin:$PATH',
  '    echo $x^2$ and $$y$$',
  '',
  '- A list item, then a line in it:',
  '',
  '      $ echo $SHELL',
  '',
  '```sh',
  'echo "$HOME and $PATH"',
  '```',
  '',
  'And `$a^2$` is code too.',
  '',
].join('\n');

describe('the preview of a .md file of prose with dollars, addresses and code (#1855)', () => {
  const page = renderPreview(PROSE, 'prose-dollars.md');
  const body = bodyOf(page);

  it('typesets no formula at all', () => {
    expect(body).not.toContain('<math');
    expect(body).not.toContain('rl-math');
    expect(body).not.toContain('RLMATHQX');
  });

  it('keeps an address with dollars whole, in its link and in its text', () => {
    expect(body).toContain('href="https://example.com/find?q=$item&amp;max=$limit"');
    expect(body).toContain('href="https://example.com/a$b/c$d"');
    expect(body).toContain('>https://example.com/a$b/c$d</a>');
    expect(body).toContain('href="https://example.com/x$y$z"');
  });

  it('leaves code, indented or fenced, and HTML as they are written', () => {
    const text = textOf(page);
    expect(text).toContain('export PATH=$HOME/bin:$PATH');
    expect(text).toContain('echo $x^2$ and $$y$$');
    expect(text).toContain('$ echo $SHELL');
    expect(text).toContain('A note in HTML: $x^2$ stays');
    expect(text).toContain('$HOME and $PATH');
  });

  it('typesets no formula in an address or in code in a Quarto file either', () => {
    const qmd = bodyOf(
      renderPreview('[l](https://x.com/a$b/c$d) and $x$.\n\n    code $y$ here\n', 'a.qmd'),
    );
    expect(qmd).toContain('href="https://x.com/a$b/c$d"');
    expect(qmd).toContain('code $y$ here');
    expect(qmd.match(/<math/g)).toHaveLength(1);
  });
});

describe('the preview of a .qmd file with math', () => {
  const page = renderPreview(FIXTURE, 'math.qmd');
  const body = bodyOf(page);

  it('typesets inline and display formulas as MathML', () => {
    expect(body.match(/<math/g)?.length).toBe(4);
    expect(body).toContain('<span class="rl-math">');
    expect(body).toContain('class="rl-math rl-math-display"');
    expect(body).toContain('<msup>');
    expect(body).toContain('<mfrac>');
  });

  it('shows no dollar signs that are math, no braces of a label and no stand-in word', () => {
    const text = textOf(page);
    expect(text).not.toContain('$$');
    expect(text).not.toContain('{#eq-');
    expect(text).not.toContain('RLMATHQX');
    expect(text).toContain('It costs $5 and $6 here');
    expect(text).toContain('`$x$` is code'.replace(/`/g, ''));
  });

  it('numbers the displays and names them in the references', () => {
    expect(body).toContain('<span class="rl-math-number">(1)</span>');
    expect(body).toContain('<span class="rl-math-number">(2)</span>');
    expect(body).toContain('<span class="rl-xref">Equation 1</span>');
  });

  it('draws a formula that Temml can’t read as its source, and no script', () => {
    const html = renderPreview('A $\\notacommand{x}$ here.\n', 'bad.qmd');
    expect(bodyOf(html)).toContain('notacommand');
    expect(bodyOf(html)).not.toContain('<script');
  });

  it('draws a formula that Temml can’t parse as its source, not an error', () => {
    for (const name of ['bad.qmd', 'bad.md']) {
      const html = renderPreview('A $\\frac{a$ here, and\n\n$$ \\begin{ $$\n', name);
      expect(textOf(html)).toContain('A $\\frac{a$ here');
      expect(textOf(html)).toContain('$$ \\begin{ $$');
      expect(bodyOf(html)).not.toContain('ParseError');
    }
  });

  it('reads a display across lines in a file with CRLF line ends', () => {
    const { formulas } = takeMath('Intro\r\n\r\n$$\r\nx_1\r\n$$ {#eq-c}\r\n');
    expect(formulas).toMatchObject([{ tex: 'x_1', display: true, label: 'eq-c' }]);
    const html = renderPreview('Intro\r\n\r\n$$\r\nx_1\r\n$$ {#eq-c}\r\n', 'crlf.qmd');
    expect(bodyOf(html)).toContain('class="rl-math rl-math-display"');
    expect(textOf(html)).not.toContain('$$');
    // A lone CR ends a line too.
    expect(takeMath('A\r$$\rx\r$$\r').formulas).toHaveLength(1);
  });

  it('never takes a stand-in word that the text itself holds for a formula', () => {
    const own = 'The word RLMATHQXaXQ is the text’s own, and so is RLMATHQXQaXQ. Also $x$ here.';
    const html = renderPreview(own, 'own.qmd');
    expect(textOf(html)).toContain('RLMATHQXaXQ is the text’s own');
    expect(textOf(html)).toContain('RLMATHQXQaXQ');
    expect(bodyOf(html).match(/<math/g)).toHaveLength(1);
  });

  it('writes no live address, whatever a formula asks for (Temml’s trust stays off)', () => {
    const tex = [
      '$\\href{javascript:alert(1)}{x}$',
      '$\\url{https://example.com}$',
      '$\\href{https://example.com}{y}$',
      '$\\includegraphics{a.png}$',
      '$\\htmlId{a}{x}$',
      '$\\style{color:red}{x}$',
    ].join(' and ');
    const body = bodyOf(renderPreview(`${tex}\n`, 'trust.qmd'));
    expect(body).not.toMatch(/href\s*=/i);
    expect(body).not.toMatch(/\ssrc\s*=/i);
    expect(body).not.toMatch(/<(?:a|img|script|iframe)\b/i);
    // A command Temml may not trust is no formula it draws: the text as it was written shows.
    expect(textOf(body)).toContain('$\\href{javascript:alert(1)}{x}$');
  });
});
