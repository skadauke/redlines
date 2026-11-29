// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fillPrintPage,
  imagesLoaded,
  fitTableColumns,
  keepHeadingsWithNext,
  splitLongCode,
  SHORT_CODE_LINES,
  keepShortItems,
  SHORT_ITEM_CHARS,
  dropTrailingBlanks,
  PRINT_ID,
  plainPageHtml,
  printContainer,
  printPage,
  printTitle,
} from './print.ts';

const immediately = (callback: () => void) => callback();

afterEach(() => document.body.replaceChildren());

describe('the print container', () => {
  it('is made once, as the last child of the body', () => {
    document.body.append(document.createElement('main'));
    const container = printContainer();
    document.body.append(document.createElement('footer'));
    expect(container.id).toBe(PRINT_ID);
    expect(printContainer()).toBe(container);
    expect(document.querySelectorAll(`#${PRINT_ID}`)).toHaveLength(1);
  });

  it('holds the page until it is released', async () => {
    const release = await fillPrintPage('<p>Hello</p>');
    expect(printContainer().innerHTML).toBe('<p>Hello</p>');
    release();
    expect(printContainer().innerHTML).toBe('');
  });

  it('lets an older page’s release leave a newer page alone', async () => {
    const first = await fillPrintPage('<p>One</p>');
    const second = await fillPrintPage('<p>Two</p>');
    first();
    expect(printContainer().innerHTML).toBe('<p>Two</p>');
    second();
    expect(printContainer().innerHTML).toBe('');
  });

  it('waits for images, and gives up on a slow one', async () => {
    vi.useFakeTimers();
    try {
      const root = document.createElement('div');
      root.innerHTML = '<img src="a.png"><img src="b.png">';
      const [a, b] = Array.from(root.querySelectorAll('img'));
      let done = false;
      void imagesLoaded(root, 1000).then(() => (done = true));
      Object.defineProperty(a, 'complete', { value: false });
      Object.defineProperty(b, 'complete', { value: false });
      await vi.advanceTimersByTimeAsync(1500);
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws a text file as it is, escaped', () => {
    expect(plainPageHtml('a < b && c')).toBe(
      '<div data-redlines><pre><code>a &lt; b &amp;&amp; c</code></pre></div>',
    );
  });
});

describe('the printed page’s title', () => {
  it('is the document’s name without its extension, or Untitled', () => {
    expect(printTitle('redlines-feedback.md')).toBe('redlines-feedback');
    expect(printTitle('Build 22.qmd')).toBe('Build 22');
    expect(printTitle('notes.v2.md')).toBe('notes.v2');
    expect(printTitle('README')).toBe('README');
    expect(printTitle('.md')).toBe('.md');
    expect(printTitle('Untitled')).toBe('Untitled');
    expect(printTitle('')).toBe('Untitled');
    expect(printTitle(null)).toBe('Untitled');
  });

  it('follows the document while the page is printed, and is the page’s own again after', async () => {
    // #1384: a print took the page's title, "Redlines", so Save as PDF proposed Redlines.pdf.
    document.title = 'Redlines';
    const release = await fillPrintPage('<p>Hello</p>', document, 'redlines-feedback');
    expect(document.title).toBe('redlines-feedback');
    release();
    expect(document.title).toBe('Redlines');
  });

  it('is the page’s own again after prints that overlap, whichever lets go first', async () => {
    document.title = 'Redlines';
    const first = await fillPrintPage('<p>One</p>', document, 'one');
    const second = await fillPrintPage('<p>Two</p>', document, 'two');
    expect(document.title).toBe('two');
    first();
    expect(document.title).toBe('two');
    second();
    expect(document.title).toBe('Redlines');
    // A page filled with no title leaves the title alone.
    const plain = await fillPrintPage('<p>Three</p>');
    expect(document.title).toBe('Redlines');
    plain();
    expect(document.title).toBe('Redlines');
  });
});

describe('fitTableColumns', () => {
  it('gives each column one share in every row, wide enough for its longest short word', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<table><thead><tr><th>Name</th><th>About</th></tr></thead><tbody>' +
      '<tr><td>Row 39</td><td>' +
      'a long sentence of words '.repeat(6) +
      '</td></tr>' +
      '<tr><td>Row 4</td><td>short</td></tr></tbody></table>';
    fitTableColumns(root);
    const grow = (cell: Element) => Number((cell as HTMLElement).style.flexGrow);
    const cells = Array.from(root.querySelectorAll('tr')).map((row) => Array.from(row.children));
    for (const column of [0, 1]) {
      expect(new Set(cells.map((row) => grow(row[column]!))).size).toBe(1);
    }
    expect(grow(cells[0]![0]!)).toBeGreaterThanOrEqual(6);
    expect(grow(cells[0]![1]!)).toBeGreaterThan(grow(cells[0]![0]!) * 3);
  });
});

