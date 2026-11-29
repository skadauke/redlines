// Printing a window's page, and saving it as a PDF, which is the print dialog's button. What is
// printed is not the editor: the editor draws only the lines in view, and carries the screen's
// colors, rails and marks. The document is drawn again as clean HTML (`documentHtml` of
// `@redlines/editor`: as it reads now, with no marks) into a container that only a printed page
// shows (`print.css`), and the system is asked for its dialog once the images in it are loaded.
// The container is emptied when the dialog is done with, which is when the person is working again.

/** The id of the container whose content a printed page holds, and nothing else. */
export const PRINT_ID = 'rl-print';

/** The longest the dialog waits for the images of the page. */
const IMAGE_WAIT_MS = 8000;

/** The container for the printed page, made on first use as the last child of the body. */
export function printContainer(doc: Document = document): HTMLElement {
  const found = doc.getElementById(PRINT_ID);
  if (found) return found;
  const container = doc.createElement('div');
  container.id = PRINT_ID;
  container.setAttribute('aria-hidden', 'true');
  doc.body.append(container);
  return container;
}

/** The number of the last page put in the container. */
let fills = 0;

/** Resolves when every image under `root` has loaded or failed, or after `timeout` ms. */
export function imagesLoaded(root: ParentNode, timeout = IMAGE_WAIT_MS): Promise<void> {
  const pending = Array.from(root.querySelectorAll('img')).filter(
    (image) => !image.complete || image.naturalWidth === 0,
  );
  const unfinished = pending.filter((image) => !image.complete);
  if (!unfinished.length) return Promise.resolve();
  return new Promise((resolve) => {
    let left = unfinished.length;
    const done = () => {
      if (--left <= 0) {
        clearTimeout(timer);
        resolve();
      }
    };
    const timer = setTimeout(resolve, timeout);
    for (const image of unfinished) {
      image.addEventListener('load', done, { once: true });
      image.addEventListener('error', done, { once: true });
    }
  });
}

/**
 * The title a print of the document named `name` takes: its name without the extension, as
 * Export as PDF names its file (`pdf_name`, files.rs), or "Untitled". The print dialog's Save as
 * PDF names the file after it, and the PDF's own title is it.
 */
export function printTitle(name: string | null | undefined): string {
  const stem = (name ?? '').trim().replace(/(.)\.[^.]*$/, '$1');
  return stem || 'Untitled';
}

/**
 * Puts `html` in the print container and waits for its images; the returned function empties the
 * container again. With a `title`, the page takes it until then: a print takes the page's title,
 * which is otherwise the app's name ("Redlines", index.html), since the window's own title is set
 * by the app and not by the page.
 */
export async function fillPrintPage(
  html: string,
  doc: Document = document,
  title?: string,
): Promise<() => void> {
  const container = printContainer(doc);
  // The page's own title, kept from before the first of any prints that overlap.
  if (container.dataset['title'] === undefined) container.dataset['title'] = doc.title;
  if (title !== undefined) doc.title = title;
  container.innerHTML = html;
  fitTableColumns(container);
  splitLongCode(container);
  keepShortItems(container);
  dropTrailingBlanks(container);
  keepHeadingsWithNext(container);
  // A release only empties the page it filled: an older print's hold may let go later, under a
  // newer page that is being written to a PDF.
  const mine = String(++fills);
  container.dataset['fill'] = mine;
  await imagesLoaded(container);
  return () => {
    if (container.dataset['fill'] !== mine) return;
    container.replaceChildren();
    doc.title = container.dataset['title'] ?? doc.title;
    delete container.dataset['title'];
  };
}

