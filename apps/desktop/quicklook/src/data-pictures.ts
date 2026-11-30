// Pictures embedded in a document as `data:` addresses (#1622): `![logo](data:image/png;base64,…)`.
// A preview draws one as it draws a picture beside the document: the host (the extension) decodes it
// and attaches it to its reply, and the page names it by `cid:` (markdown.ts). Only base64 is
// decoded: an address in another form (a URL-encoded SVG) is no more than text in a link.
//
// micromark writes the address of an image that has any scheme but `http` and `https` as nothing
// (`<img src="">`), so that the page could never be told that a picture is there. `keepDataPictures`
// puts a mark in front of the whole address of each picture, where it is a link's or an image's
// destination (a mark in front of the scheme is a path to micromark, and it keeps it), and takes
// the marks out of the HTML that micromark makes: an image keeps its address, a link has none, as
// it has none for `data:` anywhere else, and the same text is anywhere else as the document wrote
// it: in code the address is as it was.

/** What a picture's address starts with: `data:`, the media type of an image, its parameters, and
 * `;base64,`. */
const HEAD = 'data:image\\/[a-z0-9][a-z0-9!#$&^_.+-]*(?:;[a-z0-9=._+-]+)*;base64,';
/** The letters of a picture's base64, and its padding. */
const BODY = '[A-Za-z0-9+/]+={0,2}';

/** A picture embedded as base64, and nothing else: a `%` or a space in the address is no base64. */
const WHOLE = new RegExp(`^${HEAD}${BODY}$`, 'i');

/**
 * The address of a picture that the document embeds as base64, as it wrote it, for the host to
 * decode: `data:image/png;base64,iVBOR…`. Null for any other address, which is not a picture that
 * the host may be asked for: a page (`data:text/html`), an image that is not in base64 (a
 * URL-encoded SVG), and the address of a server or of a file. What the bytes are is the host's to
 * say.
 */
export function dataPictureOf(address: string): string | null {
  return WHOLE.test(address) ? address : null;
}

/** A picture's whole address where it is a destination: after `](`, `](<`, `]:` or `]: <`, and
 * before the `)` or `>` that ends it, a space (a title follows), or the end of the line. An address
 * that is cut short, as a sample in code is (`data:image/png;base64,iVBOR...`), is not one. */
const DESTINATION = new RegExp(
  `(\\]\\([ \\t]*<?|\\]:[ \\t]*<?)(${HEAD}${BODY})(?=[>) \\t]|\\r?$)`,
  'gim',
);

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A document's text made ready for micromark, and the way back from the HTML it makes. */
interface Kept {
  text: string;
  finish(html: string): string;
}

/** `source` with a mark before the address of each picture embedded as base64 where it is a
 * destination, and the HTML of it with the marks gone: see the top of this file. */
export function keepDataPictures(source: string): Kept {
  const same: Kept = { text: source, finish: (html) => html };
  if (!/;base64,/i.test(source)) return same;
  // A mark that the document doesn't have, so that none of its own text is taken for one.
  let mark = '/rl-keep-0/';
  for (let n = 1; source.includes(mark); n++) mark = `/rl-keep-${n}/`;
  let found = false;
  const text = source.replace(DESTINATION, (_, open: string, address: string) => {
    found = true;
    return `${open}${mark}${address}`;
  });
  if (!found) return same;
  const link = new RegExp(`href="${escaped(mark)}[^"]*"`, 'g');
  return {
    text,
    finish: (html) =>
      html
        .replaceAll(`<img src="${mark}`, '<img src="')
        .replace(link, 'href=""')
        .replaceAll(mark, ''),
  };
}
