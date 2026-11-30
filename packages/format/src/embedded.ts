// Pictures embedded in a document as `data:` addresses (#1622): `![logo](data:image/png;base64,…)`,
// an `<img src="data:…">`, a link or a reference definition that holds one. Files from other apps
// have them, and Redlines draws them, but the base64 is text to every program that reads the file
// as text, and it can be hundreds of kilobytes. Find and Replace, the counts and the agents' views
// treat it as one thing, a picture, and never as the letters it is written in:
//
//  - `embeddedPictures` finds each one: from `data:` to the end of its base64;
//  - `withoutEmbedded` takes them out, for what counts words and characters;
//  - `hideEmbedded` shows each as a short stand-in, `data:image/png;base64,…(96 KB #3fa9c1)`: the
//    head as it is written, what the picture weighs and a mark of its bytes, so that two pictures
//    of one size are told apart;
//  - `expandStandIns` puts the pictures back where a stand-in stands, in the text of an edit an agent
//    wrote from a view, so that the edit keeps the picture, or says which stand-in it can't.
//
// Only base64 is found: a `data:` address in another form (text, URL-encoded SVG) is text in a link,
// and it is searched and counted as text. Whatever stands just before `data:` must not be a letter,
// a digit, `_` or `-`, so that `metadata:` is not one.

/** A picture embedded as a `data:` address with base64. */
export interface EmbeddedPicture {
  /** Where its address starts, at `data:`, and where it ends, after the base64: in the text it was found in. */
  from: number;
  to: number;
  /** Where its base64 starts. */
  bodyFrom: number;
  /** What comes before the base64, as written: `data:image/png;base64,`. */
  head: string;
  /** The bytes that its base64 holds. */
  bytes: number;
}

const MEDIA_TYPE = '[a-z0-9][a-z0-9!#$&^_.+-]*\\/[a-z0-9][a-z0-9!#$&^_.+-]*';
/** `data:`, a media type if there is one, its parameters, then `;base64,`. */
const HEAD = `(?<![A-Za-z0-9_-])data:(?:${MEDIA_TYPE})?(?:;[a-z0-9=._+-]+)*;base64,`;
const BASE64 = /[A-Za-z0-9+/]*={0,2}/y;

/** The stand-in's own words: `…(96 KB #3fa9c1)`, after a head. */
const STAND_IN = new RegExp(`(${HEAD})…\\([\\d.]+ [KMG]?B #([0-9a-f]{6})\\)`, 'gi');

/** The pictures embedded in `text`, in order. */
export function embeddedPictures(text: string): EmbeddedPicture[] {
  const found: EmbeddedPicture[] = [];
  if (!text.includes('base64,')) return found;
  const head = new RegExp(HEAD, 'gi');
  for (let at = head.exec(text); at; at = head.exec(text)) {
    const bodyFrom = at.index + at[0].length;
    BASE64.lastIndex = bodyFrom;
    const body = BASE64.exec(text)?.[0] ?? '';
    // A head with nothing after it is no picture.
    if (body === '') {
      head.lastIndex = bodyFrom;
      continue;
    }
    const to = bodyFrom + body.length;
    const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
    found.push({
      from: at.index,
      to,
      bodyFrom,
      head: at[0],
      bytes: Math.floor((body.length * 3) / 4) - padding,
    });
    head.lastIndex = to;
  }
  return found;
}

/** `text` without its embedded pictures' addresses: `![logo]()` is left, for what counts it. */
export function withoutEmbedded(text: string): string {
  const pictures = embeddedPictures(text);
  if (pictures.length === 0) return text;
  let out = '';
  let at = 0;
  for (const picture of pictures) {
    out += text.slice(at, picture.from);
    at = picture.to;
  }
  return out + text.slice(at);
}

/** A size in bytes as people read it: `812 B`, `34 KB`, `1.5 MB`. */
function sizeLabel(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

/** Six hexadecimal digits that stand for the base64 of `picture` (FNV-1a over its letters). */
function markOf(text: string, picture: EmbeddedPicture): string {
  let hash = 0x811c9dc5;
  for (let i = picture.bodyFrom; i < picture.to; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/** The stand-in for `picture`, which is in `text`: `data:image/png;base64,…(96 KB #3fa9c1)`. */
export function standInOf(text: string, picture: EmbeddedPicture): string {
  return `${picture.head}…(${sizeLabel(picture.bytes)} #${markOf(text, picture)})`;
}

/** `text` with each embedded picture's address shown as its stand-in. */
export function hideEmbedded(text: string): string {
  const pictures = embeddedPictures(text);
  if (pictures.length === 0) return text;
  let out = '';
  let at = 0;
  for (const picture of pictures) {
    out += text.slice(at, picture.from) + standInOf(text, picture);
    at = picture.to;
  }
  return out + text.slice(at);
}

/**
 * `text`, written by someone who read `doc` through `hideEmbedded`, with each stand-in in it put
 * back as the picture's address in `doc`: so that an edit made of it keeps the picture, and finds
 * the text that it says. A stand-in that no picture of `doc` has, or that says another head than its
 * picture has, is a problem, said in a sentence for the one who wrote it.
 */
export function expandStandIns(text: string, doc: string): { text: string } | { error: string } {
  if (!text.includes('…(')) return { text };
  let held: Map<string, EmbeddedPicture> | null = null;
  let out = '';
  let at = 0;
  for (const found of text.matchAll(new RegExp(STAND_IN.source, STAND_IN.flags))) {
    const [whole = '', head = '', mark = ''] = found;
    if (held === null) {
      held = new Map();
      for (const picture of embeddedPictures(doc)) {
        held.set(markOf(doc, picture), picture);
      }
    }
    const picture = held.get(mark.toLowerCase());
    if (!picture) {
      return {
        error: `The picture ${whole} is not in this document. A picture's stand-in is used as the view showed it, and no other.`,
      };
    }
    if (picture.head.toLowerCase() !== head.toLowerCase()) {
      return {
        error: `The stand-in ${whole} does not say what that picture is: it starts ${picture.head}. Use it as the view showed it.`,
      };
    }
    out += text.slice(at, found.index) + doc.slice(picture.from, picture.to);
    at = found.index + whole.length;
  }
  return { text: out + text.slice(at) };
}
