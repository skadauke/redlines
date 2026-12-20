// Markdown as the HTML of a preview: micromark with GitHub's extensions, the reader that the format's
// tests hold every file to (packages/format/src/oracle.ts), and the same rules as a copy (design
// §5.10): everything is escaped, and raw HTML is drawn only as GitHub draws it (html.ts): the
// elements and attributes on GitHub's list, rebuilt from tokens, never passed through, and the rest
// as text or dropped. A preview has no script and no network, so it draws no image from a server. A
// link keeps its address, which only a click would load, and a `javascript:` address is gone.
//
// Six things are changed from micromark's own HTML:
//
// - An HTML comment is not shown: the markers of a file that Redlines wrote are such comments, and
//   so is any note an author left in the text (GitHub and a copy hide them too).
// - An image is its alt text, unless it is a file beside the document that the host (the extension)
//   has loaded and says so, by the path the document wrote and a name to show it by: then it is
//   `<img src="cid:name">`, which Quick Look answers from the attachments of its reply. A picture
//   that the document embeds as base64 (`data:image/png;base64,…`) is the same, named by its
//   address, which the host decodes (data-pictures.ts).
//   An `<img>` tag of the document (html.ts) is the same image, at its `width` and `height` if it
//   wrote them (#629).
// - A chunk of R Markdown or Quarto, a fence whose info string is written in braces
//   (```` ```{r setup, include=FALSE} ````), keeps what is in the braces as a plain line over its code,
//   where micromark would take the first word for the language and drop the rest.
// - A Pandoc div's fences (`::: {.callout-note}`) are blocks of their own: a callout is a quiet box
//   under its label, and any other div is its text (divs.ts).
// - A table sits in a box that scrolls, so that a wide one doesn't widen the page.
// - A list item says whether it starts with a task's box, and whether its list is loose, in classes:
//   the style sheet doesn't have to find that out with a selector that an engine may not know.

import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import type { CompileContext, HtmlExtension } from 'micromark-util-types';
import { dataPictureOf, keepDataPictures } from './data-pictures.ts';
import { markDivs } from './divs.ts';
import { Html } from './html.ts';

/** Whether a fence's info string is written in braces, as a chunk's is, and Pandoc's attributes. */
const isBraced = (info: string): boolean => info.startsWith('{');

/** The engine of a chunk's info string, `r` for `{r setup}`, or null when it names none, as
 * Pandoc's attributes (`{.python .numberLines}`) don't. Quarto's literal `{{r}}` has one too. */