describe('keepHeadingsWithNext', () => {
  const page = (html: string) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    keepHeadingsWithNext(root);
    return root;
  };

  it('puts a heading and the paragraph after it in one box', () => {
    const root = page('<p>a</p><h2>H</h2><p>b</p><p>c</p>');
    expect(root.innerHTML).toBe('<p>a</p><div class="rl-keep"><h2>H</h2><p>b</p></div><p>c</p>');
  });

  it('gives a table’s head and first row to the box, and the rest to a table of its own', () => {
    const root = page(
      '<h2>T</h2><table><thead><tr><th>h</th></tr></thead><tbody><tr><td>1</td></tr><tr><td>2</td></tr></tbody></table>',
    );
    const box = root.querySelector('.rl-keep');
    expect(box?.querySelectorAll('tr')).toHaveLength(2);
    expect(root.querySelectorAll('table')).toHaveLength(2);
    expect(root.querySelectorAll('tr')).toHaveLength(3);
  });

  it('leaves a heading at the end, or before a list or a long code block, as it is', () => {
    expect(page('<p>a</p><h2>B</h2>').innerHTML).toBe('<p>a</p><h2>B</h2>');
    expect(page('<h2>B</h2><ul><li>x</li></ul>').innerHTML).toBe('<h2>B</h2><ul><li>x</li></ul>');
    // A long block would leave a gap in a box.
    expect(page('<h2>B</h2><pre class="rl-long">x</pre>').innerHTML).toBe(
      '<h2>B</h2><pre class="rl-long">x</pre>',
    );
  });

  it('keeps a heading with a short code block or a picture whole', () => {
    expect(page('<h2>B</h2><pre>x</pre>').innerHTML).toBe(
      '<div class="rl-keep"><h2>B</h2><pre>x</pre></div>',
    );
    expect(page('<h2>B</h2><p><img src="a.png"></p>').innerHTML).toBe(
      '<div class="rl-keep"><h2>B</h2><p><img src="a.png"></p></div>',
    );
  });

  it('keeps a chain of headings with what follows the last', () => {
    const root = page('<h1>A</h1><h2>B</h2><h3>C</h3><p>text</p><p>more</p>');
    const outer = root.querySelector('.rl-keep');
    expect(outer?.firstElementChild?.tagName).toBe('H1');
    expect(outer?.querySelectorAll('h1, h2, h3, p')).toHaveLength(4);
    expect(root.children).toHaveLength(2);
  });
});

describe('splitLongCode', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n');
  const pre = (n: number) => {
    const root = document.createElement('div');
    root.innerHTML = `<pre><code>${lines(n)}\n</code></pre>`;
    splitLongCode(root);
    return root.querySelector('pre')!;
  };

  it('marks a block of more than the short length, and no other', () => {
    expect(pre(SHORT_CODE_LINES).classList.contains('rl-long')).toBe(false);
    expect(pre(SHORT_CODE_LINES + 1).classList.contains('rl-long')).toBe(true);
  });

  it('is done before a page is filled, so that a heading is not boxed with a long block', async () => {
    const release = await fillPrintPage(`<h2>H</h2><pre>${lines(60)}</pre>`);
    expect(printContainer().querySelector('.rl-keep')).toBeNull();
    release();
  });
});

describe('keepShortItems', () => {
  const marked = (html: string) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    keepShortItems(root);
    return Array.from(root.querySelectorAll('li')).map((li) => li.classList.contains('rl-whole'));
  };

  it('keeps a short item whole, and lets an item that holds a list break', () => {
    // #1383: the top-level item with a nested list moved whole to the next page.
    const nested = Array.from({ length: 60 }, (_, i) => `<li>Note ${i}</li>`).join('');
    expect(marked(`<ul><li>3 chat and ask<ul>${nested}</ul></li><li>4 Quarto</li></ul>`)).toEqual([
      false,
      ...Array.from({ length: 60 }, () => true),
      true,
    ]);
    expect(marked('<ol><li><p>Short</p><ol><li>One</li></ol></li></ol>')).toEqual([false, true]);
  });

  it('keeps a short quote whole, and lets a quote that holds a list break', () => {
    const items = Array.from({ length: 27 }, (_, i) => `<li>Item ${i}</li>`).join('');
    const root = document.createElement('div');
    root.innerHTML = `<blockquote><p>Short.</p></blockquote><blockquote><ul>${items}</ul></blockquote>`;
    keepShortItems(root);
    const quotes = Array.from(root.querySelectorAll('blockquote'));
    expect(quotes.map((quote) => quote.classList.contains('rl-whole'))).toEqual([true, false]);
  });

  it('lets a long item break, as a paragraph does', () => {
    expect(marked(`<ul><li>${'a'.repeat(SHORT_ITEM_CHARS)}</li></ul>`)).toEqual([true]);
    expect(marked(`<ul><li>${'a'.repeat(SHORT_ITEM_CHARS + 1)}</li></ul>`)).toEqual([false]);
  });

  it('is done when a page is filled', async () => {
    const release = await fillPrintPage('<ul><li>A<ul><li>B</li></ul></li></ul>');
    expect(printContainer().querySelectorAll('.rl-whole')).toHaveLength(1);
    release();
  });
});

