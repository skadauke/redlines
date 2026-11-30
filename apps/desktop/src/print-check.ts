// Debug only: shows that a printed page holds the whole document, without a print dialog to press.
// Start the page with `VITE_PRINT_CHECK=1` in the environment of `vite` (it reads nothing in a
// release build). It loads a document much longer than the window (the sample is not: the editor
// draws all of it, so nothing could be shown), fills the print container as the print path does,
// and reports through the console, which `vite` prints: the numbers on a `PRINT-CHECK` line (the
// blocks and images the page holds against the document's own, that no mark of Redlines is in it,
// and the print rules found in the sheets: matchMedia can't switch to print), then
// `PRINT-CHECK done <passed> passed, <failed> failed`. In the app, a debug build started with
// `REDLINES_EXPORT_PDF=<path>` also writes the paginated PDF there. It also prints a Quarto file
// (the shape of Build 23's: callouts, columns, citations, references, an include) and reads what
// the page holds of it.

import { editorDocumentHtml, type Editor } from '@redlines/editor';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { fillPrintPage, printContainer } from './print.ts';

const SETTLE_MS = 1000;

/** The paragraphs of the long document: far more lines than any window holds. */
const PARAGRAPHS = 800;

const renderedLines = (editor: Editor) => editor.view.dom.querySelectorAll('.cm-line').length;

export async function runPrintCheck(editor: Editor): Promise<void> {
  try {
    await check(editor);
  } catch (error) {
    console.warn(`PRINT-CHECK crashed ${JSON.stringify(String(error))}`);
    console.warn('PRINT-CHECK done 0 passed, 1 failed');
  }
}

async function check(editor: Editor): Promise<void> {
  const long = Array.from(
    { length: PARAGRAPHS },
    (_, i) => `Paragraph ${i + 1} of the long document, which the print check draws and counts.`,
  ).join('\n\n');
  editor.reloadDoc(long);
  editor.view.scrollDOM.scrollTop = 0;
  editor.view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const documentLines = editor.getDoc().split('\n').length;
  const before = renderedLines(editor);
  const release = await fillPrintPage(editorDocumentHtml(editor.view));
  const page = printContainer();
  const images = Array.from(page.querySelectorAll('img'));
  const blocks = page.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, tr, pre').length;
  const marks = page.querySelectorAll('ins, del, mark, [class*="rl-bar"], [class*="rl-mark"]');
  const markers = /<!--/.test(page.innerHTML);
  const rules = Array.from(document.styleSheets)
    .flatMap((sheet) => Array.from(sheet.cssRules))
    .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule)
    .filter((rule) => rule.media.mediaText.includes('print'));
  console.warn(
    `PRINT-CHECK ${JSON.stringify({
      documentLines,
      renderedBeforePrint: before,
      pageBlocks: blocks,
      pageText: page.textContent?.length ?? 0,
      images: images.length,
      imagesLoaded: images.filter((image) => image.complete && image.naturalWidth > 0).length,
      marks: marks.length,
      markers,
      printRules: rules.length,
    })}`,
  );
  let pdf = true;
  if (isTauri()) {
    const path = await invoke<string | null>('export_pdf', { name: 'check.pdf', folder: null });
    console.warn(`PRINT-CHECK pdf ${path ?? 'cancelled'}`);
    pdf = path !== null;
  }
  release();
  // The editor drew only what is near the window; the printed page holds every paragraph, and no
  // mark of Redlines.
  const ok =
    before > 0 &&
    before < PARAGRAPHS / 2 &&
    blocks >= PARAGRAPHS &&
    marks.length === 0 &&
    !markers &&
    rules.length > 0 &&
    pdf;
  const breaks = await checkBreaks(editor);
  const lists = await checkLists(editor);
  const drawn = await checkDrawn(editor);
  const quarto = await checkQuarto(editor);
  const passed = ok && breaks && lists && drawn && quarto;
  console.warn(`PRINT-CHECK done ${passed ? 1 : 0} passed, ${passed ? 0 : 1} failed`);
}

