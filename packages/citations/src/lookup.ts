// Insert Citation's facts: a DOI or a search, in Crossref, DataCite or PubMed, turned into a BibTeX
// entry for the document's bibliography. Nothing here touches the network or a file: it builds the
// addresses to ask (those three services' hosts only), reads the answers, and writes the entry and
// its key. The app asks the
// address, after the person does, and appends the text to the `.bib` file.
//
// The design follows the Quarto visual editor's (https://github.com/quarto-dev/quarto, MIT,
// Copyright (C) Posit Software, PBC): a DOI is looked up where the person types one, a search of
// Crossref lists works to pick from, and the chosen work is written to the bibliography under a
// key of its first author's family name and its year (`suggestCiteId`, `createUniqueCiteId` in
// `packages/editor/src/api/cite.ts`), lettered `a`, `b`, … when the key is taken. The code is
// written here, from that design, and the notice is in the app's third-party notices.

import type { Bibliography } from './bibliography.ts';

/** A work as Crossref describes it, which is all of it the entry keeps. */
export interface Work {
  /** Crossref's own kind of work: `journal-article`, `book`, `book-chapter`, … */
  type: string;
  title: string;
  authors: { family: string; given?: string }[];
  editors: { family: string; given?: string }[];
  year?: string;
  /** The journal, or the book or proceedings a chapter or paper is in. */
  container?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  doi?: string;
  url?: string;
  /** The work's number in PubMed, for a work found there. */
  pmid?: string;
}

/** Where a work is looked up: each is one service, asked only when the person chooses it. */
export type Source = 'crossref' | 'datacite' | 'pubmed';

export const SOURCES: readonly { id: Source; name: string }[] = [
  { id: 'crossref', name: 'Crossref' },
  { id: 'datacite', name: 'DataCite' },
  { id: 'pubmed', name: 'PubMed' },
];

/** The DOI a person typed or pasted: bare, as `doi:…`, or as an address; undefined for anything else. */
export function doiOf(text: string): string | undefined {
  // An address may carry a query or a fragment (`?utm=a`), which no DOI of a link does.
  const given = text.trim().replace(/^doi:\s*/i, '');
  const bare = /^https?:\/\//i.test(given) ? given.replace(/[?#].*$/s, '') : given;
  const found = /\b(10\.\d{4,9}\/[^\s"<>]+)/i.exec(bare) ?? undefined;
  if (!found) return undefined;
  // A DOI at the end of a sentence or in brackets doesn't own the mark that follows it.
  const doi = (found[1] ?? '').replace(/[.,;:)\]}>]+$/, '');
  return /^10\.\d{4,9}\/.+/.test(doi) ? doi : undefined;
}

/** The only host a lookup asks. */
export const CROSSREF = 'https://api.crossref.org';

/** What a search asks of Crossref, so that each answer is small. */
const SELECT =
  'type,title,author,editor,issued,container-title,volume,issue,page,publisher,DOI,URL';

/** The address of one work by its DOI. */
export const crossrefWorkUrl = (doi: string): string =>
  `${CROSSREF}/works/${encodeURIComponent(doi)}`;

/** The address of a search for works by words (a title, an author, a year), `rows` at most. */
export const crossrefSearchUrl = (query: string, rows = 6): string =>
  `${CROSSREF}/works?query.bibliographic=${encodeURIComponent(query.trim())}&rows=${rows}&select=${SELECT}`;

/** The host of DataCite's API, which registers the DOIs of datasets, software and many repositories. */
export const DATACITE = 'https://api.datacite.org';

/** The address of one work by its DOI at DataCite. */
export const dataciteWorkUrl = (doi: string): string =>
  `${DATACITE}/dois/${encodeURIComponent(doi)}`;

/** The address of a search of DataCite for works by words, `rows` at most. */
export const dataciteSearchUrl = (query: string, rows = 6): string =>
  `${DATACITE}/dois?query=${encodeURIComponent(query.trim())}&page%5Bsize%5D=${rows}`;

/** The host and folder of NCBI's E-utilities, which answer for PubMed. */
export const PUBMED = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

