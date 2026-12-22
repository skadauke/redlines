// @whole-tree: reads src-tauri's pdf.rs
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('print.css', () => {
  const css = readFileSync(new URL('./print.css', import.meta.url), 'utf8');
  const print = css.slice(css.indexOf('@media print'));

  it('shows the container on paper only, and nothing else of the window', () => {
    expect(css).toMatch(/^#rl-print\s*\{\s*display: none;/m);
    expect(print).toMatch(/body > :not\(#rl-print\)\s*\{\s*display: none !important;/);
    expect(print).toMatch(/#rl-print\s*\{\s*display: block;/);
  });

  it('prints black on white at 11 pt, whatever the theme', () => {
    expect(print).toMatch(/background: #ffffff !important/);
    expect(print).toContain('color-scheme: light');
    expect(print).toContain('font-size: 14.67px');
    // The theme's face, not a dark theme's colors.
    expect(print).toContain('font-family: var(--rl-font-body');
    expect(print).not.toMatch(/var\(--rl-(?:ink|page|tint|rule)/);
  });

  it('keeps headings with what follows, rows and images whole, and wraps code and tables', () => {
    expect(print).toMatch(/h6\s*\{[^}]*break-after: avoid/);
    expect(print).toMatch(/#rl-print tr\s*\{\s*display: flex;\s*break-inside: avoid/);
    expect(print).toMatch(/#rl-print img\s*\{[^}]*max-width: 100%/);
    expect(print).toMatch(/#rl-print pre\s*\{[^}]*white-space: pre-wrap/);
    expect(print).toMatch(/#rl-print tbody\s*\{[^}]*width: 100%/);
  });

  it('has a margin of one inch on every page, in the page rule and in the PDF export', () => {
    expect(css).toMatch(/^@page\s*\{\s*margin: 1in;\s*\}/m);
    // The page rule is outside `@media print`, where an @page rule is not allowed.
    expect(css.indexOf('@page')).toBeLessThan(css.indexOf('@media print'));
    const rust = readFileSync(new URL('../src-tauri/src/pdf.rs', import.meta.url), 'utf8');
    expect(rust).toContain('const PAGE_MARGIN: f64 = 72.0;');
  });

  it('keeps a short code block and a picture whole, and splits a long block with its box on each page', () => {
    expect(print).toMatch(/#rl-print pre\s*\{[^}]*break-inside: avoid/);
    expect(print).toMatch(/#rl-print pre\.rl-long\s*\{[^}]*break-inside: auto/);
    expect(print).toMatch(/pre\.rl-long\s*\{[^}]*box-decoration-break: clone/);
    expect(print).toMatch(/#rl-print p:has\(> img:only-child\)\s*\{[^}]*break-inside: avoid/);
  });

  it('prints a picture with no alignment at the left, and a centered one in the middle (#1866)', () => {
    // A picture is a block on the page: its margins place it, and auto margins center it.
    const alone = print.match(/#rl-print p > img:only-child\s*\{[^}]*\}/)?.[0] ?? '';
    expect(alone).toContain('margin: 0.2em 0;');
    expect(alone).not.toContain('auto');
    expect(print).toMatch(
      /#rl-print p\[style\*='text-align:center'\] > img:only-child\s*\{\s*margin: 0\.2em auto;/,
    );
    expect(print).toMatch(
      /#rl-print p\[style\*='text-align:right'\] > img:only-child\s*\{\s*margin: 0\.2em 0 0\.2em auto;/,
    );
    // `<p align="center"><img …></p>`, drawn as HTML, is centered too.
    expect(print).toMatch(
      /#rl-print \.rl-html \[align='center'\] img\s*\{\s*margin-left: auto;\s*margin-right: auto;/,
    );
  });

  it('lets a list item break as a paragraph does, and keeps only a short one whole', () => {
    // #1383: `li { break-inside: avoid }` moved an item with a long nested list to the next page.
    const item = print.match(/#rl-print li\s*\{[^}]*\}/)?.[0] ?? '';
    expect(item).not.toContain('break-inside');
    expect(print).toMatch(
      /#rl-print li\.rl-whole,\s*#rl-print blockquote\.rl-whole\s*\{[^}]*break-inside: avoid/,
    );
    // A quote is kept whole the same way, never by itself: a quote holding a list left the gap too.
    const quote = print.match(/#rl-print blockquote\s*\{[^}]*\}/)?.[0] ?? '';
    expect(quote).not.toContain('break-inside');
  });

  it('ends at the last block, with no margin after it', () => {
    // #1385
    expect(print).toMatch(/#rl-print \[data-redlines\] > :last-child\s*\{\s*margin-bottom: 0;/);
  });

  it('draws the columns of a Quarto file as the cells of a table, and stacks them on a narrow page', () => {
    // #1484: WebKit keeps a flex row whole and clips it where it is taller than a page; a table's
    // cell is split where its text runs over.
    expect(print).toMatch(
      /#rl-print \.rl-columns\s*\{[^}]*display: table;[^}]*table-layout: fixed;[^}]*width: 100%/,
    );
    expect(print).toMatch(/#rl-print \.rl-column\s*\{[^}]*display: table-cell/);
    expect(print).not.toMatch(/\.rl-columns[^{]*\{[^}]*display: flex/);
    const narrow = print.slice(print.indexOf('@media print and (max-width: 420px)'));
    expect(narrow).toMatch(/#rl-print \.rl-column\s*\{[^}]*display: block/s);
    expect(narrow).toContain('width: auto !important');
  });

  it('prints a table’s caption near its table, and the works cited with a hanging indent', () => {
    expect(print).toMatch(/#rl-print table \+ \.rl-table-caption\s*\{[^}]*break-before: avoid/);
    expect(print).toMatch(
      /#rl-print \.rl-ref\s*\{[^}]*text-indent: -1\.5em[^}]*break-inside: avoid/,
    );
  });

  it('prints no ligatures, so that the PDF’s text reads as written', () => {
    // #1386: "after" was copied out of the PDF as "a8er".
    expect(print).toMatch(/#rl-print\s*\{[^}]*font-variant-ligatures: none;/);
  });
});
