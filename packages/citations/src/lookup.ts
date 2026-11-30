// Insert Citation's facts: a DOI or a Crossref search turned into a BibTeX entry for the document's
// bibliography. Nothing here touches the network or a file: it builds the addresses to ask
// (`api.crossref.org` only), reads the answers, and writes the entry and its key. The app asks the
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
}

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
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name.startsWith('#x')) return String.fromCodePoint(parseInt(name.slice(2), 16));
      if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
      return entities[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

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
  const doi = text('DOI');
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
    ...(text('URL') ? { url: text('URL') as string } : {}),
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

/** A value for a BibTeX field: the characters LaTeX reads as commands are escaped. */
const field = (value: string) =>
  value.replace(/[\\{}&%$#_]/g, (mark) => (mark === '\\' ? '\\textbackslash{}' : `\\${mark}`));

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
    ['url', work.doi ? undefined : work.url],
  ];
  const body = rows
    .filter((row): row is [string, string] => row[1] !== undefined && row[1] !== '')
    .map(([name, value]) => {
      // A DOI and an address are as they are; a title keeps its capitals, which BibTeX styles must
      // not lower, in braces of their own.
      // (A name list is escaped by `names`, which braces an organization's.)
      const as = ['doi', 'url', 'author', 'editor'].includes(name);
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
