// A document's pictures go along when Save As puts it in another folder (#1350). The app copies
// them (`carry_images`, src-tauri/src/image_files.rs): to the same path beside the new document
// when the link stays inside the document's folder, so that the link stays as it is, and into the
// new place's folder for images when it leads out, with the link written anew. The originals stay:
// another document may show them. This holds what the page decides: which links are local
// pictures, and what the notification says.

/** What the app did (`Carried` in image_files.rs). */
export interface Carried {
  /** The links whose path had to change: as the document wrote it, and as it is now. */
  relinked: { from: string; to: string }[];
  /** How many pictures were copied. */
  copied: number;
  /** A sentence for each picture that couldn't be. */
  refused: string[];
}

/**
 * The links of `sources` (the document's image addresses, `imageSources`) that name a file: not a
 * web address or any other with a scheme, not data, not a fragment.
 */
export function localPictureLinks(sources: readonly string[]): string[] {
  return sources.filter(
    (src) =>
      src !== '' &&
      !src.startsWith('#') &&
      !src.startsWith('//') &&
      !/^[a-z][a-z0-9+.-]*:/i.test(src),
  );
}

/** What a notification says when the pictures couldn't be copied at all. */
export const PICTURES_NOT_CARRIED =
  'Couldn’t copy the pictures. The new file’s pictures will show as missing.';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What the notification says of `carried`, with `changed` links written anew in the document; null
 * when nothing was copied, changed or refused.
 */
export function carriedText(carried: Carried, changed: number): string | null {
  const parts: string[] = [];
  if (carried.copied > 0) {
    parts.push(`Copied ${count(carried.copied, 'picture', 'pictures')} to the new folder.`);
  }
  if (changed > 0) {
    parts.push(
      changed === 1
        ? 'One link now points to its copy.'
        : `${changed} links now point to their copies.`,
    );
  }
  parts.push(...carried.refused);
  return parts.length === 0 ? null : parts.join(' ');
}

/** A folder pictures were found in, and how many (`FoundIn` in image_files.rs). */
export interface FoundIn {
  /** Written from the home folder (`~/old/project`) where it is in it. */
  folder: string;
  count: number;
}

/** What Find Pictures… did (`Found` in image_files.rs). */
export interface Found extends Carried {
  /** How many of the missing pictures it found, and linked or copied. */
  found: number;
  /** How many pictures were missing. */
  missing: number;
  /** It stopped looking before it had looked everywhere. */
  stopped: boolean;
  /** Missing pictures whose name it found more than once, in files that differ. */
  ambiguous: number;
  /** Where the pictures it found came from. */
  from: FoundIn[];
  /** Pictures found outside the project and not copied yet: copying them is asked first. */
  outside: FoundIn[];
}

/** The folders of `places`, with how many in each when there is more than one folder. */
function placesText(places: readonly FoundIn[]): string {
  if (places.length === 1) return places[0]!.folder;
  const each = places.map(({ folder, count: n }) => `${n} in ${folder}`);
  return each.length === 2
    ? each.join(' and ')
    : `${each.slice(0, -1).join(', ')} and ${each.at(-1)}`;
}

/**
 * What the notification asks before pictures found outside the project are copied beside the
 * document: "Found 2 in ~/old/project. Copy them here?". Null when there are none.
 */
export function outsideText(outside: readonly FoundIn[]): string | null {
  const total = outside.reduce((sum, { count: n }) => sum + n, 0);
  if (total === 0) return null;
  const where = outside.length === 1 ? `${total} in ${outside[0]!.folder}` : placesText(outside);
  return `Found ${where}. Copy ${total === 1 ? 'it' : 'them'} here?`;
}

/** What the notification says of a document opened with `missing` pictures not where they were. */
export function missingText(missing: number): string {
  return missing === 1
    ? '1 picture in this document isn’t where its link says.'
    : `${missing} pictures in this document aren’t where their links say.`;
}

/** What the notification says of what Find Pictures… found, with `changed` links written anew. */
export function foundText(found: Found, changed: number): string {
  const parts: string[] = [];
  if (found.found === 0) {
    parts.push('Couldn’t find them in the folders this document was in, or in its project.');
  } else {
    const how =
      found.found === found.missing
        ? count(found.found, 'picture', 'pictures')
        : `${found.found} of ${count(found.missing, 'picture', 'pictures')}`;
    const where = found.from.length > 0 ? ` in ${placesText(found.from)}` : '';
    parts.push(`Found ${how}${where}.`);
    if (found.copied > 0) parts.push(`Copied ${found.copied} beside the document.`);
    if (changed > 0) {
      parts.push(
        changed === 1 ? 'One link now points to it.' : `${changed} links now point to them.`,
      );
    }
  }
  if (found.ambiguous > 0) {
    parts.push(
      found.ambiguous === 1
        ? 'One has copies that differ, so it stays missing.'
        : `${found.ambiguous} have copies that differ, so they stay missing.`,
    );
  }
  if (found.stopped) parts.push('It stopped looking before it had looked everywhere.');
  parts.push(...found.refused);
  return parts.join(' ');
}
