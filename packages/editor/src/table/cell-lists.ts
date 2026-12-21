// A list written as HTML in a table's cell (#1900): `| Apples | <ul><li>red</li><li>green</li></ul> |`,
// the only way a GitHub table holds a list, drawn as a list in the cell, as GitHub and Quick Look
// draw it. The tags are hidden and the caret steps over them; each item's text is the cell's text,
// edited in place and tracked as any text is. Return in an item starts the next one, and ⌫ at an
// item's start joins it to the one before, so that ⌫ in an empty last item ends the list (`keys.ts`).
//
// What is read: a `<ul>` or `<ol>` and its closing tag in one cell's text, holding `<li>` items and
// nothing else but space and Redlines' markers between them; a list inside a list, or one with
// stray text between its items, stays as it is written. pandoc drops such a list from every output
// (docs/research/syntax.md), so in a `.qmd` or `.Rmd` file a note under it says so.

/** A run of the list's tags with no text between them, which is drawn as one thing. */
export interface ListRun {
  /** Where the run starts and ends, in the cell's text. */
  from: number;
  to: number;
  /** The marker of the item the run opens (`•`, `2.`), or null for a run that opens none. */
  marker: string | null;
  /** Whether the run ends its list. */
  closes: boolean;
  /** Whether the run opens an item after the list's first, or after text before the list. */
  breakBefore: boolean;
  /** Whether text of the cell follows the run, when it ends the list. */
  breakAfter: boolean;
}

/** An item of a list, by where its text starts and ends in the cell's text. */
export interface ListItem {
  from: number;
  to: number;
}

/** A list in a cell. */
export interface CellList {
  from: number;
  to: number;
  ordered: boolean;
  items: ListItem[];
  runs: ListRun[];
}

const OPEN = /<(ul|ol)(\s[^<>]*)?>/gi;
/** A tag of the list, or a marker of Redlines' (`<!--ins k3x9-->`), or space. */
const TOKEN = /<(\/?)(ul|ol|li)(?:\s[^<>]*)?>|<!--[\s\S]*?-->|\s+/giy;

/** The `start` of an ordered list, or 1. */
function startOf(attributes: string | undefined): number {
  const found = /\bstart\s*=\s*["']?(-?\d+)/i.exec(attributes ?? '');
  return found ? Number(found[1]) : 1;
}

/** The lists of a cell's text. */
export function cellLists(text: string): CellList[] {
  if (!text.includes('<')) return [];
  const lists: CellList[] = [];
  OPEN.lastIndex = 0;
  for (let open = OPEN.exec(text); open; open = OPEN.exec(text)) {
    const list = listAt(text, open);
    // A list in a list: the cell stays as it is written, the inner list too.
    if (list === 'nested') return [];
    if (list) {
      lists.push(list);
      OPEN.lastIndex = list.to;
    }
  }
  return lists;
}

/** The list whose opening tag is `open`, or null where it isn't one that is drawn. */
function listAt(text: string, open: RegExpExecArray): CellList | 'nested' | null {
  const name = (open[1] as string).toLowerCase();
  const ordered = name === 'ol';
  const tags: { from: number; to: number; kind: 'open' | 'li' | '/li' | 'close' }[] = [
    { from: open.index, to: open.index + open[0].length, kind: 'open' },
  ];
  // Between the tags: an item's text, or nothing but space and markers.
  let at = open.index + open[0].length;
  let inItem = false;
  for (;;) {
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(text);
    if (token && token[2]) {
      const tag = token[2].toLowerCase();
      const closing = token[1] === '/';
      const to = at + token[0].length;
      if (tag === 'li') {
        tags.push({ from: at, to, kind: closing ? '/li' : 'li' });
        inItem = !closing;
      } else if (closing && tag === name) {
        tags.push({ from: at, to, kind: 'close' });
        break;
      } else return closing ? null : 'nested'; // a list in the list, or another's closing tag
      at = to;
    } else if (token) {
      at += token[0].length;
    } else if (inItem && at < text.length) {
      // An item's text, to its next tag of the list.
      const next = text.slice(at).search(/<\/?(?:ul|ol|li)\b/i);
      if (next <= 0) return null;
      at += next;
    } else return null;
  }
  if (!tags.some((tag) => tag.kind === 'li')) return null;
  const close = tags.at(-1)!;
  // The items: from the end of an `<li>` to the next tag of the list.
  const items: ListItem[] = [];
  for (let i = 0; i < tags.length; i++) {
    if (tags[i]!.kind !== 'li') continue;
    items.push({ from: tags[i]!.to, to: tags[i + 1]!.from });
  }
  // Runs: tags with nothing but space and markers between them. A marker stays out of a run, where
  // it is, so that what the marks draw stays theirs; space between two tags is the run's.
  const runs: ListRun[] = [];
  let number = startOf(open[2]);
  let first = true;
  for (let i = 0; i < tags.length;) {
    let j = i;
    // (Never past an `<li>`: its item's text stands after it, empty or not, for the caret.)
    while (
      j + 1 < tags.length &&
      tags[j]!.kind !== 'li' &&
      /^\s*$/.test(text.slice(tags[j]!.to, tags[j + 1]!.from))
    )
      j++;
    const kinds = tags.slice(i, j + 1).map((tag) => tag.kind);
    const opens = kinds.includes('li');
    const from = tags[i]!.from;
    // The space after a list that the cell's text goes on after is the line break's, not the text's.
    const closing = kinds.includes('close');
    const to = closing
      ? tags[j]!.to + /^[ \t]*/.exec(text.slice(tags[j]!.to))![0].length
      : tags[j]!.to;
    runs.push({
      from,
      to,
      marker: opens ? (ordered ? `${number++}.` : '•') : null,
      closes: closing,
      breakBefore: opens && (!first || text.slice(0, from).trim() !== ''),
      breakAfter: closing && text.slice(to).trim() !== '',
    });
    if (opens) first = false;
    i = j + 1;
  }
  return { from: open.index, to: close.to, ordered, items, runs };
}

/** The list item whose text holds `pos` (both ends included), in a cell's text. */
export function itemAt(
  lists: readonly CellList[],
  pos: number,
): { list: CellList; item: ListItem; index: number } | null {
  for (const list of lists) {
    const index = list.items.findIndex((item) => item.from <= pos && pos <= item.to);
    if (index >= 0) return { list, item: list.items[index]!, index };
  }
  return null;
}
