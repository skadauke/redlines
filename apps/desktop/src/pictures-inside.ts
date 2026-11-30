// Pictures inside the text (#1604). Redlines keeps a document's pictures as files beside it: they
// show on GitHub, cost an agent nothing to read and change one line of a diff. Two things follow
// from that, and this holds the page's side of both:
//
//  - File › Save a Copy with Pictures Inside…, a one-file copy for sending, each picture written as
//    a `data:` address. The document itself is unchanged.
//  - A document that opens with pictures already inside (a Word import of older builds, a paste
//    from another program) is offered, quietly, to save them as files (**Save as Files**), as one
//    edit that one Undo takes back, which Track Changes does not mark: the pictures don't change.

import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { imageSources, imageSrcsText, setImageSrcs } from '@redlines/editor';
import type { Host } from './host.ts';
import { dirname } from './host.ts';
import { localPictureLinks } from './pictures-along.ts';
import { PASSING_MS, type NotificationOptions } from './ui/notifications.ts';

/** The types a picture is written inside the text with, by the extension of its file. */
const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

/** The extension a picture of a type is saved with. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/tiff': 'tiff',
};

const startsWith = (bytes: Uint8Array, ...head: number[]) =>
  head.every((byte, at) => bytes[at] === byte);

/** The type of a picture, by its first bytes, and by the extension of its link where they say nothing. */
export function pictureType(bytes: Uint8Array, link: string): string {
  if (startsWith(bytes, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (startsWith(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (startsWith(bytes, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (startsWith(bytes, 0x42, 0x4d)) return 'image/bmp';
  if (startsWith(bytes, 0x52, 0x49, 0x46, 0x46) && startsWith(bytes.subarray(8), 0x57, 0x45)) {
    return 'image/webp';
  }
  const named = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(link)?.[1]?.toLowerCase();
  return (named && TYPES[named]) || 'image/png';
}

/** The bytes of a picture as a `data:` address. */
export function toDataUri(bytes: Uint8Array, type: string): string {
  let binary = '';
  // In chunks: one call with every byte would overflow the stack for a large picture.
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

/** What a `data:` picture holds: its type, and its bytes; null for an address that is no picture. */
export function fromDataUri(uri: string): { type: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/[a-z0-9.+-]+)((?:;[a-z0-9=.+-]+)*?)(;base64)?,(.*)$/is.exec(uri);
  if (!match) return null;
  const [, type, , base64, data] = match;
  try {
    const text = base64 ? atob(decodeURIComponent(data!)) : decodeURIComponent(data!);
    return {
      type: type!.toLowerCase(),
      bytes: Uint8Array.from(text, (char) => char.charCodeAt(0)),
    };
  } catch {
    return null;
  }
}

/** The addresses of `sources` that are pictures written inside the text, each once. */
export function embeddedSources(sources: readonly string[]): string[] {
  return [...new Set(sources.filter((src) => /^data:image\//i.test(src)))];
}

/** The name of the copy: `Report (Pictures Inside).md`. */
export function copyName(name: string): string {
  const dot = /\.[A-Za-z0-9]+$/.exec(name);
  const base = dot ? name.slice(0, dot.index) : name;
  return `${base} (Pictures Inside)${dot ? dot[0] : '.md'}`;
}

/** A size as a person reads it. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the notification says of a copy that was saved, with how many pictures it holds and could not read. */
export function copySavedText(
  saved: string,
  pictures: number,
  unread: readonly string[],
  size: number,
): string {
  const parts = [`Saved “${saved}”`];
  parts[0] +=
    pictures === 0
      ? '.'
      : ` with ${count(pictures, 'picture', 'pictures')} inside (${sizeText(size)}).`;
  if (pictures > 0) {
    parts.push(
      'It is a copy for sending: GitHub doesn’t show pictures inside a file, and an agent reads every byte of them. This document is unchanged.',
    );
  }
  if (unread.length > 0) {
    const named = unread.map((link) => `“${link}”`).join(', ');
    parts.push(
      `${count(unread.length, 'picture', 'pictures')} couldn’t be read, and ${unread.length === 1 ? 'stays' : 'stay'} a link: ${named}.`,
    );
  }
  return parts.join(' ');
}

/** What the notification says of a document that opens with `count` pictures inside its text. */
export function embeddedText(n: number): string {
  return n === 1
    ? 'This document has 1 picture inside its text. It doesn’t show on GitHub, and it costs an agent many tokens to read. Files beside the document don’t.'
    : `This document has ${n} pictures inside its text. They don’t show on GitHub, and they cost an agent many tokens to read. Files beside the document don’t.`;
}

/** Where a picture is, in words: its place among the document's pictures. */
function placeText(place: number): string {
  const n = place + 1;
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `the ${n}${n % 10 > 3 ? 'th' : suffix} picture`;
}

/** What the notification says of pictures that were saved as files. */
export function savedAsFilesText(
  saved: number,
  folder: string,
  refused: readonly string[],
  pending = 0,
  /** The names of the pictures whose save failed, which stay inside the text. */
  unsaved: readonly string[] = [],
): string {
  const parts = [
    `Saved ${count(saved, 'picture', 'pictures')} as ${saved === 1 ? 'a file' : 'files'} in “${folder}”, and the text points at ${saved === 1 ? 'it' : 'them'}.`,
    'Track Changes doesn’t mark this, since the pictures don’t change. Undo takes it back.',
    ...(pending > 0
      ? [
          `${count(pending, 'picture', 'pictures')} in a pending change stay${pending === 1 ? 's' : ''} inside the text: decide the change first.`,
        ]
      : []),
    ...(unsaved.length > 0
      ? [
          `${count(unsaved.length, 'picture', 'pictures')} couldn’t be saved, and ${unsaved.length === 1 ? 'stays' : 'stay'} inside the text: ${unsaved.join(', ')}.`,
        ]
      : []),
    ...refused,
  ];
  return parts.join(' ');
}

interface CopyParts {
  host: Pick<Host, 'saveAs'>;
  state: EditorState;
  /** The document's name, and its file when it has one. */
  name: string;
  path: string | null;
  /** The bytes of the picture the document links at `src`, or undefined where it can't be read. */
  images: (src: string) => Promise<Uint8Array | undefined>;
  show(options: NotificationOptions): void;
}

/**
 * Save a Copy with Pictures Inside…: a copy of the document whose local pictures are written inside
 * its text, through a save panel. Resolves to the name it was saved as, or null when the person
 * cancelled. The document itself is not touched, and neither is the file it is saved in.
 */
export async function saveCopyWithPictures(parts: CopyParts): Promise<string | null> {
  const links = localPictureLinks(imageSources(parts.state));
  const inside = new Map<string, string>();
  let size = 0;
  const unread: string[] = [];
  for (const link of links) {
    const bytes = await parts.images(link);
    if (bytes === undefined) {
      unread.push(link);
      continue;
    }
    const uri = toDataUri(bytes, pictureType(bytes, link));
    size += uri.length;
    inside.set(link, uri);
  }
  const text = imageSrcsText(parts.state, inside);
  const saved = await parts.host.saveAs(
    text,
    copyName(parts.name),
    parts.path ? dirname(parts.path) : null,
  );
  if (saved === null) return null;
  parts.show({
    key: 'pictures-inside',
    // A copy that is saved passes by, as news; a picture it couldn't hold stays said.
    kind: unread.length === 0 ? 'news' : 'warning',
    text: copySavedText(saved.slice(saved.lastIndexOf('/') + 1), inside.size, unread, size),
    ...(unread.length === 0 ? { timeout: PASSING_MS } : {}),
  });
  return saved;
}

interface FilesParts {
  host: Pick<Host, 'addImages'>;
  view: EditorView;
  /** The document's file, which the pictures go beside. */
  path: string;
  /** The project's folder for images, as the settings name it. */
  folderName(): string;
  show(options: NotificationOptions): void;
}

/**
 * Save as Files: each picture inside the text is written as a file in the folder for images, and the
 * text points at it: one edit, one Undo, untracked since the pictures don't change. Resolves to how
 * many were saved.
 */
export async function saveEmbeddedAsFiles(parts: FilesParts): Promise<number> {
  const embedded = embeddedSources(imageSources(parts.view.state));
  const links = new Map<string, string>();
  const refused: string[] = [];
  // The pictures whose save failed (by name, or by the data that stays) and those that couldn't be read.
  const unsaved: { name: string | null; uri: string }[] = [];
  let number = 0;
  for (const [place, uri] of embedded.entries()) {
    const picture = fromDataUri(uri);
    if (!picture) {
      refused.push('One picture’s data couldn’t be read, and stays inside the text.');
      unsaved.push({ name: null, uri });
      continue;
    }
    number++;
    const name = `picture-${number}.${EXTENSIONS[picture.type] ?? 'png'}`;
    try {
      const added = await parts.host.addImages(parts.path, parts.folderName(), {
        kind: 'files',
        files: [new File([picture.bytes as BlobPart], name, { type: picture.type })],
        pasted: false,
      });
      const path = added.paths[0];
      if (path === undefined) {
        refused.push(...added.refused);
        unsaved.push({ name: placeText(place), uri });
      } else links.set(uri, path);
    } catch (error) {
      refused.push(error instanceof Error ? error.message : String(error));
      unsaved.push({ name: placeText(place), uri });
    }
  }
  const changed = links.size > 0 ? setImageSrcs(parts.view, links, { tracked: false }) : 0;
  const saved = changed > 0 ? links.size : 0;
  // A picture inside another person's pending change isn't seen as one: it stays, and is said.
  // The pictures whose save failed stay too, and are said apart, by name.
  const left = saved > 0 ? parts.view.state.doc.toString() : '';
  const failed = unsaved.reduce((n, { uri }) => n + left.split(uri).length - 1, 0);
  const pending = saved > 0 ? Math.max(0, (left.match(/data:image\//g) ?? []).length - failed) : 0;
  const unsavedNames = unsaved.flatMap(({ name }) => (name === null ? [] : [name]));
  const clean = refused.length === 0 && unsaved.length === 0 && pending === 0 && saved > 0;
  parts.show({
    key: 'pictures-embedded',
    kind: clean ? 'news' : 'warning',
    text:
      saved > 0
        ? savedAsFilesText(saved, parts.folderName(), refused, pending, unsavedNames)
        : ['Couldn’t save the pictures as files.', ...refused].join(' '),
    ...(clean ? { timeout: PASSING_MS } : {}),
  });
  return saved;
}