/** The rule of the sheets' print media whose selector is `selector`, if any. */
function printRule(selector: string): CSSStyleRule | undefined {
  return Array.from(document.styleSheets)
    .flatMap((sheet) => Array.from(sheet.cssRules))
    .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule)
    .filter((rule) => rule.media.mediaText.includes('print'))
    .flatMap((rule) => Array.from(rule.cssRules))
    .find(
      (rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule && rule.selectorText === selector,
    );
}

/**
 * Lists, the end of the page and the text (#1383, #1385, #1386): a top-level item whose nested list
 * is longer than a page is free to break, where a short item is kept whole, and so is a quote that
 * holds a list, where a short quote is kept whole; a document that ends
 * with a paragraph of `&nbsp;` alone ends at its last text; and no ligature is drawn, so that the
 * PDF's text reads as written.
 */
async function checkLists(editor: Editor): Promise<boolean> {
  const nested = Array.from(
    { length: 80 },
    (_, i) => `    - Note ${i + 1} under the third item, a line of its own.`,
  );
  const doc = [
    '# Notes',
    '',
    '- 1 First, a short item',
    '- 2 Second, a short item',
    '- 3 Chat and ask',
    ...nested,
    '- 4 Quarto',
    '',
    '> A short quote, kept whole.',
    '',
    '> A quote that holds a list:',
    '>',
    ...Array.from({ length: 27 }, (_, i) => `> - Quoted item ${i + 1}`),
    '',
    'After fixing the office’s affluent waffle, the first flight left: noticing the button.',
    '',
    '&nbsp;',
    '',
  ].join('\n');
  editor.reloadDoc(doc);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const release = await fillPrintPage(editorDocumentHtml(editor.view));
  const page = printContainer();
  const top = Array.from(page.querySelectorAll('[data-redlines] > ul > li'));
  const blocks = page.querySelector('[data-redlines]')?.children;
  const last = blocks?.[blocks.length - 1];
  const result = {
    items: top.length,
    whole: top.filter((item) => item.classList.contains('rl-whole')).length,
    nestedWhole: page.querySelectorAll('li li.rl-whole').length,
    nestedItemWhole: top[2]?.classList.contains('rl-whole') ?? null,
    quotesWhole: Array.from(page.querySelectorAll('blockquote')).map((quote) =>
      quote.classList.contains('rl-whole'),
    ),
    quoteRule: printRule('#rl-print blockquote')?.style.breakInside ?? null,
    itemRule: printRule('#rl-print li')?.style.breakInside ?? null,
    wholeRule:
      printRule('#rl-print li.rl-whole, #rl-print blockquote.rl-whole')?.style.breakInside ?? null,
    last: last?.textContent?.slice(0, 20) ?? null,
    lastMargin: printRule('#rl-print [data-redlines] > :last-child')?.style.marginBottom ?? null,
    ligatures: printRule('#rl-print')?.style.fontVariantLigatures ?? null,
  };
  console.warn(`PRINT-CHECK lists ${JSON.stringify(result)}`);
  release();
  return (
    result.items === 4 &&
    result.whole === 3 &&
    result.nestedWhole === 80 &&
    result.nestedItemWhole === false &&
    result.quotesWhole.join() === 'true,false' &&
    !result.quoteRule &&
    !result.itemRule &&
    result.wholeRule === 'avoid' &&
    result.last === 'After fixing the off' &&
    result.lastMargin === '0px' &&
    result.ligatures === 'none'
  );
}

/**
 * Formulas and inline HTML (#1536), as the Clean view draws them: an inline formula and a display
 * as MathML, the display on a line of its own, a line break, a key in its box, and an unknown tag's
 * words without the tag; none of their source is on the page.
 */
