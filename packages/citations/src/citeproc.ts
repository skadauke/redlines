// TRIAL (#1603), never merged: citeproc-js behind `styleOfCsl`. Where `styleOfCsl` knows the style
// (Chicago author-date, APA, numbers), the small engine of this package prints; for any other CSL
// file, or for the exact print of one of those, this module runs the style itself. The findings are
// in docs/research/citeproc.md.
//
// citeproc-js is CPAL 1.0 or AGPL (see that file for what the attribution term asks).

// @ts-expect-error citeproc-js ships no types
import CSL from 'citeproc';
import type { Bibliography, Entry } from './bibliography.ts';

interface Engine {
  updateItems(ids: string[]): void;
  makeBibliography(): [unknown, string[]] | false;
  processCitationCluster(
    citation: unknown,
    pre: unknown[],
    post: unknown[],
  ): [unknown, [number, string, string][]];
  setOutputFormat(format: string): void;
}

interface CslDate {
  'date-parts': [[number]];
}

/** A work as citeproc-js reads it (CSL JSON). */
export interface CslItem {
  id: string;
  type: string;
  title?: string;
  author?: { family: string; given?: string }[];
  editor?: { family: string; given?: string }[];
  issued?: CslDate;
  accessed?: { 'date-parts': [[number, number, number]] };
  'container-title'?: string;
  publisher?: string;
  'publisher-place'?: string;
  volume?: string;
  issue?: string;
  page?: string;
  genre?: string;
  DOI?: string;
  URL?: string;
}

const TYPES: Record<string, string> = {
  book: 'book',
  article: 'article-journal',
  chapter: 'chapter',
  paper: 'paper-conference',
  thesis: 'thesis',
  report: 'report',
  webpage: 'webpage',
  misc: 'document',
};

/** One entry of this package's bibliography as CSL JSON. */
export function cslItemOf(entry: Entry): CslItem {
  const year = entry.year ? Number(entry.year) : undefined;
  const accessed = entry.accessed?.split('-').map(Number);
  return {
    id: entry.key,
    type: TYPES[entry.type ?? 'misc'] ?? 'document',
    ...(entry.title ? { title: entry.title } : {}),
    ...(entry.authors.length > 0 ? { author: entry.authors } : {}),
    ...(entry.editors.length > 0 ? { editor: entry.editors } : {}),
    ...(year ? { issued: { 'date-parts': [[year]] } } : {}),
    ...(accessed?.length === 3
      ? {
          accessed: {
            'date-parts': [[accessed[0] ?? 0, accessed[1] ?? 1, accessed[2] ?? 1]],
          },
        }
      : {}),
    ...(entry.container ? { 'container-title': entry.container } : {}),
    ...(entry.publisher ? { publisher: entry.publisher } : {}),
    ...(entry.place ? { 'publisher-place': entry.place } : {}),
    ...(entry.volume ? { volume: entry.volume } : {}),
    ...(entry.issue ? { issue: entry.issue } : {}),
    ...(entry.pages ? { page: entry.pages } : {}),
    ...(entry.genre ? { genre: entry.genre } : {}),
    ...(entry.doi ? { DOI: entry.doi } : {}),
    ...(entry.url ? { URL: entry.url } : {}),
  };
}

/** A style run by citeproc-js: its locale text comes with it (a style needs `en-US` at least). */
export function citeprocEngine(bib: Bibliography, style: string, locale: string): Engine {
  const items = new Map([...bib].map(([key, entry]) => [key, cslItemOf(entry)]));
  const sys = {
    retrieveLocale: () => locale,
    retrieveItem: (id: string) => items.get(id),
  };
  const engine = new (CSL as unknown as { Engine: new (...a: unknown[]) => Engine }).Engine(
    sys,
    style,
  );
  engine.setOutputFormat('text');
  return engine;
}

/** The list of works cited for `keys`, one string per work, as the style prints it. */
export function citeprocBibliography(engine: Engine, keys: string[]): string[] {
  engine.updateItems(keys);
  const made = engine.makeBibliography();
  return made ? made[1].map((entry) => entry.replace(/\s+$/, '')) : [];
}

/** The text of one citation of `keys` (a bracket, `[@a; @b]`), as the style prints it. */
export function citeprocCitation(engine: Engine, keys: string[], at = 0): string {
  const citation = {
    citationID: `c${at}`,
    citationItems: keys.map((id) => ({ id })),
    properties: { noteIndex: 0 },
  };
  const [, rows] = engine.processCitationCluster(citation, [], []);
  return rows[0]?.[1] ?? '';
}
