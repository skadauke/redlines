// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { WORD_LOOK } from '@redlines/word/look';
import { DEFAULT_FONTS } from './copy-html.ts';
import { documentHtml, documentText } from './document-html.ts';
import { pageFormulas } from './document-math.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace, email: ada@example.org}',
  '  bo: {name: Bo Chen, email: bo@example.org}',
  'marks:',
  '  k3x9: {by: ada, at: 2026-10-13T22:30Z}',
  '  p7qd: {by: ada, at: 2026-10-13T22:31Z}',
  '  w2rf: {by: bo, at: 2026-10-13T22:35Z}',
  'comments:',
  '  c8d2:',
  '    by: bo',
  '    at: 2026-10-13T22:40Z',
  '    text: |-',
  '      Who signs off on the security review?',
  '-->',
].join('\n');

const marked = [
  '# Launch plan',
  '',
  'We will ship the <!--ins k3x9-->new <!--/k3x9-->importer in <!--sub p7qd March-->April<!--/p7qd-->, after the <!--cmt c8d2-->security review<!--/c8d2-->.<!--del w2rf  The old exporter stays as it is.-->',
  '',
  LEDGER,
  '',
].join('\n');

describe('documentHtml', () => {
  it('draws the text as it reads now: insertions plain, deletions gone, no marks or comments', () => {
    const html = documentHtml(marked);
    expect(html).toContain('<h1');
    expect(html).toContain('We will ship the new importer in April, after the security review.');
    expect(html).not.toContain('exporter');
    expect(html).not.toMatch(/<!--|version: 1|c8d2|k3x9|Who signs off|Bo Chen|ada@example/);
  });

  it('draws the Original as it was: insertions gone, deletions and replaced text back', () => {
    const html = documentHtml(marked, 'original');
    expect(html).toContain('We will ship the importer in March, after the security review.');
    expect(html).toContain('The old exporter stays as it is.');
    expect(html).not.toMatch(/<!--|version: 1|c8d2|Who signs off/);
  });

  it('leaves out YAML front matter', () => {
    const html = documentHtml('---\ntitle: Secret\ntags: [a]\n---\n\n# Hello\n');
    expect(html).toContain('Hello');
    expect(html).not.toMatch(/Secret|title:/);
    expect(documentText('---\na: 1\n---\nText\n')).toBe('\nText\n');
  });

  it('leaves out an ordinary comment block', () => {
    const html = documentHtml('One\n\n<!-- a note to self -->\n\nTwo\n');
    expect(html).not.toContain('note to self');
    expect(html).toContain('Two');
  });

  it('draws tables, code, task items, footnotes and alerts', () => {
    const html = documentHtml(
      [
        '| a | b |',
        '| - | - |',
        '| 1 | 2 |',
        '',
        '```js',
        'const x = 1;',
        '```',
        '',
        '- [x] done',
        '- [ ] todo',
        '',
        'A claim[^1].',
        '',
        '[^1]: The source of it.',
        '',
        '> [!NOTE] Mind this',
        '',
      ].join('\n'),
    );
    expect(html).toContain('<table>');
    expect(html).toContain('<pre');
    expect(html).toContain('<li class="rl-task">☑ done</li>');
    expect(html).toContain('A claim<sup>1</sup>.');
    expect(html).toContain('<p class="rl-footnote"><sup>1</sup> The source of it.</p>');
    expect(html).toContain('rl-callout-note');
    expect(html).toContain('Mind this');
    expect(html).not.toContain('[!NOTE]');
  });

  it('draws emoji and the images the host resolves, and the alt text of the rest', () => {
    const html = documentHtml(
      '![Chart](pics/a%20b.png) ![Gone](missing.png) ![Web](https://example.org/x.png) :tent:',
      'clean',
      {
        emoji: (name) => (name === 'tent' ? '⛺' : undefined),
        resolveImage: (path) => (path === 'pics/a b.png' ? 'asset://a.png' : null),
      },
    );
    expect(html).toContain('<img src="asset://a.png" alt="Chart">');
    expect(html).toContain('https://example.org/x.png');
    expect(html).toContain('Gone');
    expect(html).not.toContain('missing.png');
    expect(html).toContain('⛺');
  });

  it('draws an HTML block sanitized, never live', () => {
    const html = documentHtml('<p align="center">Hi <script>alert(1)</script><b>there</b></p>\n');
    expect(html).toContain('class="rl-html"');
    expect(html).toContain('<b>there</b>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onclick');
  });

  it('keeps an image inside an HTML block, as the host resolves it', () => {
    const html = documentHtml(
      '<p align="center"><img src="a.png" alt="Pic" width="120"></p>\n',
      'clean',
      {
        resolveImage: (path) => `asset://${path}`,
      },
    );
    expect(html).toContain('<img src="asset://a.png" alt="Pic" width="120">');
  });

  it('leaves a picture with no alignment at the left, and says where the file places one (#1866)', () => {
    const page = (source: string) =>
      documentHtml(source, 'clean', { resolveImage: (path) => `asset://${path}` });
    // No alignment: a paragraph that says nothing, which the page's sheet starts at the left.
    expect(page('<img src="a.png" width="311">\n')).toContain(
      '<p><img src="asset://a.png" alt="" width="311"></p>',
    );
    expect(page('![A](a.png)\n')).toContain('<p><img src="asset://a.png" alt="A"></p>');
    expect(page('<img src="a.png" align="left">\n')).toContain('<p><img src="asset://a.png"');
    // The file's own centering, and its right.
    expect(page('<img src="a.png" width="311" align="center">\n')).toContain(
      '<p style="text-align:center"><img src="asset://a.png" alt="" width="311"></p>',
    );
    expect(page('<img src="a.png" align="Right">\n')).toContain(
      '<p style="text-align:right"><img src="asset://a.png" alt=""></p>',
    );
    // A picture among words is in its line, whatever its tag says.
    expect(page('Words <img src="a.png" align="center"> more.\n')).not.toContain('text-align');
  });

  it('places a copied picture for Word and Docs as the file does (#1866)', () => {
    // As a selection is copied (`tracked/clipboard.ts`): for a program that pastes, a clip.
    const copy = (source: string) =>
      documentHtml(source, 'clean', {
        office: true,
        clip: true,
        resolveImage: (path) => `asset://${path}`,
      });
    expect(copy('<img src="a.png" width="311">\n')).not.toContain('text-align');
    expect(copy('![A](a.png)\n')).not.toContain('text-align');
    expect(copy('<img src="a.png" width="311" align="center">\n')).toMatch(
      /<p style="[^"]*;text-align:center"><img src="asset:\/\/a\.png" alt="" width="311">/,
    );
    expect(copy('<img src="a.png" align="right">\n')).toMatch(/<p style="[^"]*;text-align:right">/);
    // The paragraph a README centers its logo in: the picture, centered, and none of the tags as text.
    const logo = copy('<p align="center">\n  <img src="a.png" alt="Logo" width="120">\n</p>\n');
    expect(logo).toMatch(
      /<p style="[^"]*;text-align:center"><img src="asset:\/\/a\.png" alt="Logo" width="120">/,
    );
    expect(logo).not.toContain('&lt;');
    // Any other HTML block is as it was.
    expect(copy('<p align="center">Words <img src="a.png"></p>\n')).toContain('&lt;p align');
  });

  it('keeps a link as a link and its words as its text', () => {
    expect(documentHtml('See [the docs](https://example.org/d).')).toContain(
      '<a href="https://example.org/d">the docs</a>',
    );
  });
});

