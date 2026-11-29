// The list of works cited, as Quarto prints it under `::: {#refs}` (or at the end of the document):
// each entry in the document's style, as runs of text, some in italics. Chicago author-date is the
// default, as pandoc's: "Knuth, Donald E. 1984. *The TeXbook*. Addison-Wesley." APA's and the
// numbered style (IEEE's form) are the other two a CSL file's name picks (`styleOfCsl`).

import type { Entry, Name } from './bibliography.ts';
import type { Context } from './format.ts';

/** A run of an entry's text; a title, a journal's name or a volume may be in italics. */
export interface Run {
  text: string;
  italic?: boolean;
}

/** One entry of the list: its key, and its text as the style prints it. */
export interface Reference {
  key: string;
  /** In the numbered style, its number ("1"); none in the others. */
  label?: string;
  runs: Run[];
}

/** The given name's initials, as APA and IEEE print them: "Donald E." → "D. E.". */
function initials(given: string): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      word
        .split('-')
        .map((part) => (/^\p{L}/u.test(part) ? `${part[0]}.` : part))
        .join('-'),
    )
    .join(' ');
}

/** Names joined as a list is: "A and B", "A, B, and C" (Chicago), or with "&" (APA). */
function joined(names: string[], and: string, serial: boolean): string {
  if (names.length < 2) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} ${and} ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}${serial ? ',' : ''} ${and} ${names.at(-1)}`;
}

const givenFirst = (name: Name) => (name.given ? `${name.given} ${name.family}` : name.family);

/** The authors of an entry, or its editors with "ed.", as the style prints them at its start. */
function creators(entry: Entry, style: Context['style']): string {
  const editing = entry.authors.length === 0 && entry.editors.length > 0;
  const names = editing ? entry.editors : entry.authors;
  if (names.length === 0) return '';
  let text: string;
  if (style === 'apa') {
    const each = names.map((name) =>
      name.given ? `${name.family}, ${initials(name.given)}` : name.family,
    );
    const shown = each.length > 20 ? [...each.slice(0, 19), '…', each.at(-1) ?? ''] : each;
    text =
      shown.length === 1
        ? (shown[0] ?? '')
        : shown.length === 2
          ? `${shown[0]}, & ${shown[1]}`
          : `${shown.slice(0, -1).join(', ')}, & ${shown.at(-1)}`;
    if (editing) text += names.length === 1 ? ' (Ed.)' : ' (Eds.)';
    return text;
  }
  if (style === 'numeric') {
    const each = names.map((name) =>
      name.given ? `${initials(name.given)} ${name.family}` : name.family,
    );
    text = each.length > 6 ? `${each[0]} et al.` : joined(each, 'and', true);
    if (editing) text += names.length === 1 ? ', Ed.' : ', Eds.';
    return text;
  }
  // Chicago: the first name inverted, the rest as written; more than ten, the first seven.
  const [first, ...rest] = names;
  const each = [
    first?.given ? `${first.family}, ${first.given}` : (first?.family ?? ''),
    ...rest.map(givenFirst),
  ];
  // Two names take a comma too, after the first one's inverted given name.
  text =
    each.length > 10
      ? `${each.slice(0, 7).join(', ')}, et al.`
      : each.length === 2
        ? `${each[0]}, and ${each[1]}`
        : joined(each, 'and', true);
  if (editing) text += names.length === 1 ? ', ed.' : ', eds.';
  return text;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A date as Chicago writes it, "November 28, 2026", from `2026-11-28` (or `2026-11`, `2026`). */
function longDate(date: string): string {
  const found = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(date.trim());
  if (!found) return date;
  const month = found[2] ? MONTHS[Number(found[2]) - 1] : undefined;
  if (!month) return found[1] ?? date;
  return found[3] ? `${month} ${Number(found[3])}, ${found[1]}` : `${month} ${found[1]}`;
}

/** Text that ends a sentence: a period, unless it ends with one already (or with ? or !). */
const sentence = (text: string) => (/[.?!]$/.test(text) ? text : `${text}.`);

/** The runs of one entry, as Chicago author-date prints it. */
function chicago(entry: Entry, ctx: Context, author: string): Run[] {
  const runs: Run[] = [];
  const put = (text: string, italic = false) => runs.push(italic ? { text, italic } : { text });
  const year = `${entry.year ?? 'n.d.'}${ctx.suffixes.get(entry.key) ?? ''}`;
  put(author ? `${sentence(author)} ${sentence(year)} ` : `${sentence(year)} `);
  const type = entry.type ?? 'misc';
  const title = entry.title ?? '';
  const quoted =
    type === 'article' ||
    type === 'chapter' ||
    type === 'paper' ||
    type === 'thesis' ||
    type === 'webpage';
  const imprint = [entry.place, entry.publisher].filter(Boolean).join(': ');
  if (quoted && title) put(`“${sentence(title)}” `);
  else if (title) {
    put(title, true);
    put('. ');
  }
  if (type === 'article') {
    if (entry.container) put(entry.container, true);
    const volume = [entry.volume, entry.issue ? `(${entry.issue})` : ''].filter(Boolean).join(' ');
    if (volume) put(` ${volume}`);
    if (entry.pages) put(`: ${entry.pages}`);
    if (entry.container || volume || entry.pages) put('. ');
  } else if (type === 'chapter' || type === 'paper') {
    if (entry.container) {
      put('In ');
      put(entry.container, true);
      const by =
        entry.authors.length > 0 && entry.editors.length > 0
          ? `, edited by ${joined(entry.editors.map(givenFirst), 'and', true)}`
          : '';
      put(`${by}${entry.pages ? `, ${entry.pages}` : ''}. `);
    }
    if (imprint) put(`${imprint}. `);
  } else if (type === 'thesis') {
    const where = [entry.genre, entry.publisher].filter(Boolean).join(', ');
    if (where) put(`${sentence(where)} `);
  } else if (type === 'webpage') {
    // A page's site, and the day it was read: "Site. Accessed November 28, 2026."
    const site = entry.container ?? entry.publisher;
    if (site) put(`${sentence(site)} `);
    if (entry.accessed) put(`Accessed ${longDate(entry.accessed)}. `);
  } else if (imprint) put(`${imprint}. `);
  link(entry, put);
  return tidy(runs);
}

/** The runs of one entry, as APA prints it. */
function apa(entry: Entry, ctx: Context, author: string): Run[] {
  const runs: Run[] = [];
  const put = (text: string, italic = false) => runs.push(italic ? { text, italic } : { text });
  const year = `(${entry.year ?? 'n.d.'}${ctx.suffixes.get(entry.key) ?? ''}).`;
  put(author ? `${sentence(author)} ${year} ` : `${year} `);
  const type = entry.type ?? 'misc';
  const title = entry.title ?? '';
  if (type === 'article') {
    if (title) put(`${sentence(title)} `);
    if (entry.container) put(entry.container, true);
    if (entry.volume) {
      put(', ');
      put(entry.volume, true);
    }
    if (entry.issue) put(`(${entry.issue})`);
    if (entry.pages) put(`, ${entry.pages}`);
    if (entry.container || entry.volume || entry.pages) put('. ');
  } else if (type === 'chapter' || type === 'paper') {
    if (title) put(`${sentence(title)} `);
    if (entry.container) {
      const editors = entry.authors.length > 0 ? entry.editors : [];
      const by = editors.map((name) =>
        name.given ? `${initials(name.given)} ${name.family}` : name.family,
      );
      put('In ');
      if (by.length > 0) {
        put(`${joined(by, '&', by.length > 2)} (${by.length === 1 ? 'Ed.' : 'Eds.'}), `);
      }
      put(entry.container, true);
      put(`${entry.pages ? ` (pp. ${entry.pages})` : ''}. `);
    }
    if (entry.publisher) put(`${sentence(entry.publisher)} `);
  } else {
    if (title) {
      put(title, true);
      if (type === 'thesis' && entry.genre) put(` [${entry.genre.replace(/\.$/, '')}]`);
      put('. ');
    }
    if (entry.publisher) put(`${sentence(entry.publisher)} `);
  }
  link(entry, put, true);
  return tidy(runs);
}

/** The runs of one entry, as the numbered style (IEEE's form) prints it. */
function numbered(entry: Entry, author: string): Run[] {
  const runs: Run[] = [];
  const put = (text: string, italic = false) => runs.push(italic ? { text, italic } : { text });
  const type = entry.type ?? 'misc';
  const title = entry.title ?? '';
  const year = entry.year ?? 'n.d.';
  if (author) put(`${author}, `);
  if (type === 'article' || type === 'chapter' || type === 'paper' || type === 'thesis') {
    if (title) put(`“${title},” `);
    if (type === 'article') {
      if (entry.container) {
        put(entry.container, true);
        put(', ');
      }
      if (entry.volume) put(`vol. ${entry.volume}, `);
      if (entry.issue) put(`no. ${entry.issue}, `);
      if (entry.pages) put(`pp. ${entry.pages}, `);
      put(`${year}.`);
    } else if (type === 'thesis') {
      put(`${[entry.genre, entry.publisher, year].filter(Boolean).join(', ')}.`);
    } else {
      if (entry.container) {
        put('in ');
        put(entry.container, true);
        put(', ');
        // The book's editors, where the chapter has authors of its own: "J. Doe and R. Roe, Eds."
        const editors = entry.authors.length > 0 ? entry.editors : [];
        if (editors.length > 0) {
          const names = editors.map((name) =>
            name.given ? `${initials(name.given)} ${name.family}` : name.family,
          );
          put(`${joined(names, 'and', true)}, ${names.length === 1 ? 'Ed.' : 'Eds.'} `);
        }
      }
      const imprint = [entry.place, entry.publisher].filter(Boolean).join(': ');
      put(
        `${[imprint, year, entry.pages ? `pp. ${entry.pages}` : ''].filter(Boolean).join(', ')}.`,
      );
    }
  } else {
    if (title) {
      put(title, true);
      put('. ');
    }
    const imprint = [entry.place, entry.publisher].filter(Boolean).join(': ');
    put(`${[imprint, year].filter(Boolean).join(', ')}.`);
  }
  if (entry.doi) put(` doi: ${entry.doi}.`);
  else if (entry.url) put(` ${entry.url}`);
  return tidy(runs);
}

/** The work's DOI as an address, or else its URL, and the period that ends the entry. */
function link(entry: Entry, put: (text: string) => void, bare = false): void {
  const address = entry.doi
    ? `https://doi.org/${entry.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')}`
    : entry.url;
  if (address) put(bare ? address : `${address}.`);
}

