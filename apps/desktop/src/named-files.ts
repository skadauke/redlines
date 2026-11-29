// The files a document names and reads with it: its bibliography, its CSL style and the files it
// includes (`{{< include _part.qmd >}}`). Each is found as a local image is, relative to the
// document and only inside its project, and the app gives the window its text alone
// (`read_named_file`), for the editor and for Export to Word alike. A bibliography isn't a
// document, which is all the window may open (`allow_document`), so it was never read (#1353).

import type { BibliographyTrouble } from '@redlines/editor';
import type { Host } from './host.ts';
import { basename } from './host.ts';

interface NamedFileParts {
  /**
   * Waits until the document's project is known: a file asked for before that waits for it, and
   * isn't "not found" for being early (#1175).
   */
  ready(): Promise<void>;
  /** The file that a path as the document writes it names, or null where it names none. */
  resolve(path: string): string | null;
  host: Pick<Host, 'readNamed'>;
}

/** Reads a file the document names, by the path it writes: its text, or null where it can't. */
export function namedFileReader(parts: NamedFileParts): (path: string) => Promise<string | null> {
  return async (path) => {
    await parts.ready();
    const file = parts.resolve(path);
    if (file === null) return null;
    try {
      return await parts.host.readNamed(file);
    } catch {
      return null;
    }
  };
}

/** A list of names as a sentence says it: “a.bib”, “a.bib” and “b.bib”, … */
function names(paths: string[]): string {
  const quoted = paths.map((path) => `“${basename(path)}”`);
  return quoted.length < 2
    ? (quoted[0] ?? '')
    : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1) ?? ''}`;
}

/**
 * What the window says of the files named for a document's citations that it can't use
 * (`onBibliographyUnread`): without a bibliography, or with one that holds no entry that can be
 * read, citations show their keys, and without its style they are printed in the default one.
 */
export function unreadMessage(files: BibliographyTrouble[]): string {
  const style = (path: string) => /\.csl$/i.test(path);
  const unread = files.filter((file) => file.problem === 'unread').map((file) => file.path);
  const empty = files.filter((file) => file.problem === 'empty').map((file) => file.path);
  const bibliographies = unread.filter((path) => !style(path));
  const styles = unread.filter(style);
  const lines: string[] = [];
  if (bibliographies.length > 0) {
    const what = bibliographies.length === 1 ? 'the bibliography' : 'the bibliographies';
    lines.push(`Couldn’t read ${what} ${names(bibliographies)}, so citations show their keys.`);
  }
  if (empty.length > 0) {
    const has = empty.length === 1 ? 'has' : 'have';
    lines.push(
      `${names(empty)} ${has} no entries Redlines can read, so citations show their keys.`,
    );
  }
  if (styles.length > 0) {
    lines.push(`Couldn’t read the style ${names(styles)}, so citations use Chicago author-date.`);
  }
  return lines.join(' ');
}