/** The PubMed number a person typed: bare, as `PMID: …`, or as the address of a PubMed page. */
export function pmidOf(text: string): string | undefined {
  const given = text.trim();
  const found =
    /^(?:pmid\s*:?\s*)?(\d{1,9})$/i.exec(given) ??
    /^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{1,9})\/?(?:[?#].*)?$/i.exec(given) ??
    /^https?:\/\/(?:www\.)?ncbi\.nlm\.nih\.gov\/pubmed\/(\d{1,9})\/?(?:[?#].*)?$/i.exec(given);
  return found?.[1];
}

/** The address of a search of PubMed for the numbers of works, `rows` at most. */
export const pubmedSearchUrl = (term: string, rows = 6): string =>
  `${PUBMED}/esearch.fcgi?db=pubmed&retmode=json&retmax=${rows}&term=${encodeURIComponent(term.trim())}`;

/** What PubMed is asked to find the work of a DOI by: its article identifier. */
export const pubmedDoiTerm = (doi: string): string => `"${doi}"[AID]`;

/** The address of the summaries of works by their PubMed numbers (digits only; others are left out). */
export const pubmedSummaryUrl = (ids: readonly string[]): string =>
  `${PUBMED}/esummary.fcgi?db=pubmed&retmode=json&id=${ids.filter((id) => /^\d{1,9}$/.test(id)).join(',')}`;

const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Text with the markup Crossref leaves in titles (`<i>`, `<jats:sub>`) and its entities taken out. */
function plain(text: string): string {
  // Tags come out before the entities are decoded and again after, so that `&lt;img&gt;` can't
  // leave markup in a title.
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      const code = name.startsWith('#x')
        ? parseInt(name.slice(2), 16)
        : name.startsWith('#')
          ? Number(name.slice(1))
          : undefined;
      if (code === undefined) return entities[name.toLowerCase()] ?? whole;
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A DOI or an address as the service gives it: only trimmed, since `<` can be a DOI's own character. */
const verbatim = (value: unknown): string | undefined => {
  const one: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  return typeof one === 'string' && one.trim() !== '' ? one.trim() : undefined;
};

const first = (value: unknown): string | undefined => {
  const one: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  return typeof one === 'string' && one.trim() !== '' ? plain(one) : undefined;
};

const people = (value: unknown): Work['authors'] => {
  if (!Array.isArray(value)) return [];
  const out: Work['authors'] = [];
  for (const each of value) {
    if (!each || typeof each !== 'object') continue;
    const { family, given, name } = each as { family?: unknown; given?: unknown; name?: unknown };
    if (typeof family === 'string' && family.trim()) {
      out.push({
        family: plain(family),
        ...(typeof given === 'string' && given.trim() ? { given: plain(given) } : {}),
      });
    } else if (typeof name === 'string' && name.trim()) out.push({ family: plain(name) });
  }
  return out;
};

/** A work from one item of Crossref's answer (its `message`, or one of a search's `items`). */
function workOf(item: unknown): Work | undefined {
  if (!item || typeof item !== 'object') return undefined;
  const raw = item as Record<string, unknown>;
  const title = first(raw['title']);
  if (!title) return undefined;
  const parts = (raw['issued'] as { 'date-parts'?: unknown } | undefined)?.['date-parts'];
  const year: unknown =
    Array.isArray(parts) && Array.isArray(parts[0]) ? (parts[0] as unknown[])[0] : undefined;
  const text = (key: string) => first(raw[key]);
  const doi = verbatim(raw['DOI']);
  return {
    type: typeof raw['type'] === 'string' ? raw['type'] : 'misc',
    title,
    authors: people(raw['author']),
    editors: people(raw['editor']),
    ...(typeof year === 'number' ? { year: String(year) } : {}),
    ...(text('container-title') ? { container: text('container-title') as string } : {}),
    ...(text('volume') ? { volume: text('volume') as string } : {}),
    ...(text('issue') ? { issue: text('issue') as string } : {}),
    ...(text('page') ? { pages: text('page') as string } : {}),
    ...(text('publisher') ? { publisher: text('publisher') as string } : {}),
    ...(doi ? { doi } : {}),
    ...(verbatim(raw['URL']) ? { url: verbatim(raw['URL']) as string } : {}),
  };
}

/** The work a DOI's answer holds, or undefined where it holds none. */
export function parseCrossrefWork(json: string): Work | undefined {
  try {
    return workOf((JSON.parse(json) as { message?: unknown }).message);
  } catch {
    return undefined;
  }
}

/** The works a search's answer lists, in its order. */
export function parseCrossrefSearch(json: string): Work[] {
  try {
    const items = (JSON.parse(json) as { message?: { items?: unknown } }).message?.items;
    return Array.isArray(items) ? items.map(workOf).filter((work) => work !== undefined) : [];
  } catch {
    return [];
  }
}

/** A person of DataCite's `creators` or `contributors`: its family and given names, else its one name. */
function dataciteName(raw: unknown): Work['authors'][number] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { familyName, givenName, name, nameType } = raw as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? plain(value) : '');
  if (text(familyName)) {
    return { family: text(familyName), ...(text(givenName) ? { given: text(givenName) } : {}) };
  }
  const whole = text(name);
  if (!whole) return undefined;
  if (nameType === 'Organizational') return { family: whole };
  // `Family, Given`; or, for a person written the other way round, the last word is the family.
  const comma = whole.indexOf(',');
  if (comma > 0) {
    return { family: whole.slice(0, comma).trim(), given: whole.slice(comma + 1).trim() };
  }
  const words = whole.split(' ');
  return nameType === 'Personal' && words.length > 1
    ? { family: words.at(-1) as string, given: words.slice(0, -1).join(' ') }
    : { family: whole };
}

/** DataCite's kinds of BibTeX entry, as Crossref's kinds of work. */
const DATACITE_KINDS: Record<string, string> = {
  article: 'journal-article',
  book: 'book',
  inbook: 'book-chapter',
  incollection: 'book-chapter',
  inproceedings: 'proceedings-article',
  conference: 'proceedings-article',
  phdthesis: 'dissertation',
  mastersthesis: 'dissertation',
  techreport: 'report',
};

/** A work from one item of DataCite's answer (its `data`, or one of a search's `data` list). */
function dataciteWork(item: unknown): Work | undefined {
  const attributes = (item as { attributes?: unknown } | null)?.attributes;
  if (!attributes || typeof attributes !== 'object') return undefined;
  const raw = attributes as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
  const title = list(raw['titles'])
    .map((each) => first((each as { title?: unknown } | null)?.title))
    .find((one) => one !== undefined);
  if (!title) return undefined;
  const authors = list(raw['creators'])
    .map(dataciteName)
    .filter((p) => p !== undefined);
  const editors = list(raw['contributors'])
    .filter((c) => (c as { contributorType?: unknown } | null)?.contributorType === 'Editor')
    .map(dataciteName)
    .filter((p) => p !== undefined);
  const types = (raw['types'] ?? {}) as Record<string, unknown>;
  const container = (raw['container'] ?? {}) as Record<string, unknown>;
  const text = (value: unknown) =>
    typeof value === 'string' || typeof value === 'number' ? first(String(value)) : undefined;
  const publisher =
    typeof raw['publisher'] === 'object' && raw['publisher']
      ? text((raw['publisher'] as { name?: unknown }).name)
      : text(raw['publisher']);
  const year = text(raw['publicationYear']);
  const pages = [text(container['firstPage']), text(container['lastPage'])]
    .filter(Boolean)
    .join('--');
  return {
    type: DATACITE_KINDS[typeof types['bibtex'] === 'string' ? types['bibtex'] : ''] ?? 'misc',
    title,
    authors,
    editors,
    ...(year ? { year } : {}),
    ...(text(container['title']) ? { container: text(container['title']) as string } : {}),
    ...(text(container['volume']) ? { volume: text(container['volume']) as string } : {}),
    ...(text(container['issue']) ? { issue: text(container['issue']) as string } : {}),
    ...(pages ? { pages } : {}),
    ...(publisher ? { publisher } : {}),
    ...(verbatim(raw['doi']) ? { doi: verbatim(raw['doi']) as string } : {}),
    ...(verbatim(raw['url']) ? { url: verbatim(raw['url']) as string } : {}),
  };
}

/** The work a DataCite DOI's answer holds, or undefined where it holds none. */
export function parseDataciteWork(json: string): Work | undefined {
  try {
    return dataciteWork((JSON.parse(json) as { data?: unknown }).data);
  } catch {
    return undefined;
  }
}

/** The works a DataCite search's answer lists, in its order. */
export function parseDataciteSearch(json: string): Work[] {
  try {
    const items = (JSON.parse(json) as { data?: unknown }).data;
    return Array.isArray(items) ? items.map(dataciteWork).filter((work) => work !== undefined) : [];
  } catch {
    return [];
  }
}

/** The numbers of the works a PubMed search's answer lists, in its order. */
export function parsePubmedSearch(json: string): string[] {
  try {
    const found = (JSON.parse(json) as { esearchresult?: { idlist?: unknown } }).esearchresult;
    const ids = found?.idlist;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

const NAME_SUFFIX = /^(?:jr|sr|ii|iii|iv)\.?$/i;

/** A PubMed author as `Family Initials` (`de Azevedo WF Jr`): the initials are the last capitals-only word. */
function pubmedName(name: string): Work['authors'][number] {
  const words = name.trim().split(/\s+/);
  while (words.length > 1 && NAME_SUFFIX.test(words.at(-1) as string)) words.pop();
  const last = words.at(-1) ?? '';
  if (words.length > 1 && /^\p{Lu}{1,4}$/u.test(last)) {
    return { family: words.slice(0, -1).join(' '), given: last.split('').join('. ') + '.' };
  }
  return { family: words.join(' ') };
}

/** The works a PubMed summary's answer holds, in its order. */
export function parsePubmedSummary(json: string): Work[] {
  try {
    const result = (JSON.parse(json) as { result?: Record<string, unknown> }).result;
    const uids = result?.['uids'];
    if (!result || !Array.isArray(uids)) return [];
    const works: Work[] = [];
    for (const uid of uids) {
      if (typeof uid !== 'string') continue;
      const raw = result[uid] as Record<string, unknown> | undefined;
      if (!raw || typeof raw !== 'object' || !/^\d{1,9}$/.test(uid)) continue;
      const text = (key: string) => first(raw[key]);
      const title = text('title')?.replace(/\.$/, '');
      if (!title) continue;
      const ids = Array.isArray(raw['articleids'])
        ? (raw['articleids'] as { idtype?: unknown; value?: unknown }[])
        : [];
      const doi =
        verbatim(ids.find((id) => id?.idtype === 'doi')?.value) ??
        /^doi:\s*(\S+)/i.exec(text('elocationid') ?? '')?.[1];
      const listed = Array.isArray(raw['authors'])
        ? (raw['authors'] as { name?: unknown; authtype?: unknown }[])
        : [];
      const authors = listed
        .filter((a) => typeof a?.name === 'string' && (a.authtype ?? 'Author') === 'Author')
        .map((a) => pubmedName(plain(a.name as string)));
      const year = /\d{4}/.exec(text('pubdate') ?? '')?.[0];
      // NLM adds a place to a journal's name to tell two of one name apart: `Methods Mol Biol (Clifton, N.J.)`.
      const journal = (text('fulljournalname') ?? text('source'))?.replace(/\s*\([^)]*\)\s*$/, '');
      works.push({
        type: 'journal-article',
        title,
        authors,
        editors: [],
        ...(year ? { year } : {}),
        ...(journal ? { container: journal } : {}),
        ...(text('volume') ? { volume: text('volume') } : {}),
        ...(text('issue') ? { issue: text('issue') } : {}),
        ...(text('pages') ? { pages: text('pages') } : {}),
        ...(doi ? { doi } : { url: `https://pubmed.ncbi.nlm.nih.gov/${uid}/` }),
        pmid: uid,
      });
    }
    return works;
  } catch {
    return [];
  }
}

/** How a work reads in the list of results: its title, and then who, when and where. */
export function describeWork(work: Work): { title: string; detail: string } {
  const who = work.authors.length > 0 ? work.authors : work.editors;
  const names = who.slice(0, 2).map((person) => person.family);
  const byline = who.length > 2 ? `${names[0]} et al.` : names.join(' and ');
  const detail = [byline, work.year, work.container].filter(Boolean).join(', ');
  return { title: work.title, detail };
}

const BIBTEX_TYPES: Record<string, { type: string; container?: string }> = {
  'journal-article': { type: 'article', container: 'journal' },
  book: { type: 'book' },
  monograph: { type: 'book' },
  'edited-book': { type: 'book' },
  'reference-book': { type: 'book' },
  'book-chapter': { type: 'incollection', container: 'booktitle' },
  'reference-entry': { type: 'incollection', container: 'booktitle' },
  'proceedings-article': { type: 'inproceedings', container: 'booktitle' },
  dissertation: { type: 'phdthesis' },
  report: { type: 'techreport' },
};

/**
 * What a field that is written as it is may hold: a service's text is a stranger's, and a brace
 * or a quote in a DOI or an address would end the field and start another, or another entry. A DOI
 * is its pattern, an address `http(s)` without a brace, a quote, a backslash or a space, and a
 * PubMed number digits; any other value is left out.
 */
const VERBATIM: Record<string, RegExp> = {
  doi: /^10\.\d{4,9}\/[^\s{}"\\\p{Cc}]+$/u,
  url: /^https?:\/\/[^\s{}"<>\\\p{Cc}]+$/iu,
  pmid: /^\d{1,9}$/,
};

/**
 * A value for a BibTeX field: the characters LaTeX reads as commands are escaped. Braces are kept
 * only where they pair, so that no brace of a stranger's text closes the field (BibTeX, unlike
 * Pandoc, doesn't read `\{` as an escaped brace): one with no partner is dropped.
 */
const field = (value: string) => {
  const open: number[] = [];
  const dropped = new Set<number>();
  [...value].forEach((char, i) => {
    if (char === '{') open.push(i);
    else if (char === '}') {
      if (open.length > 0) open.pop();
      else dropped.add(i);
    }
  });
  for (const i of open) dropped.add(i);
  // A line break or a control character is a space: no line of the text starts an entry.
  return [...value]
    .filter((_, i) => !dropped.has(i))
    .join('')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .replace(/[\\&%$#_]/g, (mark) => (mark === '\\' ? '\\textbackslash{}' : `\\${mark}`));
};

/** Names as BibTeX lists them: `Family, Given and Family, Given`. */
const names = (list: Work['authors']) =>
  list
    .map((p) => (p.given ? `${field(p.family)}, ${field(p.given)}` : `{${field(p.family)}}`))
    .join(' and ');

/** The BibTeX entry of a work under `key`. */
export function bibtexOf(key: string, work: Work): string {
  const kind = BIBTEX_TYPES[work.type] ?? { type: 'misc' };
  const rows: [string, string | undefined][] = [
    ['author', work.authors.length > 0 ? names(work.authors) : undefined],
    [
      'editor',
      work.editors.length > 0 && work.authors.length === 0 ? names(work.editors) : undefined,
    ],
    ['title', work.title],
    [kind.container ?? 'howpublished', work.container],
    ['volume', work.volume],
    ['number', work.issue],
    ['pages', work.pages?.replace(/\s*[–—-]+\s*/g, '--')],
    ['publisher', work.publisher],
    ['year', work.year],
    ['doi', work.doi],
    ['pmid', work.pmid],
    ['url', work.doi ? undefined : work.url],
  ];
  const body = rows
    .filter((row): row is [string, string] => row[1] !== undefined && row[1] !== '')
    .filter(([name, value]) => !VERBATIM[name] || VERBATIM[name].test(value))
    .map(([name, value]) => {
      // A DOI and an address are as they are; a title keeps its capitals, which BibTeX styles must
      // not lower, in braces of their own.
      // (A name list is escaped by `names`, which braces an organization's.)
      const as = name in VERBATIM || name === 'author' || name === 'editor';
      const text = as ? value : field(value);
      return `  ${name} = {${name === 'title' ? `{${text}}` : text}}`;
    })
    .join(',\n');
  return `@${kind.type}{${key},\n${body}\n}\n`;
}

/** Characters a citation key can't hold: all but letters (of any script), digits and `_:.+-`. */
const KEY_INVALID = /[^\p{L}\p{N}_:.+-]/gu;

/** Letters that don't fold into a Latin one by decomposing, and what they are written as. */
const FOLDED: Record<string, string> = {
  ß: 'ss',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  æ: 'ae',
  œ: 'oe',
  þ: 'th',
  ħ: 'h',
  ı: 'i',
};

/** A word of text as a key part: accents folded away, only what a key can hold, lower case. */
const keyPart = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[ßøłđðæœþħı]/g, (letter) => FOLDED[letter] ?? letter)
    .replace(KEY_INVALID, '');

/** The ids of the works a document's front matter lists in an inline `references:`. */
export function inlineReferenceIds(doc: string): string[] {
  const open = /^---[ \t]*\r?\n/.exec(doc);
  if (!open) return [];
  const rest = doc.slice(open[0].length);
  const close = /(^|\r?\n)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(rest);
  if (!close) return [];
  const lines = rest.slice(0, close.index).split(/\r?\n/);
  const start = lines.findIndex((line) => /^references\s*:/.test(line));
  if (start < 0) return [];
  const ids: string[] = [];
  for (const line of lines.slice(start + 1)) {
    // The block ends at the next key of the front matter's own.
    if (/^\S/.test(line) && !/^-/.test(line)) break;
    const found = /^\s*-?\s*id\s*:\s*["']?([^\s"']+)/.exec(line);
    if (found?.[1]) ids.push(found[1]);
  }
  return ids;
}

const SKIPPED = new Set(['a', 'an', 'the', 'on', 'of', 'in', 'to', 'for', 'and', 'with', 'from']);

/**
 * A key for a work that no entry of `taken` has: its first author's family name and its year
 * (`knuth1984`); with no author, its first title word; and where that is taken, a title word
 * (`knuth1984literate`), and then a letter after it (`knuth1984a`, `knuth1984b`, … `knuth1984aa`).
 */
export function suggestKey(work: Work, taken: ReadonlySet<string>): string {
  const who = work.authors[0] ?? work.editors[0];
  const words = work.title.split(/[\s:/–—-]+/).filter(Boolean);
  const word = keyPart(words.find((w) => !SKIPPED.has(w.toLowerCase())) ?? words[0] ?? '');
  const base = `${who ? keyPart(who.family.split(/\s+/).at(-1) ?? '') : word}${work.year ?? ''}`;
  const root = base === '' ? 'cite' : base;
  const free = (key: string) => !taken.has(key) && !taken.has(key.toLowerCase());
  if (free(root)) return root;
  if (who && word && free(`${root}${word}`)) return `${root}${word}`;
  const stem = who && word ? `${root}${word}` : root;
  for (let n = 0; ; n++) {
    const letters =
      n < 26
        ? String.fromCharCode(97 + n)
        : `${String.fromCharCode(97 + Math.floor(n / 26) - 1)}${String.fromCharCode(97 + (n % 26))}`;
    if (free(`${stem}${letters}`)) return `${stem}${letters}`;
  }
}

/** The key of an entry of the bibliography that has this DOI already, so that no work is added twice. */
export function keyOfDoi(bib: Bibliography, doi: string): string | undefined {
  const bare = (value: string) =>
    value
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
      .trim()
      .toLowerCase();
  for (const entry of bib.values()) {
    if (entry.doi && bare(entry.doi) === bare(doi)) return entry.key;
  }
  return undefined;
}

/** One edit of a text: the characters `from` to `to` are replaced by `insert`. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

/**
 * What puts `bibliography: <file>` in a document's front matter: a line before its closing `---`,
 * or, in a document with none, a block of its own at the top. Undefined where the front matter
 * names a bibliography already (`bibliography:` as a key of its own), which is left alone.
 */
export function bibliographyFieldEdit(doc: string, file: string): TextEdit | undefined {
  const nl = doc.includes('\r\n') ? '\r\n' : '\n';
  const open = /^---[ \t]*\r?\n/.exec(doc);
  if (!open) return { from: 0, to: 0, insert: `---${nl}bibliography: ${file}${nl}---${nl}${nl}` };
  const rest = doc.slice(open[0].length);
  const close = /(^|\r?\n)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(rest);
  if (!close) return { from: 0, to: 0, insert: `---${nl}bibliography: ${file}${nl}---${nl}${nl}` };
  const block = rest.slice(0, close.index);
  if (/^bibliography\s*:/m.test(block)) return undefined;
  // At the start of the closing line, or at the end of the last line of the block.
  const at = open[0].length + close.index + (close[1] ?? '').length;
  return { from: at, to: at, insert: `bibliography: ${file}${nl}` };
}