export function chunkEngine(info: string): string | null {
  return /^\{+\s*([A-Za-z][\w.+-]*)/.exec(info)?.[1] ?? null;
}

/** The line shown over a chunk's code: the info string without its braces, as the file has it. */
export function chunkHeader(info: string): string {
  return info
    .replace(/^\{+\s*/, '')
    .replace(/\s*\}+\s*$/, '')
    .trim();
}

/** What of a piece of raw HTML is left when its comments are taken out. `inside` says whether the
 * piece starts inside a comment that an earlier piece opened; the state after it is returned. */
export function withoutComments(html: string, inside: boolean): { text: string; inside: boolean } {
  let text = '';
  let rest = html;
  while (rest !== '') {
    if (inside) {
      const close = rest.indexOf('-->');
      if (close < 0) return { text, inside: true };
      rest = rest.slice(close + 3);
      inside = false;
    } else {
      const open = rest.indexOf('<!--');
      if (open < 0) return { text: text + rest, inside: false };
      text += rest.slice(0, open);
      rest = rest.slice(open + 4);
      inside = true;
    }
  }
  return { text, inside };
}

/** The changes to micromark's HTML, with the state they keep for one document: `html` draws the raw
 * HTML that GitHub keeps (html.ts), and `html.end()` closes what it left open. */
function extension(html: Html): HtmlExtension {
  // Whether the raw HTML being written is inside a comment: a comment can run over several lines.
  let inComment = false;
  // A chunk's info string, and what follows it on the fence's line.
  let chunk: string | null = null;
  let options = '';

  function rawHtml(context: CompileContext, text: string, flow = false) {
    const shown = withoutComments(text, inComment);
    inComment = shown.inside;
    context.buffer();
    context.tag('<');
    const live = context.resume() === '<';
    for (const part of html.piece(shown.text, live, flow)) {
      // Markup goes by `tag`, which micromark drops inside an image's alt text, where only text stays.
      if (part.tag) context.tag(part.html);
      else context.raw(part.html);
    }
  }

  return {
    enter: {
      htmlFlow() {
        this.lineEndingIfNeeded();
        inComment = false;
      },
      htmlText() {
        inComment = false;
      },
    },
    exit: {
      htmlFlow() {
        inComment = false;
        this.raw(html.flush());
      },
      htmlText() {
        inComment = false;
        this.raw(html.flush());
      },
      htmlFlowData(token) {
        rawHtml(this, this.sliceSerialize(token), true);
      },
      htmlTextData(token) {
        rawHtml(this, this.sliceSerialize(token));
      },

      codeFencedFenceInfo(token) {
        const language = this.resume();
        const info = this.sliceSerialize(token);
        const engine = chunkEngine(info);
        chunk = isBraced(info) ? info : null;
        options = '';
        if (isBraced(info) && engine === null) return;
        this.tag(` class="language-${engine === null ? language : this.encode(engine)}"`);
      },
      codeFencedFenceMeta(token) {
        this.resume();
        if (chunk !== null) options = this.sliceSerialize(token);
      },
      // micromark's own handler of a fence's end: the first fence closes the tag, and every fence,
      // the closing one too, is counted, which is how the end of the block tells whether it was closed.
      codeFencedFence() {
        const count = this.getData('fencesCount') ?? 0;
        if (count === 0) {
          if (chunk !== null) {
            this.tag(` data-chunk="${this.encode(chunkHeader(`${chunk} ${options}`))}"`);
          }
          chunk = null;
          options = '';
          this.tag('>');
          this.setData('slurpOneLineEnding', true);
        }
        this.setData('fencesCount', count + 1);
      },
    },
  };
}

/** An image as micromark writes it: `<img src="…" alt="…"( title="…")? />`, with every quote and
 * bracket inside escaped, and nothing else makes the tag: raw HTML is text. A tag's size and place
 * are as `html.ts` writes them. */
const IMAGE =
  /<img src="([^"]*)" alt="([^"]*)"(?: title="[^"]*")?(?: width="(\d{1,5}%?)")?(?: height="(\d{1,5}%?)")?(?: align="(center|right)")? \/>/g;

/** The most images that a document is asked about, local and embedded: a preview shows no more. */
const MAX_IMAGES = 40;

/** An image's `src` as the document wrote it: micromark escapes its quotes and ampersands. */
function unescaped(src: string): string {
  return src
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The file path that an image's `src` stands for, as the document wrote it: micromark writes it
 * percent-encoded and with its quotes and ampersands escaped. Null for an address that isn't a path:
 * one with a scheme (`https:`, `data:`, `file:`, a drive letter), a network path (`//host/x`) or
 * none. A query or a fragment is not part of a path. */
export function localImagePath(src: string): string | null {
  const written = unescaped(src);
  if (/^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/\/)/.test(written)) return null;
  const path = written.split(/[?#]/, 1)[0] ?? '';
  try {
    const decoded = decodeURIComponent(path);
    return decoded === '' || decoded.includes('\0') ? null : decoded;
  } catch {
    return null;
  }
}

/** What the host is asked for, and answers by, for an image's `src`: its path, or the address of the
 * picture that the document embeds as base64 (data-pictures.ts). */
function imageKey(src: string): string | null {
  return localImagePath(src) ?? dataPictureOf(unescaped(src));
}

/** The images in a document's HTML that the host may be asked for, in the order they come, each
 * once, as many as a preview asks about: the paths of the local ones, as the document wrote them
 * (`localImagePath`), and the addresses of those embedded as base64 (`dataPictureOf`), whole. */
export function imageSources(html: string): string[] {
  const found = new Set<string>();
  for (const [, src] of html.matchAll(IMAGE)) {
    const key = imageKey(src ?? '');
    if (key !== null) found.add(key);
    if (found.size >= MAX_IMAGES) break;
  }
  return [...found];
}

/** The images that the host loaded, by the path or the `data:` address that the document wrote, and
 * the name that the page shows each by (`cid:name`). */
export type LoadedImages = ReadonlyMap<string, string>;

/** A name that is safe to put in a URL and an attribute: the host makes them, and no more is trusted. */
const NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** `<li>` with the classes that say what it holds: `rl-task` when it starts with a task's box, and
 * `rl-loose` when its first block is a paragraph, as every item of a loose list's is. micromark writes
 * an item as `<li>`, then `\n<p>` when it is loose, then the box (`<input type="checkbox"`). */
const ITEM = /<li>(\n<p>)?(<input type="checkbox")?/g;

function classOfItems(html: string): string {
  return html.replace(ITEM, (item: string, loose?: string, box?: string) => {
    const classes = [...(loose ? ['rl-loose'] : []), ...(box ? ['rl-task'] : [])];
    return classes.length === 0 ? item : `<li class="${classes.join(' ')}">${item.slice(4)}`;
  });
}

/** micromark's HTML of Markdown `source`, with nothing changed: where its images are. */
function rawHtml(source: string, pandoc = false): string {
  const html = new Html();
  // micromark writes no address for a `data:` image: the pictures embedded as base64 are marked, so
  // that it keeps theirs, and the marks go from its HTML (data-pictures.ts).
  const kept = keepDataPictures(source);
  const divs = markDivs(kept.text);
  const drawn = micromark(divs.text, {
    // One tilde is a subscript in Pandoc (quarto.ts) and a strikethrough in GitHub's Markdown.
    extensions: [gfm({ singleTilde: !pandoc })],
    htmlExtensions: [gfmHtml(), extension(html)],
  });
  return kept.finish(divs.finish(drawn + html.end()));
}

/** The images that Markdown `source` links to or embeds, for the host to load (`imageSources`). */
export function markdownImages(source: string): string[] {
  return imageSources(rawHtml(source));
}

/** The HTML of Markdown `source`, to go inside the page's document. Each image is its alt text,
 * except those in `images`, which the host loaded (or decoded, for a picture embedded as a `data:`
 * address): those are the pictures. */
export function markdownToHtml(
  source: string,
  images: LoadedImages = new Map(),
  pandoc = false,
): string {
  return classOfItems(rawHtml(source, pandoc))
    .replace(
      IMAGE,
      (_, src: string, alt: string, width?: string, height?: string, align?: string) => {
        const key = imageKey(src);
        const name = key === null ? undefined : images.get(key);
        return name !== undefined && NAME.test(name)
          ? `<img class="rl-image" src="cid:${name}" alt="${alt}"${width ? ` width="${width}"` : ''}${height ? ` height="${height}"` : ''}${align ? ` align="${align}"` : ''}>`
          : `<span class="rl-image">${alt}</span>`;
      },
    )
    .replace(/<table(?=[\s>])/g, '<div class="rl-tbl-scroll"><table')
    .replaceAll('</table>', '</table></div>');
}