async function checkDrawn(editor: Editor): Promise<boolean> {
  const doc = [
    'The formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:',
    '',
    '$$ E = mc^2 $$',
    '',
    'A line that breaks here<br>and goes on, a <x>made-up tag</x> around two words, and the key <kbd>Esc</kbd>.',
    '',
  ].join('\n');
  editor.reloadDoc(doc);
  // The math engine loads when a document first has a formula.
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const release = await fillPrintPage(editorDocumentHtml(editor.view));
  const page = printContainer();
  const text = page.textContent ?? '';
  const result = {
    formulas: page.querySelectorAll('.rl-math math').length,
    displays: page.querySelectorAll('.rl-math-block math[display="block"]').length,
    breaks: page.querySelectorAll('p br').length,
    keys: Array.from(page.querySelectorAll('kbd')).map((key) => key.textContent),
    source: /\$|<|>/.test(text),
    words: text.includes('a made-up tag around'),
    keyRule: printRule('#rl-print kbd')?.style.borderBottomWidth ?? null,
    blockRule: printRule('#rl-print .rl-math-block')?.style.justifyContent ?? null,
  };
  console.warn(`PRINT-CHECK drawn ${JSON.stringify(result)}`);
  release();
  return (
    result.formulas === 2 &&
    result.displays === 1 &&
    result.breaks === 1 &&
    result.keys.join() === 'Esc' &&
    !result.source &&
    result.words &&
    result.keyRule === '2px' &&
    result.blockRule === 'center'
  );
}

/** A tiny picture, which a print can hold without a file. */
const PICTURE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * The page's margin and its breaks (#1184): the rule that gives every page an inch, headings in a
 * box with what follows (a paragraph, a short code block, a picture, a table's first row, and the
 * heading after them), a short code block and a picture that do not split, and a long code block
 * that does. WebKit's pagination can't be run here, so this reads what the page asks of it: the
 * rules in the sheets and the structure that `fillPrintPage` made.
 */
async function checkBreaks(editor: Editor): Promise<boolean> {
  const code = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n');
  const doc = [
    '# Title',
    '',
    '## A heading before a paragraph',
    '',
    'Text.',
    '',
    '## A heading before a short block',
    '',
    '```',
    code(10),
    '```',
    '',
    '## A heading before a picture',
    '',
    `![A pixel](${PICTURE})`,
    '',
    '## A heading before a table',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
    '| 3 | 4 |',
    '',
    '## A long block',
    '',
    '```',
    code(80),
    '```',
    '',
  ].join('\n');
  editor.reloadDoc(doc);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const release = await fillPrintPage(editorDocumentHtml(editor.view));
  const page = printContainer();
  const rules = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules));
  const pageRule = rules.find((rule): rule is CSSPageRule => rule instanceof CSSPageRule);
  const headings = Array.from(page.querySelectorAll('h2'));
  const kept = headings.filter((heading) => heading.parentElement?.classList.contains('rl-keep'));
  const pres = Array.from(page.querySelectorAll('pre'));
  const result = {
    margin: pageRule?.style.margin ?? null,
    headings: headings.length,
    headingsKept: kept.length,
    shortBlocksWhole: pres.filter((pre) => !pre.classList.contains('rl-long')).length,
    longBlocksSplit: pres.filter((pre) => pre.classList.contains('rl-long')).length,
    // A heading is never the last thing in its box: something follows it.
    keptAlone: kept.filter((heading) => !heading.nextElementSibling).length,
  };
  console.warn(`PRINT-CHECK breaks ${JSON.stringify(result)}`);
  release();
  // Of the five headings, the one before the long block is the only one not boxed.
  return (
    /^1in$|^72pt$|^96px$/.test(result.margin ?? '') &&
    result.headings === 5 &&
    result.headingsKept === 4 &&
    result.shortBlocksWhole === 1 &&
    result.longBlocksSplit === 1 &&
    result.keptAlone === 0
  );
}

/** The bibliography and the included file of the Quarto document, which the page's folder holds. */
const QUARTO_BIB =
  '@book{knuth1984, author = {Knuth, Donald E.}, title = {The TeXbook}, year = {1984}}';