/** The runs with no empty one, the plain ones next to each other joined, and no space at the end. */
function tidy(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    if (run.text === '') continue;
    const last = out.at(-1);
    if (last && !last.italic && !run.italic) last.text += run.text;
    else out.push({ ...run });
  }
  const last = out.at(-1);
  if (last) last.text = last.text.trimEnd();
  return out.filter((run) => run.text !== '');
}

/** How an entry sorts in an author-date list: its authors, then its year, then its title. */
function sortKey(entry: Entry): string {
  const names = (entry.authors.length > 0 ? entry.authors : entry.editors)
    .map((name) => `${name.family} ${name.given ?? ''}`)
    .join(' ');
  return `${names || entry.title || entry.key}\u0000${entry.year ?? '9999'}\u0000${entry.title ?? ''}`;
}

/** One entry as the style prints it. */
export function formatReference(entry: Entry, ctx: Context): Run[] {
  const author = creators(entry, ctx.style);
  if (ctx.style === 'apa') return apa(entry, ctx, author);
  if (ctx.style === 'numeric') return numbered(entry, author);
  return chicago(entry, ctx, author);
}

/**
 * The list of works cited: every work `cited` names that the bibliography has, and those `nocite`
 * adds (`*` for every work it has), in the style's order. The author-date styles sort by author and
 * year, and Chicago prints an author again as "———"; the numbered one keeps the order of first
 * citation, which the context numbers.
 */
export function referenceList(ctx: Context, cited: string[], nocite: string[] = []): Reference[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const add = (key: string) => {
    if (seen.has(key) || !ctx.bib.has(key)) return;
    seen.add(key);
    keys.push(key);
  };
  cited.forEach(add);
  for (const key of nocite) {
    if (key === '*') [...ctx.bib.keys()].forEach(add);
    else add(key);
  }
  const entries = keys.map((key) => ctx.bib.get(key) as Entry);
  if (ctx.style === 'numeric') {
    // Works that only `nocite` names come after the cited ones, numbered on.
    let next = ctx.numbers.size;
    return entries.map((entry) => {
      const number = ctx.numbers.get(entry.key) ?? ++next;
      return { key: entry.key, label: String(number), runs: formatReference(entry, ctx) };
    });
  }
  entries.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  let previous = '';
  return entries.map((entry) => {
    const runs = formatReference(entry, ctx);
    const author = creators(entry, ctx.style);
    const first = runs[0];
    if (ctx.style === 'chicago-author-date' && author && author === previous && first) {
      first.text = `———.${first.text.slice(sentence(author).length)}`;
    }
    previous = author;
    return { key: entry.key, runs };
  });
}
