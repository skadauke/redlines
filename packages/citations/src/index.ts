export { parseBibliography, parseBibtex, parseCslJson } from './bibliography.ts';
export type { Bibliography, Entry, EntryType, Name } from './bibliography.ts';
export {
  bracketPieces,
  formatBracket,
  formatNarrative,
  isEscaped,
  isLocator,
  makeContext,
  narrativePieces,
  parseBracket,
  styleOfCsl,
  unescapeAt,
  substituteOfCsl,
} from './format.ts';
export type { Context, Item, Piece, StyleName, Substitute } from './format.ts';
export {
  CROSSREF,
  DATACITE,
  PUBMED,
  SOURCES,
  bibliographyFieldEdit,
  bibtexOf,
  crossrefSearchUrl,
  crossrefWorkUrl,
  dataciteSearchUrl,
  dataciteWorkUrl,
  describeWork,
  doiOf,
  inlineReferenceIds,
  keyOfDoi,
  parseCrossrefSearch,
  parseCrossrefWork,
  parseDataciteSearch,
  parseDataciteWork,
  parsePubmedSearch,
  parsePubmedSummary,
  pmidOf,
  pubmedDoiTerm,
  pubmedSearchUrl,
  pubmedSummaryUrl,
  suggestKey,
} from './lookup.ts';
export type { Source, TextEdit, Work } from './lookup.ts';
export { formatReference, referenceList } from './references.ts';
export type { Reference, Run } from './references.ts';

/** The bibliography files and style that a document's front matter names. */
export interface BibliographyRefs {
  files: string[];
  csl?: string;
}

/** What the front matter (the YAML between the first two `---` lines) says of its bibliography. */
export function bibliographyRefs(text: string): BibliographyRefs | undefined {
  if (!/^---[ \t]*\r?\n/.test(text)) return undefined;
  const end = /\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text.slice(3));
  if (!end) return undefined;
  const lines = text.slice(text.indexOf('\n') + 1, 3 + end.index).split(/\r?\n/);
  const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, '$2');
  const files: string[] = [];
  let csl: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const found = /^(bibliography|csl)\s*:\s*(.*)$/.exec(lines[i] ?? '');
    if (!found) continue;
    const rest = (found[2] ?? '').trim();
    const values: string[] = [];
    if (rest.startsWith('[')) {
      values.push(
        ...rest
          .replace(/^\[|\]$/g, '')
          .split(',')
          .map(unquote),
      );
    } else if (rest) values.push(unquote(rest));
    else {
      for (let j = i + 1; j < lines.length; j++) {
        const item = /^\s*-\s+(.*)$/.exec(lines[j] ?? '');
        if (!item) break;
        values.push(unquote(item[1] ?? ''));
      }
    }
    const names = values.filter(Boolean);
    if (found[1] === 'csl') csl = names[0];
    else files.push(...names);
  }
  return files.length > 0 ? { files, ...(csl ? { csl } : {}) } : undefined;
}

/** What the front matter says of the list of works cited. */
export interface ListOptions {
  /** The keys `nocite` adds to the list; `*` for every work of the bibliography. */
  nocite: string[];
  /** `suppress-bibliography: true`: no list is printed. */
  suppress: boolean;
  /** `reference-section-title`: a heading over the list, which Quarto prints. */
  title?: string;
}

/** The front matter's `nocite`, `suppress-bibliography` and `reference-section-title`. */
export function listOptions(text: string): ListOptions {
  const options: ListOptions = { nocite: [], suppress: false };
  if (!/^---[ \t]*\r?\n/.test(text)) return options;
  const end = /\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text.slice(3));
  if (!end) return options;
  const lines = text.slice(text.indexOf('\n') + 1, 3 + end.index).split(/\r?\n/);
  const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, '$2');
  for (let i = 0; i < lines.length; i++) {
    const found = /^(nocite|suppress-bibliography|reference-section-title)\s*:\s*(.*)$/.exec(
      lines[i] ?? '',
    );
    if (!found) continue;
    const rest = (found[2] ?? '').trim();
    if (found[1] === 'suppress-bibliography') options.suppress = /^(?:true|yes|on)$/i.test(rest);
    else if (found[1] === 'reference-section-title') {
      const title = unquote(rest);
      if (title) options.title = title;
    } else {
      // A value on the line, or a block of the lines indented under it (`nocite: |`).
      const block = [rest];
      for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j] ?? ''); j++) {
        block.push(lines[j] ?? '');
      }
      for (const key of block.join(' ').matchAll(/@(\*|\w(?:[\w:.#$%&+?<>~/-]*\w)?)/g)) {
        options.nocite.push(key[1] ?? '');
      }
    }
  }
  return options;
}