describe('documentHtml for Word and Google Docs (office)', () => {
  const md = [
    '~~gone~~ `code` text',
    '',
    '> quoted',
    '',
    '| A | B |',
    '| :- | -: |',
    '| 1 | 2 |',
    '',
    '```ts',
    'let x = 1;',
    '```',
    '',
    '![pic](data:image/png;base64,AAAA)',
    '',
  ].join('\n');

  it('writes <s>, a code color, bordered cells with widths, a quote that reads without its rule', () => {
    const html = documentHtml(md, 'clean', { office: true });
    expect(html).toContain('<s>gone</s>');
    expect(html).not.toContain('<del>');
    expect(html).toMatch(/<code style="[^"]*background:#f2f2f2;color:#24292f/);
    expect(html).toMatch(
      /<td style="[^"]*border:0\.5pt solid #999999[^"]*width:50%[^"]*text-align:left"/,
    );
    expect(html).toMatch(/<th style="[^"]*border:0\.5pt solid[^"]*background:#f2f2f2/);
    expect(html).toMatch(/<blockquote style="padding:0 0 0 8pt;border-left:1\.5pt solid #bbbbbb/);
    expect(html).toContain('<code class="language-ts">');
    expect(html).toContain('src="data:image/png;base64,AAAA"');
  });

  it('leaves print and the page as they were', () => {
    const html = documentHtml(md);
    expect(html).toContain('<del>gone</del>');
    expect(html).toContain('<blockquote>');
    expect(html).not.toContain('border:1px');
  });

  it('embeds an image through the host and shows held ones as alt text', () => {
    const embed = (u: string) => (u.startsWith('https:') ? 'data:image/png;base64,ZZ' : null);
    const remote = '![r](https://example.org/a.png) ![h](https://example.org/h.png)';
    const html = documentHtml(remote, 'clean', {
      office: true,
      embedImage: embed,
      altOnly: (h) => h.endsWith('h.png'),
    });
    expect(html).toContain('<img src="data:image/png;base64,ZZ" alt="r">');
    expect(html).not.toContain('h.png');
  });
});

describe('documentHtml of a selection (clip)', () => {
  it('keeps a selection that starts with a rule, and leaves alerts as text', () => {
    const html = documentHtml('---\nsome words\n---\n\n> [!NOTE]\n> hi', 'clean', {
      office: true,
      clip: true,
    });
    expect(html).toContain('<hr>');
    expect(html).toContain('some words');
    expect(html).not.toContain('rl-callout');
  });

  it('draws a task item as its box with no bullet, a paragraph that no list draws a bullet for', () => {
    const html = documentHtml('- [x] done\n- [ ] open', 'clean', { office: true, clip: true });
    expect(html).not.toContain('<li');
    expect(html).toContain('<p style="margin:0 0 0 0.5in">☑ done</p>');
    expect(html).toContain('☐ open');
  });
});

describe('picture sizes for Word and Docs', () => {
  const png = (width: number, height: number) => {
    const bytes = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    bytes.writeUInt32BE(13, 8);
    bytes.write('IHDR', 12);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return `data:image/png;base64,${bytes.toString('base64')}`;
  };

  it('gives a picture its natural size, kept inside the column with its aspect', () => {
    const small = documentHtml(`![a](${png(16, 8)})`, 'clean', { office: true });
    expect(small).toContain('width="16" height="8"');
    const wide = documentHtml(`![a](${png(1248, 624)})`, 'clean', { office: true });
    expect(wide).toContain('width="624" height="312"');
  });

  it('takes the width set in the document, with the aspect of the file', () => {
    const html = documentHtml(`<img src="${png(400, 200)}" alt="a" width="100">`, 'clean', {
      office: true,
    });
    expect(html).toContain('width="100" height="50"');
  });

  it('leaves print as it was', () => {
    expect(documentHtml(`![a](${png(16, 8)})`)).not.toContain('height=');
  });
});

describe('JPEG sizes', () => {
  const jpeg = (exif: number[]) => {
    const sof = [0xff, 0xc0, 0, 17, 8, 0, 50, 0, 100, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
    return `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xff, ...exif, ...sof, 0, 0, 0]).toString('base64')}`;
  };

  it('reads a size past a fill byte', () => {
    expect(documentHtml(`![a](${jpeg([])})`, 'clean', { office: true })).toContain(
      'width="100" height="50"',
    );
  });

  it('gives only the width to a picture that EXIF turns', () => {
    // APP1, length 28, "Exif\0\0", little-endian TIFF, IFD at 8, one entry: orientation 6.
    const exif = [
      0xff, 0xe1, 0, 28, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1,
      3, 0, 1, 0, 0, 0, 6, 0, 0, 0,
    ];
    const html = documentHtml(`![a](${jpeg(exif)})`, 'clean', { office: true });
    expect(html).not.toContain('height=');
  });
});

describe('a copy for Word (#1181)', () => {
  const office = (md: string) => documentHtml(md, 'clean', { office: true, clip: true });

  it('is in Arial, like the export, and keeps a face the theme chose', () => {
    const calibri = documentHtml('Some text', 'clean', {
      office: true,
      clip: true,
      fonts: DEFAULT_FONTS,
    });
    expect(calibri).toMatch(/^<div data-redlines style="font-family:Arial,/);
    const georgia = documentHtml('Some text', 'clean', {
      office: true,
      clip: true,
      fonts: { body: 'Georgia, Gelasio, serif', heading: 'Georgia, Gelasio, serif', mono: 'mono' },
    });
    expect(georgia).toContain('font-family:Georgia, Gelasio, serif');
    expect(georgia).not.toContain('Arial');
    // The page and the other targets still have Calibri.
    expect(documentHtml('Some text', 'clean', { clip: true, fonts: DEFAULT_FONTS })).toContain(
      'Calibri',
    );
  });

  it('keeps a checklist item apart from the bullet list above it', () => {
    const html = office(
      '- First item\n  - Nested item\n- [ ] A checklist item\n- [x] Done\n- Last\n',
    );
    // Two bullet lists, and the checklist between them is no item of either.
    expect(html).toMatch(
      /<ul[^>]*><li[^>]*>First item<ul[^>]*><li[^>]*>Nested item<\/li><\/ul><\/li><\/ul><div data-rl-tasks><p[^>]*>☐ A checklist item<\/p><p[^>]*>☑ Done<\/p><\/div><ul[^>]*><li[^>]*>Last<\/li><\/ul>/,
    );
  });

  it('has a table at the text width of a new document, 6.5 in', () => {
    const html = office('| a | b |\n| - | - |\n| 1 | 2 |\n');
    expect(html).toMatch(/<table width="624" style="[^"]*width:6\.5in/);
    expect(documentHtml('| a |\n| - |\n| 1 |\n')).not.toContain('6.5in');
  });

  it('shades a code block gray', () => {
    const html = office('```js\nlet a = 1;\n```\n');
    expect(html).toMatch(
      /<pre style="[^"]*border:solid #f2f2f2 \.5pt;padding:[^;]*;background:#f2f2f2/,
    );
  });

  it('gives each paragraph of a quote the Word "Quote" style', () => {
    const html = office('> One\n>\n> Two\n');
    expect(html).toContain(
      '<p class="MsoQuote" style="mso-style-name:Quote;margin:0 0 6pt">One</p>',
    );
    expect(html).toContain(
      '<p class="MsoQuote" style="mso-style-name:Quote;margin:0 0 6pt">Two</p>',
    );
    expect(html).toContain('<blockquote');
    expect(documentHtml('> One\n')).not.toContain('MsoQuote');
  });
});

describe('the space of a copy for Word, the export’s (#1361)', () => {
  const office = (md: string) => documentHtml(md, 'clean', { office: true, clip: true });
  const COPY_OUT = [
    '## Copy out',
    '',
    'The **bold** word.',
    '',
    '- First item',
    '  - Nested item',
    '- [ ] A checklist item',
    '',
    '| Left | Right |',
    '| :--- | ---: |',
    '| a | b |',
    '',
    '> A quote, and a line of code under it.',
    '',
    '```js',
    'const total = items.length;',
    '```',
    '',
    'After.',
  ].join('\n');
  const gap = `${WORD_LOOK.gap}pt`;

  it('gives the text the export’s size and line height, and every block the space after it', () => {
    const html = office(COPY_OUT);
    expect(html).toMatch(
      new RegExp(`^<div data-redlines style="[^"]*font-size:${WORD_LOOK.size}pt;line-height:115%`),
    );
    expect(html).toContain(
      `font-size:${WORD_LOOK.headings[1]}pt;color:#222222;margin:${WORD_LOOK.headingBefore[1]}pt 0 ${gap}">Copy out</h2>`,
    );
    expect(html).toContain(`<p style="margin:0 0 ${gap}">The <strong>bold</strong> word.</p>`);
    expect(html).toContain(`<p style="margin:0 0 ${gap}">After.</p>`);
  });

  it('keeps a list’s items together, with the space after its last line, before a table', () => {
    const html = office(COPY_OUT);
    expect(html).toContain(
      '<ul style="margin-top:0;margin-bottom:0"><li style="margin:0 0 0">First item<ul style="margin-top:0;margin-bottom:0"><li style="margin:0 0 0">Nested',
    );
    // The checklist item is the list's last line: the table under it has room above it.
    expect(html).toContain(`<p style="margin:0 0 ${gap} 0.5in">☐ A checklist item</p></div><table`);
  });

  it('gives the block after a table the space a table has none of', () => {
    const html = office(COPY_OUT);
    expect(html).toMatch(new RegExp(`</table><blockquote style="[^"]*margin:${gap} 0 0 26\\.5pt"`));
    // A heading keeps its own, which is more.
    expect(office('| a |\n| - |\n| 1 |\n\n## Next')).toContain(
      `margin:${WORD_LOOK.headingBefore[1]}pt 0 ${gap}">Next</h2>`,
    );
  });

  it('pads a table’s cells and shades its header row', () => {
    const html = office(COPY_OUT);
    const padding = `padding:${WORD_LOOK.table.padY}pt ${WORD_LOOK.table.padX}pt`;
    expect(html).toMatch(new RegExp(`<th style="[^"]*${padding};[^"]*background:#f2f2f2`));
    expect(html).toMatch(new RegExp(`<td style="[^"]*${padding};`));
  });

  it('gives code room inside its shading, in a box of its own color, and the space after it', () => {
    const html = office(COPY_OUT);
    const box = `border:solid #f2f2f2 .5pt;padding:${WORD_LOOK.code.padY}pt ${WORD_LOOK.code.padX}pt;background:#f2f2f2`;
    // One element carries all of it (#1588): WebKit rewrites the HTML a page puts on the clipboard,
    // keeping the CSS it knows and dropping `mso-element`, so a wrapper's box was none in Word, and
    // the space after it with it.
    expect(html).toMatch(
      new RegExp(
        `<pre style="[^"]*${box.replace(/[.#]/g, '\\$&')};[^"]*margin:0 0 ${gap}"><code class="language-js">const total`,
      ),
    );
    expect(html).not.toContain('para-border-div');
    expect(html).not.toContain('<div style');
    // At the text's size, as the export's code is: Word's own `pre` is smaller.
    expect(html).toMatch(new RegExp(`<pre style="[^"]*font-size:${WORD_LOOK.size}pt;`));
  });

  it('keeps a quoted list’s items together, and two lists side by side apart, as the export', () => {
    const quoted = office('> - One\n> - Two\n');
    expect(quoted).toContain('<li style="margin:0 0 0">One</li>');
    expect(quoted).toContain(`<li style="margin:0 0 ${gap}">Two</li>`);
    const lists = office('- a\n- b\n\n1. c\n2. d\n\n- [ ] e\n');
    expect(lists).toContain('<li style="margin:0 0 0">a</li>');
    expect(lists).toContain(`<li style="margin:0 0 ${gap}">b</li>`);
    expect(lists).toContain('<li style="margin:0 0 0">c</li>');
    expect(lists).toContain(`<li style="margin:0 0 ${gap}">d</li>`);
    expect(lists).toContain(`<p style="margin:0 0 ${gap} 0.5in">☐ e</p>`);
  });

  it('leaves the page’s HTML without the space', () => {
    const html = documentHtml(COPY_OUT, 'clean', { clip: true });
    expect(html).not.toContain('margin:');
    expect(html).not.toContain('font-size');
  });
});

describe('a page’s formulas and inline HTML, as the Clean view draws them (#1536)', () => {
  /** An engine that writes what it was asked, as MathML. */
  const math = {
    renderToString: (tex: string, options?: { displayMode?: boolean }) =>
      `<math${options?.displayMode ? ' display="block"' : ''}><mi>${tex}</mi></math>`,
  };
  const page = (source: string) => documentHtml(source, 'clean', { formulas: pageFormulas(math) });

  it('draws an inline formula and a display as the editor does, in its boxes', () => {
    const html = page(
      'The formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:\n\n$$ E = mc^2 $$\n',
    );
    expect(html).toContain(
      '<span class="rl-math" role="math" aria-label="a^2 + b^2 = c^2"><span class="rl-math-formula"><math><mi>a^2 + b^2 = c^2</mi></math></span></span>',
    );
    expect(html).toContain(
      '<p><span class="rl-math rl-math-display rl-math-block" role="math" aria-label="E = mc^2"><span class="rl-math-formula"><math display="block"><mi>E = mc^2</mi></math>',
    );
    expect(html).not.toContain('$');
  });

  it('draws a display across lines and one in a line, and numbers a labelled one', () => {
    const html = page('$$\nx = 1\n$$\n\nSee $$ y $$ here.\n\n$$ m = 2 $$ {#eq-mass}\n');
    expect(html).toContain('rl-math-block" role="math" aria-label="x = 1"');
    expect(html).toContain('See <span class="rl-math rl-math-display" role="math" aria-label="y">');
    expect(html).toContain('<span class="rl-math-number">(1)</span>');
    expect(html).not.toContain('eq-mass');
  });

  it('never reads TeX as Markdown, and leaves what is no formula as text', () => {
    const html = page(
      'Both $a_1 * b_1$ and $x_*$ here, `$code$`, and \\$z$.\n\nIt costs $5 and $6.',
    );
    expect(html).not.toContain('<em>');
    expect(html).toContain('aria-label="a_1 * b_1"');
    expect(html).toContain('<code style="font-family:var(--rl-font-mono)">$code$</code>');
    expect(html).toContain('costs $5 and $6');
    expect(html.match(/rl-math-formula/g)).toHaveLength(2);
    // Without an engine, a formula is its source as written, and still no Markdown.
    const plain = documentHtml('Both $a_1 * b_1$ here.', 'clean', {
      formulas: pageFormulas(null),
    });
    expect(plain).toContain('Both $a_1 * b_1$ here.');
  });

  it('writes a formula in an image’s alt text as its source', () => {
    const html = page('![The plot of $x^2$](https://example.com/p.png)');
    expect(html).toContain('alt="The plot of $x^2$"');
  });

  it('draws a line break, a key and the words of an unknown tag (Build 23, Copy out)', () => {
    const html = page(
      'A line that breaks here<br>and goes on, a <x>made-up tag</x> around two words, and the key <kbd>Esc</kbd>.',
    );
    expect(html).toContain(
      '<p>A line that breaks here<br>and goes on, a made-up tag around two words, and the key <kbd>Esc</kbd>.</p>',
    );
  });

  it('keeps the attributes the editor keeps, and no other', () => {
    const html = page(
      '<abbr title="Hyper Text" onclick="x()">HTML</abbr>, <mark class="a">**hot**</mark>, <a href="javascript:alert(1)">no</a>, <a href="https://example.com/">yes</a>, a<wbr>b, <u>under</u> and <video src="v.mp4"></video>.',
    );
    expect(html).toContain('<abbr title="Hyper Text">HTML</abbr>');
    expect(html).toContain('<mark><strong>hot</strong></mark>');
    expect(html).toContain('<a>no</a>');
    expect(html).toContain('<a href="https://example.com/">yes</a>');
    expect(html).toContain('a<wbr>b');
    expect(html).toContain(' under and <span class="rl-html-chip">video</span>.');
    expect(html).not.toMatch(/onclick|class="a"|javascript/);
  });

  it('writes a copy for Word’s inline HTML as the export does, and a formula as its source with no engine (#1588)', () => {
    const copy = documentHtml(
      'A <kbd>Esc</kbd> and a<br>b, $a_1 * b_1$, and <x>words</x>.\n\n| a<br>b |\n| - |\n| c |\n',
      'clean',
      { clip: true, office: true },
    );
    // It was text, until Build 23's paste into Word showed `<br>` and `<kbd>` as written.
    expect(copy).toContain('A Esc and a<br>b,');
    expect(copy).toContain('$a_1 * b_1$, and words.');
    expect(copy).toMatch(/a<br>b<\/th>/);
    expect(copy).not.toContain('&lt;');
  });
});

describe('inline HTML in a copy for Word (#1588)', () => {
  const word = (source: string) => documentHtml(source, 'clean', { office: true, clip: true });

  it('writes a line break as one, and a key and an unknown tag as their words, as the export does', () => {
    const html = word(
      'A line that breaks here<br>and goes on, a <x>made-up tag</x> around two words, and the key <kbd>Esc</kbd>.',
    );
    expect(html).toContain(
      'A line that breaks here<br>and goes on, a made-up tag around two words, and the key Esc.</p>',
    );
    expect(html).not.toMatch(/&lt;|kbd/);
  });

  it('keeps the tags the export draws (a link, bold and italic) and drops the rest with their tags', () => {
    const html = word(
      '<b>Bold</b>, <i>it</i>, <a href="https://example.com/">a link</a>, <mark>marked</mark>, <u>under</u>, <span>span</span>, <small>s</small> and <abbr title="x">A</abbr>.',
    );
    expect(html).toContain('<b>Bold</b>, <i>it</i>, <a href="https://example.com/">a link</a>, ');
    expect(html).toContain('marked, under, span, s and A.</p>');
    expect(html).not.toMatch(/<(?:mark|u|span|small|abbr)\b/);
  });

  it('writes a void tag with no text of its own as nothing, and a hint to break as nothing', () => {
    const html = word('One<wbr>two and <video src="a.mp4"></video>three.');
    expect(html).toContain('>Onetwo and three.</p>');
    expect(html).not.toContain('&lt;');
  });

  it('leaves a copy that is not for Word as it was: the tags are text', () => {
    const html = documentHtml('A<br>b and <kbd>Esc</kbd>.', 'clean', { clip: true });
    expect(html).toContain('A&lt;br&gt;b and &lt;kbd&gt;Esc&lt;/kbd&gt;.');
  });
});

describe('formulas in a copy for Word (#1588)', () => {
  /** An engine that writes what it was asked, as Temml does: a `class` and a `style` on a display. */
  const math = {
    renderToString: (tex: string, options?: { displayMode?: boolean }) =>
      options?.displayMode
        ? `<math display="block" class="tml-display" style="display:block math;"><mrow><mi class="tml-sml-pad">${tex}</mi></mrow><mtable><mtr><mtd class="tml-right" style="padding-left:0em;">x</mtd></mtr></mtable></math>`
        : `<math><mrow><mi>${tex}</mi></mrow></math>`,
  };
  const MATHML = 'xmlns="http://www.w3.org/1998/Math/MathML"';
  const word = (source: string, formulas = pageFormulas(math, true)) =>
    documentHtml(source, 'clean', { office: true, clip: true, formulas });

  it('writes a formula as MathML in its own namespace, which Word reads as an equation', () => {
    const html = word(
      'The formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:\n\n$$ E = mc^2 $$\n',
    );
    expect(html).toContain(
      `The formula <math ${MATHML}><mrow><mi>a^2 + b^2 = c^2</mi></mrow></math> sits in the line`,
    );
    // A display is a block of its own, with none of the engine's own class or style.
    expect(html).toMatch(
      new RegExp(
        `<p style="[^"]*"><math ${MATHML} display="block"><mrow><mi>E = mc\\^2</mi></mrow><mtable><mtr><mtd>x</mtd></mtr></mtable></math></p>`,
      ),
    );
    expect(html).toContain('<mtd>x</mtd>');
    expect(html).not.toMatch(/\$|rl-math|tml-|class=|style="[^"]*(?:padding|display:block math)/);
  });

  it('never reads TeX as Markdown, and numbers none', () => {
    const html = word('Both $a_1 * b_1$ here.\n\n$$ m = 2 $$ {#eq-mass}\n');
    expect(html).not.toContain('<em>');
    expect(html).toContain('<mi>a_1 * b_1</mi>');
    expect(html).not.toContain('(1)');
    expect(html).not.toContain('eq-mass');
  });

  it('leaves a formula as its source where there is no engine, or the engine failed', () => {
    expect(word('Both $a_1 * b_1$ here.', pageFormulas(null, true))).toContain(
      'Both $a_1 * b_1$ here.',
    );
    const failing = {
      renderToString: () => '<math><merror><mtext>Bad</mtext></merror></math>',
    };
    expect(word('A $\\bad$ one.', pageFormulas(failing, true))).toContain('A $\\bad$ one.');
  });

  it('leaves the page’s formulas as they were, in their boxes', () => {
    const html = documentHtml('A $x$ here.', 'clean', { formulas: pageFormulas(math) });
    expect(html).toContain('rl-math');
    expect(html).not.toContain('xmlns=');
  });
});
