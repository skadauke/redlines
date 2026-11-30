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
//  - `lighten` makes the document light: each picture's base64 is a few letters, so that an edit an
//    agent writes from a view (with stand-ins in it) is found and made in a document of its own
//    size, and not in hundreds of kilobytes, where the comparison of words takes minutes; the edit
//    is then given back as an edit to the document, which keeps every picture whole.
//
// Only base64 is found: a `data:` address in another form (text, URL-encoded SVG) is text in a link,
// and it is searched and counted as text. Whatever stands just before `data:` must not be a letter,
// a digit, `_` or `-`, so that `metadata:` is not one.

import type { TextChange } from './types.ts';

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
/** What a light document has for a picture's base64: `RL` and its mark, all base64 letters. */
const SHORT = 8;
const LIGHT = /(?<![A-Za-z0-9+/])RL([0-9a-f]{6})(?![A-Za-z0-9+/=])/g;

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

/** A document with each picture's base64 made short, and the way back (`lighten`). */
export interface LightDocument {
  /** The document, with `RL` and a mark of the picture's bytes where each base64 was. */
  text: string;
  /**
   * `text`, written by someone who read the document through `hideEmbedded`, with each stand-in in
   * it as the light document has it, so that it can be found in `text` and compared with it. A
   * stand-in that no picture has, or that says another head than its picture has, is a problem,
   * said in a sentence for the one who wrote it.
   */
  lightenText(text: string): { text: string } | { error: string };
  /** `text` of the light document, or an insertion into it, with each short base64 given back whole. */
  heavy(text: string): string;
  /**
   * Changes to `text` as changes to the document, which keeps each picture whole: positions move
   * past the base64 that was taken out, a change that starts or ends inside a short base64 is made
   * wider, to the whole of it (the letters of it that the change did not take are in what it
   * inserts), and each picture an insertion holds is given back.
   */
  toDocument(changes: readonly TextChange[]): TextChange[];
}

/**
 * The light document of `doc`. A format function that reads a document and compares words, or
 * looks for a quotation, takes time in the length of its longest word, and one picture is a word of
 * a hundred thousand letters: an edit that holds it takes seconds, and one for a larger picture
 * does not end. Made on the light document, it takes what it takes for the rest of the text.
 */
export function lighten(doc: string): LightDocument {
  const pictures = embeddedPictures(doc);
  const marks = pictures.map((picture) => markOf(doc, picture));
  const byMark = new Map<string, EmbeddedPicture>();
  pictures.forEach((picture, i) => byMark.set(marks[i]!, picture));
  let text = '';
  let at = 0;
  const lightFrom: number[] = [];
  pictures.forEach((picture, i) => {
    text += doc.slice(at, picture.bodyFrom);
    lightFrom.push(text.length);
    text += `RL${marks[i]}`;
    at = picture.to;
  });
  text += doc.slice(at);

  const heavy = (inserted: string): string =>
    inserted.includes('RL')
      ? inserted.replace(LIGHT, (whole: string, mark: string) => {
          const picture = byMark.get(mark);
          return picture ? doc.slice(picture.bodyFrom, picture.to) : whole;
        })
      : inserted;

  const lightenText = (written: string): { text: string } | { error: string } => {
    if (!written.includes('…(')) return { text: written };
    let out = '';
    let from = 0;
    for (const found of written.matchAll(new RegExp(STAND_IN.source, STAND_IN.flags))) {
      const [whole = '', head = '', mark = ''] = found;
      const picture = byMark.get(mark.toLowerCase());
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
      out += `${written.slice(from, found.index)}${picture.head}RL${mark.toLowerCase()}`;
      from = found.index + whole.length;
    }
    return { text: out + written.slice(from) };
  };

  /** The short base64 that `at` is strictly inside of, where it starts and ends in `text`. */
  const insideOf = (at: number): { from: number; to: number } | undefined => {
    for (const start of lightFrom) {
      if (at <= start) return undefined;
      if (at < start + SHORT) return { from: start, to: start + SHORT };
    }
    return undefined;
  };

  /** Where a place of `text`, outside every short base64, is in the document. */
  const position = (light: number): number => {
    let shift = 0;
    for (const [i, picture] of pictures.entries()) {
      // A place after a short base64 is as much further on as the base64 was longer.
      if (light < lightFrom[i]! + SHORT) break;
      shift += picture.to - picture.bodyFrom - SHORT;
    }
    return light + shift;
  };

  return {
    text,
    lightenText,
    heavy,
    toDocument: (changes) =>
      changes.map((change) => {
        // A change that starts or ends inside a short base64 is made to the whole of it, with the
        // letters it did not take: a picture is given back whole, or it is no more, and never a
        // part of it (a diff of characters can start a change after the `RL` of two marks).
        const from = insideOf(change.from)?.from ?? change.from;
        const to = insideOf(change.to)?.to ?? change.to;
        const insert = text.slice(from, change.from) + change.insert + text.slice(change.to, to);
        return { from: position(from), to: position(to), insert: heavy(insert) };
      }),
  };
}