/** A text or code file's page: its text as it is, in the page's code face, long lines wrapped. */
export function plainPageHtml(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<div data-redlines><pre><code>${escaped}</code></pre></div>`;
}

/**
 * Gives every column of every table one share of its row's width, worked out once from the whole
 * table, so that the columns are the same on every page: a column is as wide as its longest word
 * needs (up to 14 characters, and a little over), or as its text is long on average (up to 40),
 * whichever is more. Cells wrap at spaces; only a longer unbroken string, such as an address, is
 * broken anywhere (print.css).
 */
export function fitTableColumns(root: ParentNode): void {
  for (const table of Array.from(root.querySelectorAll('table'))) {
    const rows = Array.from(table.querySelectorAll('tr'));
    const columns = Math.max(0, ...rows.map((row) => row.children.length));
    for (let column = 0; column < columns; column++) {
      const texts = rows.flatMap((row) => {
        const text = row.children[column]?.textContent?.trim();
        return text ? [text] : [];
      });
      const longest = Math.max(
        0,
        ...texts.flatMap((text) => text.split(/\s+/).map((w) => w.length)),
      );
      const average = texts.reduce((sum, text) => sum + text.length, 0) / Math.max(1, texts.length);
      const share = Math.max(Math.min(longest, 14) + 3, Math.min(average, 40), 5);
      for (const row of rows) {
        const cell = row.children[column];
        if (cell instanceof HTMLElement) cell.style.flexGrow = String(Math.round(share * 10) / 10);
      }
    }
  }
}

/** A code block of more lines than this is split across pages; a shorter one is kept whole. */
export const SHORT_CODE_LINES = 30;

const codeLines = (pre: Element) => (pre.textContent ?? '').replace(/\n$/, '').split('\n').length;

/**
 * Marks the code blocks that are too long to keep whole (`rl-long`, print.css): a long one is split
 * at a line, as Word splits it, with its box drawn on each page, where a short one never splits.
 */
export function splitLongCode(root: ParentNode): void {
  for (const pre of Array.from(root.querySelectorAll('pre'))) {
    if (codeLines(pre) > SHORT_CODE_LINES) pre.classList.add('rl-long');
  }
}

/** A list item or a quote of more characters than this breaks across pages; a shorter one is kept
 * whole. */
export const SHORT_ITEM_CHARS = 400;

/**
 * Marks the list items and quotes that are kept whole on a page (`rl-whole`, print.css): a short one
 * with no list in it. Every other one breaks as a paragraph does: an item or a quote that holds a
 * list, kept whole, would move to the next page with all of it and leave a gap of up to a page
 * before it.
 */
export function keepShortItems(root: ParentNode): void {
  for (const block of Array.from(root.querySelectorAll('li, blockquote'))) {
    const short = (block.textContent ?? '').trim().length <= SHORT_ITEM_CHARS;
    if (short && !block.querySelector('ul, ol')) block.classList.add('rl-whole');
  }
}

/** What a block draws though it has no text. */
const DRAWN = 'img, svg, hr, table, pre, video, canvas, iframe, input, math';

const blank = (element: Element) =>
  !/[^\s\u200b]/.test(element.textContent ?? '') &&
  !element.matches(DRAWN) &&
  !element.querySelector(DRAWN);

/**
 * Takes away the blocks at the end of the document that print nothing: an empty paragraph, or one of
 * a `&nbsp;` alone, as a document converted from Word often ends with. Such a line just past the
 * foot of the last page would print a blank page of its own.
 */
export function dropTrailingBlanks(root: ParentNode): void {
  const document = root.querySelector('[data-redlines]') ?? root;
  let last = document.lastElementChild;
  while (last && blank(last)) {
    const before = last.previousElementSibling;
    last.remove();
    last = before;
  }
}

/**
 * Keeps each heading with the start of what follows it, which WebKit's own `break-after: avoid`
 * does not (a heading is left alone at the foot of a page). The heading and the next block go in a
 * box that is not split; a table gives its head and first row, and the rest follows as a table of
 * its own, since a whole long table in the box would move to the next page and leave a gap. A
 * heading before another heading goes in the box of that one, so that a chain of them is kept
 * together with what follows the last. A picture and a short code block go in whole.
 */
export function keepHeadingsWithNext(root: ParentNode): void {
  // From the last heading to the first, so that a heading finds the box of the one after it.
  for (const heading of Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6')).reverse()) {
    const next = heading.nextElementSibling;
    // Only what is short: a long list or code block in the box would leave a gap.
    const whole =
      !!next &&
      (next.classList.contains('rl-keep') ||
        /^(?:P|IMG|FIGURE)$/.test(next.tagName) ||
        (next.tagName === 'PRE' && !next.classList.contains('rl-long')));
    if (!next || (!whole && next.tagName !== 'TABLE')) continue;
    const wrap = heading.ownerDocument.createElement('div');
    wrap.className = 'rl-keep';
    heading.before(wrap);
    wrap.append(heading);
    if (next.tagName !== 'TABLE') {
      wrap.append(next);
      continue;
    }
    const start = next.cloneNode(false) as HTMLElement;
    const head = next.querySelector('thead');
    const body = next.querySelector('tbody');
    if (head) start.append(head);
    const first = body?.querySelector('tr');
    if (first) {
      const part = heading.ownerDocument.createElement('tbody');
      part.append(first);
      start.append(part);
    }
    wrap.append(start);
    if (!body?.querySelector('tr')) next.remove();
  }
}

interface PrintParts {
  /** The host's print: opens the dialog, and resolves without waiting for it to close. */
  print: () => Promise<void>;
  /** Puts the page to be printed in place, and returns what takes it away (`fillPrintPage`). */
  prepare: () => Promise<() => void>;
  /** Where a key or a click shows that the person is back in the document. */
  back: readonly EventTarget[];
  /** `requestAnimationFrame`. */
  frame?: (callback: () => void) => unknown;
}

/**
 * Prints the page: the document is drawn into the print container, the dialog is asked for after a
 * frame, and the container stays until the dialog is done with: the system's `afterprint` if it
 * comes, or else the person's next key or click in `back`, the parts of the window they work in,
 * which can't happen while the sheet is up, so they are back in the document. Nothing else ends
 * it: not a time, and not the window losing and regaining the focus, which app switching does
 * too (the system lays the pages out when the dialog opens and when its settings change, which is
 * as late as that). Resolves once the dialog is asked for; the page goes later by itself.
 */
export async function printPage({
  print,
  prepare,
  back,
  frame = (callback) => requestAnimationFrame(callback),
}: PrintParts): Promise<void> {
  const release = await prepare();
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    window.removeEventListener('afterprint', stop);
    for (const part of back) {
      part.removeEventListener('keydown', stop, true);
      part.removeEventListener('mousedown', stop, true);
    }
    release();
  };
  try {
    await new Promise<void>((resolve) => frame(resolve));
    window.addEventListener('afterprint', stop);
    for (const part of back) {
      part.addEventListener('keydown', stop, true);
      part.addEventListener('mousedown', stop, true);
    }
    await print();
  } catch (error) {
    // No dialog will come.
    stop();
    throw error;
  }
}
