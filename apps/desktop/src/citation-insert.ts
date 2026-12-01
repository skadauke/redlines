// Insert Citation (#1603): from a DOI, or from words searched in Crossref, DataCite or PubMed, a
// work is added to the document's bibliography and cited at the caret. This file is the work of it,
// with no page in it:
// the sheet (ui/citation-sheet.ts) asks `findWorks`, shows what it finds, and calls `addWork` for the
// one picked. The lookup goes to the service the person chose, only when they ask (`host.lookupCitation`).

import {
  bibliographyFieldEdit,
  bibliographyRefs,
  bibtexOf,
  crossrefSearchUrl,
  crossrefWorkUrl,
  dataciteSearchUrl,
  dataciteWorkUrl,
  doiOf,
  inlineReferenceIds,
  keyOfDoi,
  parseBibliography,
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
  SOURCES,
  suggestKey,
} from '@redlines/citations';
import type { Bibliography, Source, TextEdit, Work } from '@redlines/citations';
import type { Host } from './host.ts';

/** The bibliography a document that names none gets, beside it. */
export const DEFAULT_BIBLIOGRAPHY = 'references.bib';

/** The name of a service, as the sheet and its lines say it. */
export const sourceName = (source: Source): string =>
  SOURCES.find((each) => each.id === source)?.name ?? source;

const NO_DOI = (source: Source) => `${sourceName(source)} has no work with that DOI.`;

/**
 * What the person typed, looked up in the service they chose (Crossref, unless they chose another):
 * a DOI is one work, words are the first few that match, and PubMed also takes its own number. A
 * service is asked only for the lookup of the one it is, so that what is typed goes to no other.
 */
export async function findWorks(
  host: Pick<Host, 'lookupCitation'>,
  input: string,
  source: Source = 'crossref',
): Promise<Work[]> {
  const text = input.trim();
  if (text === '') return [];
  const doi = doiOf(text);
  const pmid = pmidOf(text);
  if (source === 'pubmed') {
    const ids = pmid
      ? [pmid]
      : parsePubmedSearch(
          await host.lookupCitation(pubmedSearchUrl(doi ? pubmedDoiTerm(doi) : text)),
        );
    if (ids.length === 0) return [];
    const works = parsePubmedSummary(await host.lookupCitation(pubmedSummaryUrl(ids)));
    return doi ? works.map((work) => ({ ...work, doi: work.doi ?? doi })) : works;
  }
  if (pmid) throw new Error('That is a PubMed number. Choose PubMed to look it up.');
  if (source === 'datacite') {
    if (!doi) return parseDataciteSearch(await host.lookupCitation(dataciteSearchUrl(text)));
    const work = parseDataciteWork(await host.lookupCitation(dataciteWorkUrl(doi)));
    if (!work) throw new Error(NO_DOI(source));
    return [{ ...work, doi: work.doi ?? doi }];
  }
  if (doi) {
    const work = parseCrossrefWork(await host.lookupCitation(crossrefWorkUrl(doi)));
    if (!work) throw new Error(NO_DOI(source));
    return [{ ...work, doi: work.doi ?? doi }];
  }
  return parseCrossrefSearch(await host.lookupCitation(crossrefSearchUrl(text)));
}

/** What `addWork` needs of the window. */
export interface Adding {
  host: Pick<Host, 'readNamed' | 'appendBibliography'>;
  /** The document's text. */
  text: () => string;
  /** The file that a path as the document writes it names (as an include's is); null where none. */
  resolve: (path: string) => string | null;
}

/** What adding a work comes to: the key to cite it by, and what is left to write. */
export interface Added {
  key: string;
  /** The `bibliography:` line, for a document that names no bibliography. */
  field?: TextEdit;
  /** The bibliography's path as the document writes it. */
  file: string;
  /** The bibliography already had the work (by its DOI), so nothing is written to it. */
  reused: boolean;
}

/** An `Added` that has not been written yet: `write` adds the entry to the bibliography. */
export interface Prepared extends Added {
  write: () => Promise<void>;
}

/**
 * Works out where `work` goes and under which key, and writes nothing: the document's first BibTeX
 * bibliography takes it (a document that names none gets `references.bib` beside it, with the field
 * to name it), under a key that no work of any of its bibliographies, nor an inline `references:`,
 * has; or the work is found there already by its DOI. The caller puts the citation in the
 * document, and then calls `write`, so that a citation that is refused leaves no entry behind.
 * Rejects with a line to show the person.
 */
export async function prepareWork(adding: Adding, work: Work): Promise<Prepared> {
  const doc = adding.text();
  const refs = bibliographyRefs(doc);
  // The first BibTeX file takes it; a bibliography of CSL JSON alone has no place for an entry.
  const file = refs ? refs.files.find((path) => /\.(?:bib|bibtex)$/i.test(path)) : undefined;
  if (refs && !file) {
    throw new Error('Citations are added to a BibTeX (.bib) bibliography, and this one has none.');
  }
  const field = refs ? undefined : bibliographyFieldEdit(doc, DEFAULT_BIBLIOGRAPHY);
  const target = file ?? DEFAULT_BIBLIOGRAPHY;
  const bib: Bibliography = new Map();
  for (const path of refs?.files ?? [target]) {
    const resolved = adding.resolve(path);
    if (resolved === null) continue;
    try {
      for (const [key, entry] of parseBibliography(path, await adding.host.readNamed(resolved))) {
        bib.set(key, entry);
      }
    } catch {
      // Not there yet (or not readable): the write makes the file, or says it can't.
    }
  }
  const resolved = adding.resolve(target);
  if (resolved === null) {
    throw new Error(`Couldn’t add to “${target}”: it is outside the project.`);
  }
  const known = work.doi ? keyOfDoi(bib, work.doi) : undefined;
  const more = field ? { field } : {};
  if (known)
    return { key: known, file: target, reused: true, ...more, write: () => Promise.resolve() };
  const taken = new Set([...bib.keys(), ...inlineReferenceIds(doc)]);
  const key = suggestKey(work, taken);
  return {
    key,
    file: target,
    reused: false,
    ...more,
    write: () => adding.host.appendBibliography(resolved, bibtexOf(key, work)),
  };
}

/** `prepareWork`, and the write at once. */
export async function addWork(adding: Adding, work: Work): Promise<Added> {
  const { write, ...added } = await prepareWork(adding, work);
  await write();
  return added;
}
