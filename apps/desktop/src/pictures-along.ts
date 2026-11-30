// A document's pictures go along when Save As puts it in another folder (#1350). The app copies
// them (`carry_images`, src-tauri/src/image_files.rs): to the same path beside the new document
// when the link stays inside the document's folder, so that the link stays as it is, and into the
// new place's folder for images when it leads out, with the link written anew. The originals stay:
// another document may show them. A picture outside the document's project, which the preview shows
// from anywhere in the home folder (#1557), goes only when the person says so: a notification asks.
// This holds what the page decides: which links are local pictures, what the notification says, and
// what follows the answer.

import type { Notification, NotificationOptions } from './ui/notifications.ts';
import { PASSING_MS } from './ui/notifications.ts';

/** Pictures outside the project that a document links to, in one folder (`OutsideIn` in image_files.rs). */
export interface OutsideIn {
  /** The folder, written from the home folder (`~/shared`) where it is in it. */
  folder: string;
  /** The links, as the document writes them. */
  links: string[];
}

/** What the app did (`Carried` in image_files.rs). */
export interface Carried {
  /** The links whose path had to change: as the document wrote it, and as it is now. */
  relinked: { from: string; to: string }[];
  /** How many pictures were copied. */
  copied: number;
  /** A sentence for each picture that couldn't be. */
  refused: string[];
  /** Pictures outside the project that were left where they are, which the person is asked about. */
  outside: OutsideIn[];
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

/**
 * What the notification asks before pictures from outside the document's folder go along with Save
 * As or Move To (#1557): how many, where from, and whether to copy them. Null when there are none.
 */
export function outsideCarryText(outside: readonly OutsideIn[]): string | null {
  const places = outside
    .map(({ folder, links }) => ({ folder, count: links.length }))
    .filter(({ count: n }) => n > 0);
  const total = places.reduce((sum, { count: n }) => sum + n, 0);
  if (total === 0) return null;
  if (total === 1) {
    return `A picture this document links to is outside its folder, in ${places[0]!.folder}. Copy it to the new folder?`;
  }
  const where = places.length === 1 ? `, in ${places[0]!.folder}` : `: ${placesText(places)}`;
  return `${total} pictures this document links to are outside its folder${where}. Copy them to the new folder?`;
}

/** What carrying the pictures along needs of the page. */
export interface Along {
  /**
   * Has the app copy the pictures of `links` along (`carry_images`); with `outside`, those outside
   * the project too, which it leaves alone and tells of otherwise.
   */
  carry(links: string[], outside: boolean): Promise<Carried>;
  /** Writes the links anew in the document, as an edit, and says how many changed. */
  relink(links: ReadonlyMap<string, string>): number;
  /** Shows a notification. */
  show(options: NotificationOptions): void;
  /** Whether the window still holds the document at `path`: it may have given way to another. */
  holds(path: string): boolean;
}

/**
 * Takes the pictures of `links` along to the document now at `to`: the app copies them, the links
 * that had to change are written anew, and a notification says what was done. Pictures from
 * outside the project are not copied: the notification asks, and its Copy button has the app copy
 * them (#1557). Resolves to whether a link changed.
 */
export async function carryAlong(
  along: Along,
  to: string,
  links: string[],
  outside = false,
): Promise<boolean> {
  if (links.length === 0) return false;
  let carried: Carried;
  try {
    carried = await along.carry(links, outside);
  } catch (error) {
    // Said, and stays: the new file's pictures are missing until they are copied by hand.
    console.error('Could not take the pictures along', error);
    along.show({ text: PICTURES_NOT_CARRIED, key: 'pictures-along', kind: 'warning' });
    return false;
  }
  if (!along.holds(to)) return false;
  const relink = new Map(carried.relinked.map(({ from, to: now }) => [from, now]));
  const changed = relink.size > 0 ? along.relink(relink) : 0;
  const text = carriedText(carried, changed);
  const ask = outsideCarryText(carried.outside);
  if (ask) {
    along.show({
      text: [text, ask].filter(Boolean).join(' '),
      key: 'pictures-along',
      kind: 'ask',
      action: {
        label: 'Copy',
        run: (card: Notification) => {
          card.setBusy(true);
          const wanted = carried.outside.flatMap(({ links: each }) => each);
          void carryAlong(along, to, wanted, true).finally(() => card.close());
        },
      },
    });
  } else if (text) {
    // What was copied passes by, as news; a picture left behind stays said until it is read.
    const left = carried.refused.length > 0;
    along.show({
      text,
      key: 'pictures-along',
      kind: left ? 'warning' : 'news',
      ...(left ? {} : { timeout: PASSING_MS }),
    });
  }
  return changed > 0;
}

/** A folder pictures were found in, and how many (`FoundIn` in image_files.rs). */
interface FoundIn {
  /** Written from the home folder (`~/old/project`) where it is in it. */
  folder: string;
  count: number;
}

/** What Find Pictures… did (`Found` in image_files.rs). */
export interface Found extends Omit<Carried, 'outside'> {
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
