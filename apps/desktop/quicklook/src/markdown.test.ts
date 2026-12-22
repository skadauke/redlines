// @not-whole-tree: its '../up/…' paths are links in a test document; it reads nothing
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import {
  chunkEngine,
  chunkHeader,
  imageSources,
  localImagePath,
  markdownImages,
  markdownToHtml,
  withoutComments,
} from './markdown.ts';
import { ruleBody } from './theme.ts';

describe('markdownToHtml', () => {
  it('draws Markdown, with GitHub’s extensions', () => {
    const html = markdownToHtml(
      '# Title\n\nSome *emphasis*, **strong**, ~~struck~~ and `code`, with a [link](https://example.com).\n\n- [x] done\n- [ ] not\n\nwww.example.org\n',
    );
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<em>emphasis</em>');
    expect(html).toContain('<strong>strong</strong>');
    expect(html).toContain('<del>struck</del>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<a href="https://example.com">link</a>');
    expect(html).toContain(
      '<li class="rl-task"><input type="checkbox" disabled="" checked="" /> done</li>',
    );
    expect(html).toContain('<li class="rl-task"><input type="checkbox" disabled="" /> not</li>');
    expect(html).toContain('<a href="http://www.example.org">www.example.org</a>');
  });

  it('draws footnotes', () => {
    const html = markdownToHtml('Text.[^1]\n\n[^1]: The note.\n');
    expect(html).toContain('<sup><a href="#user-content-fn-1"');
    expect(html).toContain('<section data-footnotes');
  });

  describe('a table', () => {
    const html = markdownToHtml('| a | b |\n| :- | -: |\n| 1 | 2 |\n');

    it('sits in a box that scrolls', () => {
      expect(html).toMatch(/^<div class="rl-tbl-scroll"><table>[\s\S]*<\/table><\/div>\n?$/);
    });

    it('keeps the alignment of its columns', () => {
      expect(html).toContain('<th align="left">a</th>');
      expect(html).toContain('<td align="right">2</td>');
    });
  });

  describe('raw HTML, as GitHub draws it', () => {
    it('escapes the tags that GFM escapes', () => {
      const html = markdownToHtml(
        'A <script>alert(1)</script> and <iframe src="x"></iframe> <style>p{}</style> <textarea>t</textarea>.\n\n<title>x</title> <xmp>a</xmp> <noembed>n</noembed> <noframes>f</noframes> <plaintext>p\n',
      );
      expect(html).not.toMatch(
        /<(?:script|iframe|style|textarea|title|xmp|noembed|noframes|plaintext)/,
      );
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html).toContain('&lt;iframe src=&quot;x&quot;&gt;&lt;/iframe&gt;');
    });

    it('draws the inline tags on GitHub’s list', () => {
      const html = markdownToHtml(
        'H<sub>2</sub>O, <kbd>Esc</kbd>, <mark>marked</mark>, <ins>in</ins>, <abbr title="HyperText">HTML</abbr>, <q>q</q>, <small>s</small>, <ruby>漢<rt>kan</rt></ruby>, a<br>b, <b>bold</b> and <a href="https://example.com" title="T">link</a>.\n',
      );
      for (const part of [
        '<sub>2</sub>',
        '<kbd>Esc</kbd>',
        '<mark>marked</mark>',
        '<ins>in</ins>',
        '<abbr title="HyperText">HTML</abbr>',
        '<ruby>漢<rt>kan</rt></ruby>',
        'a<br />b',
        '<b>bold</b>',
        '<a href="https://example.com" title="T">link</a>',
      ]) {
        expect(html).toContain(part);
      }
    });

    it('drops a tag GitHub drops and keeps its text', () => {
      const html = markdownToHtml(
        '<u>under</u> <font color="red">red</font> <center>mid</center>\n',
      );
      expect(html).toBe('<p>under red mid</p>\n');
    });

    it('draws a chip where GitHub drops an element with nothing to show', () => {
      const html = markdownToHtml(
        '<video src="x.mp4" controls></video> <svg><path d="M0"/></svg>\n',
      );
      expect(html).toContain('<span class="rl-chip">video</span>');
      expect(html).toContain('<span class="rl-chip">svg</span>');
      expect(html).not.toMatch(/<video|<svg|<path/);
    });

    it('draws <div align> and other blocks, with Markdown after a blank line', () => {
      const html = markdownToHtml(
        '<div align="center">\n\n# Title\n\n**bold** text\n\n</div>\n\n<p align="right">right</p>\n',
      );
      expect(html).toContain('<div align="center">');
      expect(html).toContain('<h1>Title</h1>');
      expect(html).toContain('<strong>bold</strong>');
      expect(html).toContain('</div>');
      expect(html).toContain('<p align="right">right</p>');
    });

    it('does not read Markdown inside an HTML block without blank lines, as on GitHub', () => {
      const html = markdownToHtml('<div>\n**not bold**\n</div>\n');
      expect(html).toContain('**not bold**');
      expect(html).not.toContain('<strong>');
    });

    it('draws <details> closed unless it says open', () => {
      const html = markdownToHtml(
        '<details>\n<summary>More</summary>\n\nHidden *text*.\n\n</details>\n\n<details open>\n<summary>Open</summary>\n\nShown.\n\n</details>\n',
      );
      expect(html).toContain('<details>\n<summary>More</summary>');
      expect(html).toContain('<details open="">');
      expect(html).toContain('<em>text</em>');
      expect(html.match(/<details/g)).toHaveLength(2);
      expect(html.match(/<\/details>/g)).toHaveLength(2);
    });

    it('closes an unclosed <details> at the end, so that it folds the rest', () => {
      const html = markdownToHtml('<details>\n<summary>S</summary>\n\nBody\n');
      expect(html.endsWith('</details>')).toBe(true);
    });

    it('draws a table with attributes, scrolling in its box', () => {
      const html = markdownToHtml(
        '<table align="center">\n<tr><th colspan="2">h</th></tr>\n<tr><td>a</td><td rowspan="2">b</td></tr>\n</table>\n',
      );
      expect(html).toContain('<div class="rl-tbl-scroll"><table align="center">');
      expect(html).toContain('<th colspan="2">h</th>');
      expect(html).toContain('<td rowspan="2">b</td>');
      expect(html.match(/<div/g)).toHaveLength(html.match(/<\/div>/g)?.length ?? -1);
    });

    it('keeps a tag that is written over several lines', () => {
      const html = markdownToHtml('<div\n  align="center"\n>\n\ntext\n\n</div>\n');
      expect(html).toContain('align="center"');
      expect(html).toContain('<p>text</p>');
    });

    it('shows a tag that never ends as text', () => {
      expect(markdownToHtml('a <b onclick="x"\n')).not.toContain('<b');
      expect(markdownToHtml('1 < 2 and a <3\n')).toContain('1 &lt; 2 and a &lt;3');
    });

    it('keeps character references', () => {
      expect(markdownToHtml('<span>&copy; &amp; &lt;b&gt;</span>\n')).toMatch(
        /<span>(?:&copy;|©) &amp; &lt;b&gt;<\/span>/,
      );
    });

    it('balances what it draws', () => {
      const html = markdownToHtml('<b>a <i>b</b> c</i> </span> <div><div>x\n');
      expect(html.match(/<b>/g)).toHaveLength(html.match(/<\/b>/g)?.length ?? -1);
      expect(html.match(/<div>/g)).toHaveLength(html.match(/<\/div>/g)?.length ?? -1);
      expect(html).not.toContain('</span>');
    });

    describe('a hostile document', () => {
      const hostile = [
        '<a href="javascript:alert(1)" onclick="x()">js</a>',
        '<a href="java\nscript:alert(1)">split</a>',
        '<a href="data:text/html,x">data</a> <a href="file:///etc/passwd">file</a>',
        '<b onmouseover="x()" style="color:red" class="c" id="i" name="n">b</b>',
        '<img src="https://example.com/x.png" onerror="alert(1)">',
        '<img src="javascript:alert(1)" alt="j">',
        '<div style="background:url(http://x/y)">d</div>',
        '<details open ontoggle="x()"><summary>s</summary></details>',
        '<p align="center" onclick="x()">p</p> <table width="100%" onload="x()"></table>',
        '<link rel="stylesheet" href="http://x/y.css"> <object data="x"></object> <embed src="x"> <form action="x"><input></form>',
        '<picture><source srcset="https://example.com/a.png"><img src="https://example.com/a.png"></picture>',
        '<math><style>x</style></math> <svg onload="x()"></svg>',
      ].join('\n\n');

      it('draws nothing live', () => {
        const html = markdownToHtml(hostile);
        expect(html).not.toMatch(
          /<script|<iframe|<style|<link|<object|<embed|<form|<input|<source|<svg|<video/i,
        );
        expect(html).not.toMatch(/\son[a-z]+\s*=/i);
        expect(html).not.toMatch(/\s(?:style|id|name|srcset)=|\sclass="(?!rl-)/);
        expect(html).not.toMatch(/(?:javascript|data|file|vbscript):/i);
        expect(html).not.toContain('<img');
        expect(html).not.toContain('http://x');
      });

      it('still shows what the text said', () => {
        const html = markdownToHtml(hostile);
        for (const word of ['js', 'split', 'data', 'file', 'b', 'd']) expect(html).toContain(word);
      });
    });
  });

  describe('an <img> tag', () => {
    it('is its alt text, and no file is loaded', () => {
      const html = markdownToHtml('A <img src="https://example.com/x.png" alt="Remote"> b.\n');
      expect(html).toContain('<span class="rl-image">Remote</span>');
      expect(html).not.toContain('<img');
    });
  });

  describe('an <img> tag with a local file', () => {
    const loaded = new Map([
      ['pics/a b.png', 'img-0'],
      ['100%.png', 'img-1'],
    ]);

    it('is the picture, at its width and height', () => {
      const html = markdownToHtml(
        'A <img src="pics/a b.png" alt="Sized" width="120" height="80"> and <img src="pics/a b.png" width=50%>.\n',
        loaded,
      );
      expect(html).toContain(
        '<img class="rl-image" src="cid:img-0" alt="Sized" width="120" height="80">',
      );
      expect(html).toContain('<img class="rl-image" src="cid:img-0" alt="" width="50%">');
    });

    it('is drawn inside GitHub’s centered paragraph', () => {
      const html = markdownToHtml(
        '<p align="center">\n<img src="pics/a b.png" height="40">\n</p>\n',
        loaded,
      );
      expect(html).toContain('<p align="center">');
      expect(html).toContain('<img class="rl-image" src="cid:img-0" alt="" height="40">');
    });

    it('stands at the left with no alignment, and keeps the file’s own centering (#1866)', () => {
      // A dragged-in picture, as the editor writes it: a tag that places nothing.
      const plain = markdownToHtml('<img src="pics/a b.png" width="311">\n', loaded);
      expect(plain).toContain('<img class="rl-image" src="cid:img-0" alt="" width="311">');
      expect(plain).not.toContain('align');
      // The sheet reads `align` (document.css), since the page has no style attribute.
      const centered = markdownToHtml(
        '<img src="pics/a b.png" width="311" align="center">\n',
        loaded,
      );
      expect(centered).toMatch(/<img class="rl-image" src="cid:img-0"[^>]* align="center"/);
      const css = readFileSync(new URL('./document.css', import.meta.url), 'utf8');
      expect(ruleBody(css, "img[align='center']")).toMatch(/display: block;\s*margin-inline: auto/);
      expect(markdownToHtml('<img src="pics/a b.png" align="Right">\n', loaded)).toContain(
        '<img class="rl-image" src="cid:img-0" alt="" align="right">',
      );
      // Among words, and inside another element, a picture is in its line: nothing places it.
      for (const source of [
        'Words <img src="pics/a b.png" align="center"> more.\n',
        '<p><img src="pics/a b.png" align="center"></p>\n',
        '<img src="pics/a b.png" align="left">\n',
      ]) {
        expect(markdownToHtml(source, loaded)).not.toContain('align=');
      }
      // Nothing of the sheet centers a picture that says nothing.
      for (const selector of ['.rl-image', 'img.rl-image', 'figure']) {
        expect(ruleBody(css, selector)).not.toMatch(/text-align: center|margin[^;]*auto/);
      }
    });

    it('keeps a size that is a number, and no other', () => {
      const html = markdownToHtml(
        '<img src="pics/a b.png" width="9px" height="1e3"> <img src="pics/a b.png" width="12" height="calc(1px)">\n',
        loaded,
      );
      expect(html).toContain('src="cid:img-0" alt="">');
      expect(html).toContain('alt="" width="12">');
      expect(html).not.toMatch(/calc|9px|1e3/);
    });

    it('has a name with a % that starts no escape', () => {
      expect(markdownToHtml('<img src="100%.png" alt="p">\n', loaded)).toContain('src="cid:img-1"');
    });

    it('is its alt text when the host did not load the file, or for an address that is not a path', () => {
      const html = markdownToHtml(
        '<img src="other.png" alt="a" width="10"> <img src="https://example.com/x.png" alt="b"> <img src="javascript:x" alt="c">\n',
        loaded,
      );
      expect(html).not.toContain('<img');
      for (const alt of ['a', 'b', 'c'])
        expect(html).toContain(`<span class="rl-image">${alt}</span>`);
    });

    it('is asked of the host like any local image', () => {
      expect(
        markdownImages(
          '<img src="pics/a b.png"> <img src="https://example.com/x.png"> ![m](m.png)\n',
        ),
      ).toEqual(['pics/a b.png', 'm.png']);
    });
  });

  describe('addresses', () => {
    it('keeps no address that could run or load a script', () => {
      const html = markdownToHtml(
        '[a](javascript:alert(1)) [b](data:text/html,x) [c](vbscript:x) [d](file:///etc/passwd)',
      );
      expect(html).not.toMatch(/javascript:|data:|vbscript:|file:/);
    });
  });

  describe('an image', () => {
    it('is its alt text, and no file is loaded', () => {
      const html = markdownToHtml(
        'Before ![A red caret](https://example.com/icon.png "The icon") after.\n',
      );
      expect(html).toBe('<p>Before <span class="rl-image">A red caret</span> after.</p>\n');
    });

    it('is its alt text from a reference, a local path and a data URL too', () => {
      const html = markdownToHtml(
        '![one][r] ![two](./two.png) ![three](data:image/png;base64,AAAA)\n\n[r]: https://example.com/r.png\n',
      );
      expect(html).not.toContain('<img');
      expect(html).toContain('<span class="rl-image">one</span>');
      expect(html).toContain('<span class="rl-image">two</span>');
      expect(html).toContain('<span class="rl-image">three</span>');
    });

    it('escapes what its alt text holds', () => {
      const html = markdownToHtml('![a "quoted" <b>word</b> & more](x.png)\n');
      expect(html).not.toContain('<b>');
      expect(html).toContain('<span class="rl-image">a &quot;quoted&quot; word &amp; more</span>');
    });

    it('is the picture itself when the host loaded the file, and nothing else is', () => {
      const html = markdownToHtml(
        'A ![caret](icon.png "The icon") and ![other](other.png) and ![remote](https://example.com/icon.png).\n',
        new Map([
          ['icon.png', 'img-0'],
          ['https://example.com/icon.png', 'img-1'],
        ]),
      );
      expect(html).toBe(
        '<p>A <img class="rl-image" src="cid:img-0" alt="caret"> and <span class="rl-image">other</span> and <span class="rl-image">remote</span>.</p>\n',
      );
    });

    it('is the picture itself when the host decoded its data: address, and nothing else of that kind is', () => {
      const png = 'data:image/png;base64,iVBORw0KGgo=';
      const html = markdownToHtml(
        `A ![logo](${png}) and ![other](data:image/png;base64,AAAA) and ![page](data:text/html;base64,PGI+eDwvYj4=) and <img src="${png}" alt="tag" width="9">.\n`,
        new Map([
          [png, 'img-2'],
          ['data:text/html;base64,PGI+eDwvYj4=', 'img-3'],
        ]),
      );
      expect(html).toContain('<img class="rl-image" src="cid:img-2" alt="logo">');
      expect(html).toContain('<span class="rl-image">other</span>');
      // Named by the host, and no picture: a page of HTML is never drawn.
      expect(html).toContain('<span class="rl-image">page</span>');
      // An <img> tag with the same address is the same picture, at its width.
      expect(html).toContain('<img class="rl-image" src="cid:img-2" alt="tag" width="9">');
      expect(html).not.toMatch(/<img[^>]*src="(?!cid:)/);
      expect(html).not.toContain('data:');
    });

    it('is found where the address is a whole destination: a reference, in angle brackets, with a title', () => {
      const a = 'data:image/png;base64,AAAA';
      const b = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
      const c = 'data:image/jpeg;base64,/9j/4AAQ+SkZJRg==';
      const source = `![ref][r] ![angle](<${b}>) ![titled](${c} "The title")\n\n[r]: ${a}\n`;
      expect(markdownImages(source)).toEqual([a, b, c]);
      const html = markdownToHtml(
        source,
        new Map([
          [a, 'img-0'],
          [b, 'img-1'],
          [c, 'img-2'],
        ]),
      );
      expect(html).toContain('<img class="rl-image" src="cid:img-0" alt="ref">');
      expect(html).toContain('<img class="rl-image" src="cid:img-1" alt="angle">');
      expect(html).toContain('<img class="rl-image" src="cid:img-2" alt="titled">');
      expect(html).not.toContain('data:');
    });

    it('is no picture in code, which is shown as written, nor a link, which has no address', () => {
      const a = 'data:image/png;base64,AAAA';
      const source = [
        'Inline `![x](' + a + ')` code.',
        '',
        '```md',
        `![fenced](${a})`,
        '```',
        '',
        `    ![indented](${a})`,
        '',
        `A [link](${a}) and a plain ![kept](${a}).`,
        '',
      ].join('\n');
      expect(markdownImages(source)).toEqual([a]);
      const html = markdownToHtml(source, new Map([[a, 'img-0']]));
      expect(html).toContain(`<code>![x](${a})</code>`);
      expect(html).toContain(`<code class="language-md">![fenced](${a})\n</code>`);
      expect(html).toContain(`<code>![indented](${a})\n</code>`);
      expect(html).toContain('<a href="">link</a>');
      expect(html).toContain('<img class="rl-image" src="cid:img-0" alt="kept">');
    });

    it('is not confused by text that looks like what the preview puts in a document to find it', () => {
      const a = 'data:image/png;base64,AAAA';
      const source = `Text /rl-keep-0/${a} stays, and ![p](${a}).\n`;
      expect(markdownImages(source)).toEqual([a]);
      const html = markdownToHtml(source, new Map([[a, 'img-0']]));
      expect(html).toContain(`Text /rl-keep-0/${a} stays`);
      expect(html).toContain('<img class="rl-image" src="cid:img-0" alt="p">');
    });

    it('is a picture under a name that is a name, and its alt text is escaped', () => {
      const html = markdownToHtml(
        '![a "q" <b>](x.png) ![y](y.png) ![z](z.png)\n',
        new Map([
          ['x.png', 'img-0'],
          ['y.png', 'img" onerror="alert(1)'],
          ['z.png', ''],
        ]),
      );
      expect(html).toContain('<img class="rl-image" src="cid:img-0" alt="a &quot;q&quot; ">');
      expect(html).not.toContain('onerror');
      expect(html).toContain('<span class="rl-image">y</span>');
      expect(html).toContain('<span class="rl-image">z</span>');
    });

    it('can be a link’s text', () => {
      const html = markdownToHtml('[![alt](x.png)](https://example.com)\n');
      expect(html).toBe(
        '<p><a href="https://example.com"><span class="rl-image">alt</span></a></p>\n',
      );
    });
  });

  describe('an HTML comment', () => {
    it('is not shown', () => {
      expect(markdownToHtml('One <!-- hidden --> two.\n')).toBe('<p>One  two.</p>\n');
      expect(markdownToHtml('<!-- a note -->\n\nText.\n')).not.toContain('note');
    });

    it('is not shown over several lines', () => {
      const html = markdownToHtml('Before.\n\n<!--\na note\nover lines\n-->\n\nAfter.\n');
      expect(html).not.toMatch(/note|lines|--/);
      expect(html).toContain('<p>Before.</p>');
      expect(html).toContain('<p>After.</p>');
    });

    it('is not shown among Redlines’ markers', () => {
      const html = markdownToHtml(
        'We will ship the <!--ins k3x9-->new <!--/k3x9-->importer.<!--del w2rf  Old.-->\n',
      );
      expect(html).toBe('<p>We will ship the new importer.</p>\n');
    });

    it('leaves the text after it on its line', () => {
      expect(markdownToHtml('<!-- note --> after\n')).toContain('after');
    });

    it('is code in code', () => {
      const html = markdownToHtml(
        '```html\n<!-- not a comment -->\n```\n\nA `<!-- span -->` here.\n',
      );
      expect(html).toContain('&lt;!-- not a comment --&gt;');
      expect(html).toContain('<code>&lt;!-- span --&gt;</code>');
    });
  });

  describe('a fenced chunk of R Markdown or Quarto', () => {
    const chunk = (info: string) => markdownToHtml(`\`\`\`${info}\ncode()\n\`\`\`\n`);

    it('keeps what its braces hold as a line over its code', () => {
      expect(chunk('{r setup, include=FALSE}')).toBe(
        '<pre><code class="language-r" data-chunk="r setup, include=FALSE">code()\n</code></pre>\n',
      );
      expect(chunk('{r, echo=FALSE}')).toContain('class="language-r" data-chunk="r, echo=FALSE"');
      expect(chunk('{r}')).toContain('class="language-r" data-chunk="r"');
      expect(chunk('{python}')).toContain('class="language-python" data-chunk="python"');
      expect(chunk('{{r}}')).toContain('class="language-r" data-chunk="r"');
    });

    it('escapes it', () => {
      expect(chunk('{r label="a<b", x=\'&\'}')).toContain(
        'data-chunk="r label=&quot;a&lt;b&quot;, x=\'&amp;\'"',
      );
    });

    it('shows Pandoc’s attributes as the line, with no language', () => {
      expect(chunk('{.python .numberLines}')).toBe(
        '<pre><code data-chunk=".python .numberLines">code()\n</code></pre>\n',
      );
    });

    it('leaves other fences as they were', () => {
      expect(chunk('js')).toBe('<pre><code class="language-js">code()\n</code></pre>\n');
      expect(chunk('')).toBe('<pre><code>code()\n</code></pre>\n');
      expect(chunk('js title="a.js"')).toBe(
        '<pre><code class="language-js">code()\n</code></pre>\n',
      );
    });

    it('gives only the opening fence a header, and each chunk its own', () => {
      const html = markdownToHtml('```{r a}\n1\n```\n\n```\nplain\n```\n\n```{r b}\n2\n```\n');
      expect(html.match(/data-chunk=/g)).toHaveLength(2);
      expect(html).toContain('data-chunk="r a"');
      expect(html).toContain('data-chunk="r b"');
    });

    it('keeps a tilde fence and a longer one', () => {
      expect(markdownToHtml('~~~{r x}\n1\n~~~\n')).toContain('data-chunk="r x"');
      expect(markdownToHtml('````{r y}\n```\n````\n')).toContain('data-chunk="r y"');
    });
  });
});

describe('chunkEngine', () => {
  it('names the engine of a chunk', () => {
    expect(chunkEngine('{r')).toBe('r');
    expect(chunkEngine('{r,')).toBe('r');
    expect(chunkEngine('{r}')).toBe('r');
    expect(chunkEngine('{ python }')).toBe('python');
    expect(chunkEngine('{{bash}}')).toBe('bash');
    expect(chunkEngine('{c++}')).toBe('c++');
  });

  it('names none for what is not a chunk', () => {
    expect(chunkEngine('js')).toBeNull();
    expect(chunkEngine('{.python}')).toBeNull();
    expect(chunkEngine('{}')).toBeNull();
  });
});

describe('chunkHeader', () => {
  it('is the info string without its braces', () => {
    expect(chunkHeader('{r setup, include=FALSE}')).toBe('r setup, include=FALSE');
    expect(chunkHeader('{r}')).toBe('r');
    expect(chunkHeader('{{r}} ')).toBe('r');
    expect(chunkHeader('{ python }')).toBe('python');
  });
});

describe('withoutComments', () => {
  it('takes comments out, and says whether one is open', () => {
    expect(withoutComments('a<!-- b -->c', false)).toEqual({ text: 'ac', inside: false });
    expect(withoutComments('a<!-- b', false)).toEqual({ text: 'a', inside: true });
    expect(withoutComments(' c --> d', true)).toEqual({ text: ' d', inside: false });
    expect(withoutComments('still inside', true)).toEqual({ text: '', inside: true });
    expect(withoutComments('<!--a--><!--b-->x<!--c', false)).toEqual({ text: 'x', inside: true });
    expect(withoutComments('', false)).toEqual({ text: '', inside: false });
  });
});

describe('a list item', () => {
  it('says whether it starts with a task’s box', () => {
    const html = markdownToHtml('- [x] done\n- [ ] not\n- plain\n');
    expect(html).toContain(
      '<li class="rl-task"><input type="checkbox" disabled="" checked="" /> done</li>',
    );
    expect(html).toContain('<li class="rl-task"><input type="checkbox" disabled="" /> not</li>');
    expect(html).toContain('<li>plain</li>');
  });

  it('says whether it is in a loose list', () => {
    const html = markdownToHtml('- one\n\n- two\n\n- [x] three\n');
    expect(html).toContain('<li class="rl-loose">\n<p>one</p>');
    expect(html).toContain(
      '<li class="rl-loose rl-task">\n<p><input type="checkbox" disabled="" checked="" /> three</p>',
    );
    expect(markdownToHtml('- one\n- two\n')).not.toContain('rl-loose');
  });

  it('is never made by the text of a document', () => {
    expect(markdownToHtml('A <li><input type="checkbox"> here\n')).not.toContain('rl-task');
  });
});

describe('markdownToHtml, where the text has nothing of what it changes', () => {
  // What micromark makes of text with no table, task, image, comment or braced fence is what the
  // preview makes of it, byte for byte, but for the class of a loose item: its handlers repeat
  // micromark's, and the fences' were once a count short, which put a blank line at the end of every
  // fence in a list or a quote.
  const inputs = [
    '# A title\n\nA paragraph with *emphasis*, **strength** and `code`.\n',
    '```js\ncode\n```\n',
    '```\nno language\n```\n\nafter\n',
    '~~~ts\nlet x = 1;\n~~~\n',
    '````md\n```\nnested\n```\n````\n',
    '```js\nnever closed\n',
    '- item\n\n  ```js\n  code\n  ```\n',
    '- item\n  ```js\n  code\n  ```\n- next\n',
    '- item\n  ```js\n  never closed\n',
    '> quoted\n>\n> ```js\n> code\n> ```\n',
    '> ```js\n> never closed\n',
    '1. one\n   ```\n   code\n   ```\n2. two\n',
    '    indented code\n\nafter\n',
    'A line  \nwith a hard break and a\\\nbackslash one.\n',
    '> a quote\n> over two lines\n\n---\n\n- a\n- b\n  - c\n',
    'Raw <script>x</script> is text.\n\n<style>\nblock\n</style>\n',
    '[a link](https://example.com "title") and <https://example.org> and https://example.net\n',
    'Setext\n======\n\nSetext two\n----------\n',
    '~~struck~~ text and a footnote.[^1]\n\n[^1]: The note.\n',
    '',
    '\n\n',
  ];

  it.each(inputs)('draws %j as micromark does', (source) => {
    expect(markdownToHtml(source).replaceAll(' class="rl-loose"', '')).toBe(
      micromark(source, { extensions: [gfm()], htmlExtensions: [gfmHtml()] }),
    );
  });
});

describe('localImagePath', () => {
  it('is the path the document wrote, undone from the HTML and from the percent-encoding', () => {
    expect(localImagePath('images/one.png')).toBe('images/one.png');
    expect(localImagePath('my%20pics/two%20.jpg')).toBe('my pics/two .jpg');
    expect(localImagePath('a&amp;b.png')).toBe('a&b.png');
    expect(localImagePath('../up/a.png')).toBe('../up/a.png');
    expect(localImagePath('/abs/a.png')).toBe('/abs/a.png');
    expect(localImagePath('caf%C3%A9.png')).toBe('café.png');
  });

  it('leaves out a query and a fragment, which are no part of a file’s name', () => {
    expect(localImagePath('a.png?raw=1')).toBe('a.png');
    expect(localImagePath('a.png#frag')).toBe('a.png');
  });

  it('is nothing for an address that is not a path', () => {
    for (const src of [
      'https://example.com/a.png',
      'http://x/a.png',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd',
      '//host/a.png',
      'C:/x/a.png',
      'javascript:alert(1)',
      '',
      '#only-a-fragment',
      '%ZZ.png',
      'a%00b.png',
    ]) {
      expect(localImagePath(src), src).toBeNull();
    }
  });
});

describe('imageSources', () => {
  it('lists the local images of the HTML, in order, each once', () => {
    const html =
      '<p><img src="a.png" alt="" /> <img src="https://x/b.png" alt="" /> <img src="a.png" alt="" title="t" /> <img src="c%20d.png" alt="x" /></p>';
    expect(imageSources(html)).toEqual(['a.png', 'c d.png']);
  });

  it('lists a picture embedded as a data: address with them, whole, and each once', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const html = [
      '<img src="a.png" alt="" />',
      `<img src="${png}" alt="" />`,
      `<img src="${png}" alt="again" />`,
      '<img src="data:text/html;base64,PGI+" alt="" />',
      '<img src="data:image/gif,GIF89a" alt="" />',
      '<img src="b.png" alt="" />',
    ].join(' ');
    expect(imageSources(html)).toEqual(['a.png', png, 'b.png']);
  });

  it('is no more than a preview asks about, the pictures embedded included', () => {
    const html = Array.from({ length: 80 }, (_, n) => `<img src="n${n}.png" alt="" />`).join('');
    expect(imageSources(html)).toHaveLength(40);
    const mixed = Array.from(
      { length: 80 },
      (_, n) =>
        `<img src="${n % 2 ? `data:image/png;base64,AAA${n % 10}` : `n${n}.png`}" alt="" />`,
    ).join('');
    expect(imageSources(mixed)).toHaveLength(40);
  });
});