describe('dropTrailingBlanks', () => {
  const kept = (html: string) => {
    const root = document.createElement('div');
    root.innerHTML = `<div data-redlines>${html}</div>`;
    dropTrailingBlanks(root);
    return root.querySelector('[data-redlines]')!.innerHTML;
  };

  it('takes away the empty paragraphs at the end, which would print a blank last page', () => {
    // #1385: a document converted from Word ended with a paragraph of `&nbsp;` alone.
    expect(kept('<ul><li>Last</li></ul><p>&nbsp;</p>')).toBe('<ul><li>Last</li></ul>');
    expect(kept('<p>Last</p><p> </p><p><br></p><p>\u200b</p>')).toBe('<p>Last</p>');
  });

  it('keeps every block that prints something, and any blank one before the last text', () => {
    expect(kept('<p>&nbsp;</p><p>Last</p>')).toBe('<p>&nbsp;</p><p>Last</p>');
    expect(kept('<p>Text</p><hr>')).toBe('<p>Text</p><hr>');
    expect(kept('<p>Text</p><p><img src="a.png"></p>')).toBe('<p>Text</p><p><img src="a.png"></p>');
    expect(kept('<p>&nbsp;</p>')).toBe('');
  });

  it('is done when a page is filled', async () => {
    const release = await fillPrintPage('<div data-redlines><p>Last</p><p>&nbsp;</p></div>');
    expect(printContainer().textContent).toBe('Last');
    release();
  });
});

describe('printPage', () => {
  const setup = () => {
    const events: string[] = [];
    const editorDom = document.createElement('div');
    const titleBar = document.createElement('div');
    const elsewhere = document.createElement('div');
    document.body.append(editorDom, titleBar, elsewhere);
    const prepare = vi.fn(() => {
      events.push('prepare');
      return Promise.resolve(() => events.push('release'));
    });
    const print = vi.fn(() => {
      events.push('print');
      return Promise.resolve();
    });
    const parts = { print, prepare, back: [editorDom, titleBar], frame: immediately };
    return { events, editorDom, titleBar, elsewhere, parts };
  };
  const key = (target: Element) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  const click = (target: Element) =>
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

  it('puts the page in place before it asks for the dialog, a frame earlier', async () => {
    const { events, parts } = setup();
    let frameComes: () => void = () => {};
    const printing = printPage({ ...parts, frame: (callback) => (frameComes = callback) });
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(['prepare']);
    frameComes();
    await printing;
    expect(events).toEqual(['prepare', 'print']);
  });

  it('keeps the page while the dialog is open, losing and regaining focus', async () => {
    const { events, parts } = setup();
    await printPage(parts);
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    expect(events).toEqual(['prepare', 'print']);
  });

  it('lets go on the system’s afterprint', async () => {
    const { events, parts } = setup();
    await printPage(parts);
    window.dispatchEvent(new Event('afterprint'));
    expect(events).toEqual(['prepare', 'print', 'release']);
  });

  it('lets go at the person’s next key in the editor, and not at one elsewhere', async () => {
    const { events, parts, editorDom, elsewhere } = setup();
    await printPage(parts);
    key(elsewhere);
    click(elsewhere);
    expect(events).not.toContain('release');
    key(editorDom);
    expect(events).toEqual(['prepare', 'print', 'release']);
  });

  it('lets go at a click in the editor or the title bar, once', async () => {
    for (const part of ['editorDom', 'titleBar'] as const) {
      const setups = setup();
      await printPage(setups.parts);
      click(setups[part]);
      click(setups[part]);
      window.dispatchEvent(new Event('afterprint'));
      expect(setups.events.filter((event) => event === 'release')).toHaveLength(1);
    }
  });

  it('lets go at once when printing fails', async () => {
    const { events, parts, editorDom } = setup();
    await expect(
      printPage({ ...parts, print: () => Promise.reject(new Error('no printer')) }),
    ).rejects.toThrow('no printer');
    expect(events).toEqual(['prepare', 'release']);
    key(editorDom);
    expect(events).toEqual(['prepare', 'release']);
  });
});