const QUARTO_PART = [
  'The include, which points back to @sec-methods and cites @knuth1984.',
  '',
  '::: {.callout-tip}',
  '## A tip from the include',
  '',
  'Its callout too.',
  ':::',
  '',
].join('\n');
const QUARTO_DOC = [
  '---',
  'title: "Print check"',
  'bibliography: refs.bib',
  '---',
  '',
  '# Introduction {#sec-intro}',
  '',
  '::: {.callout-note}',
  '## A note',
  '',
  'A note says something the reader should know.',
  ':::',
  '',
  '::: {.callout-warning collapse="true"}',
  'A warning, folded in the editor and printed open.',
  ':::',
  '',
  '::: {.columns}',
  '::: {.column width="40%"}',
  'The left column.',
  ':::',
  '::: {.column}',
  '- one',
  '- two',
  ':::',
  ':::',
  '',
  '# Methods {#sec-methods}',
  '',
  'See @sec-intro and @tbl-owners, as Knuth [@knuth1984] says, H~2~O and x^2^.',
  '',
  '| Milestone | Owner |',
  '|-----------|-------|',
  '| Review    | Ada   |',
  '',
  ': Who owns what {#tbl-owners}',
  '',
  '{{< include _part.qmd >}}',
  '',
  '::: {#refs}',
  ':::',
  '',
].join('\n');

/**
 * A Quarto file's page (#1484), as the editor draws it: the callouts are boxes with their titles, the
 * columns stand in their widths, no fence, id or chip shows, a citation is printed from the
 * bibliography the window read and a cross-reference is its target's name, `H~2~O` is lowered, the
 * include is the included file's text and the list of works cited stands where `{#refs}` is. The
 * window reads its bibliography and its include after the file opens: the page waits for them.
 */
async function checkQuarto(editor: Editor): Promise<boolean> {
  window.__redlinesFiles?.write('refs.bib', QUARTO_BIB);
  window.__redlinesFiles?.write('_part.qmd', QUARTO_PART);
  editor.setDoc(QUARTO_DOC, 'markdown', 'pandoc');
  let html = editorDocumentHtml(editor.view);
  for (
    let waited = 0;
    waited < 5000 && !/\(Knuth 1984\)[^]*Its callout/.test(html);
    waited += 100
  ) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    html = editorDocumentHtml(editor.view);
  }
  const release = await fillPrintPage(html);
  const page = printContainer();
  const text = page.textContent ?? '';
  const column = Array.from(page.querySelectorAll<HTMLElement>('.rl-columns > .rl-column'));
  const result = {
    source: /:::|\{#|\{\{<|\[@|@sec-|@tbl-|~2~|\^2\^|collapse=/.test(text),
    callouts: Array.from(page.querySelectorAll('blockquote.rl-callout > .rl-callout-title')).map(
      (title) => title.textContent,
    ),
    columns: column.map((each) => each.style.width),
    cites: Array.from(page.querySelectorAll('.rl-cite')).map((cite) => cite.textContent),
    xrefs: Array.from(page.querySelectorAll('.rl-xref')).map((link) => link.textContent),
    scripts: [page.querySelectorAll('sub').length, page.querySelectorAll('sup').length],
    caption: page.querySelector('.rl-table-caption')?.textContent ?? null,
    included: text.includes('The include, which points back to Methods and cites Knuth (1984).'),
    works: page.querySelectorAll('.rl-refs .rl-ref').length,
    columnsRule: printRule('#rl-print .rl-columns')?.style.display ?? null,
    cellRule: printRule('#rl-print .rl-column')?.style.display ?? null,
    narrowRule: Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .some(
        (rule) => rule instanceof CSSMediaRule && /max-width: 420px/.test(rule.media.mediaText),
      ),
  };
  console.warn(`PRINT-CHECK quarto ${JSON.stringify(result)}`);
  release();
  return (
    !result.source &&
    result.callouts.join('|') === 'A note|Warning|A tip from the include' &&
    result.columns.join() === '40%,60%' &&
    result.cites.join('|') === '(Knuth 1984)|Knuth (1984)' &&
    result.xrefs.join('|') === 'Introduction|Table 1|Methods' &&
    result.scripts.join() === '1,1' &&
    result.caption === 'Table 1: Who owns what' &&
    result.included &&
    result.works === 1 &&
    result.columnsRule === 'table' &&
    result.cellRule === 'table-cell' &&
    result.narrowRule
  );
}
