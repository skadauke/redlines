import { pushAll } from './many.ts';
import { swapOnReadChange } from './read-change.ts';
// Link reference definitions as CommonMark reads them: what ends one, for the rules that keep every
// marker off a definition's lines (format §3.2) and keep formatting from touching them (§2.6).

/**
 * Where a link reference definition that starts at `start` of `s` ends, past its line break, as
 * CommonMark reads one: a label, a colon, an address (in angle brackets, or with no space in it),
 * and a title in quotes or parentheses if there is one, each part on its line or the next, and
 * nothing after it on its line. A footnote definition is its first line. Undefined where none is.
 */
export function definitionAt(s: string, start: number): number | undefined {
  let i = start;
  const lineAfter = (at: number) => {
    const newline = s.indexOf('\n', at);
    return newline === -1 ? s.length : newline + 1;
  };
  const endsLine = (at: number) => /^[ \t]*(?:\n|$)/.test(s.slice(at));
  /** Spaces, and one line break among them; whether there were any. */
  const gap = () => {
    const from = i;
    while (s[i] === ' ' || s[i] === '\t') i++;
    if (s[i] === '\n') {
      i++;
      while (s[i] === ' ' || s[i] === '\t') i++;
    }
    return i > from;
  };
  /** A backslash escapes ASCII punctuation alone: before a line break or a letter it is itself. */
  const escapes = (at: number) => s[at] === '\\' && /[!-/:-@[-`{-~]/.test(s[at + 1] ?? '');
  if (s[i] !== '[') return undefined;
  if (s[i + 1] === '^') return /^\[\^[^\]\s]+\]:/.test(s.slice(i)) ? lineAfter(i) : undefined;
  const label = /^\[((?:[^[\]\\]|\\.){1,999})\]:/.exec(s.slice(i));
  if (!label || (label[1] ?? '').trim() === '') return undefined;
  i += label[0].length;
  gap();
  const address = i;
  if (s[i] === '<') {
    for (i++; i < s.length && s[i] !== '>'; i += escapes(i) ? 2 : 1) {
      if (s[i] === '\n' || s[i] === '<') return undefined;
    }
    if (s[i] !== '>') return undefined;
    i++;
  } else {
    let depth = 0;
    // No space and no control character.
    for (; i < s.length && s.charCodeAt(i) > 0x20 && s.charCodeAt(i) !== 0x7f; i++) {
      if (escapes(i)) i++;
      else if (s[i] === '(') depth++;
      else if (s[i] === ')' && depth-- === 0) break;
    }
    if (i === address || depth > 0) return undefined;
  }
  const end = i;
  if (gap()) {
    const close = { '"': '"', "'": "'", '(': ')' }[s[i] ?? ''];
    if (close !== undefined) {
      let j = i + 1;
      for (; j < s.length && s[j] !== close; j += s[j] === '\\' ? 2 : 1) {
        if (close === ')' && s[j] === '(') break;
        if (s[j] === '\n' && endsLine(j + 1)) break;
      }
      if (s[j] === close && endsLine(j + 1)) return lineAfter(j + 1);
    }
  }
  // With no title, or one with more after it, the address ends the definition, and its line.
  return endsLine(end) ? lineAfter(end) : undefined;
}

/** A line that starts a link reference definition (not a footnote's), read without its container's
 * prefix and its markers. */
const STARTS_DEFINITION = /^ {0,3}\[(?!\^)(?:[^\]\\\r\n]|\\.)+\]:/;

/** A line that may start a definition, its label going on over the lines after it. */
const STARTS_LABEL = /^ {0,3}\[(?!\^)/;

/** A line that ends the paragraph above it, so that the next line may start a definition: a
 * heading or a thematic break. */
const ENDS_ABOVE = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:[-*_][ \t]*){3,}$)/;

/** The most lines around an edit that `onDefinitionLines` reads for the block that holds it. */
const NEAR_LINES = 64;

/** `line` without its markers and its container's prefix: quote marks, list markers, indentation. */
function contentOf(line: string): string {
  return line
    .replace(/\r$/, '')
    .replace(/<!--[^]*?-->/g, '')
    .replace(/^(?:[ \t]*>)*(?:[ \t]*(?:[-+*]|\d{1,9}[.)])(?=[ \t]))*/, '');
}

/**
 * Which of `lines` are lines of a link reference definition as the newest view reads them: without
 * their markers and their containers' prefixes. The first line is read as a block's start.
 */
function definitionLines(lines: readonly string[]): boolean[] {
  const shown = lines.map(contentOf);
  const blank = (i: number) => /^[ \t]*$/.test(shown[i] ?? '');
  const of = lines.map(() => false);
  // A fence's code holds no definition.
  let fence: string | undefined;
  // (the line of the last closing fence, which ends a block as a blank line does)
  let closed = -1;
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(shown[i] ?? '')?.[1];
    if (fence !== undefined) {
      if (open !== undefined && open[0] === fence[0] && open.length >= fence.length) {
        fence = undefined;
        closed = i;
      }
      continue;
    }
    if (open !== undefined) {
      fence = open;
      continue;
    }
    // (A label may go on over lines, to a blank line: `definitionAt` reads it.)
    const starts =
      (i === 0 || blank(i - 1) || closed === i - 1 || ENDS_ABOVE.test(shown[i - 1] ?? '')) &&
      STARTS_LABEL.test(shown[i] ?? '');
    if (!starts) continue;
    let end = i;
    while (end < lines.length && !blank(end)) end++;
    // (A paragraph's lines go on whatever their indentation: CommonMark leaves it out.)
    const joined = `${shown
      .slice(i, end)
      .map((line) => line.trimStart())
      .join('\n')}\n`;
    let consumed = 0;
    for (
      let next = definitionAt(joined, 0);
      next !== undefined;
      next = definitionAt(joined, next)
    ) {
      if (joined.startsWith('[^', consumed)) break;
      consumed = next;
    }
    const taken = joined.slice(0, consumed).split('\n').length - 1;
    for (let j = i; j < i + taken; j++) of[j] = true;
    i += Math.max(0, taken - 1);
  }
  return of;
}

/** Whether the last line of `text` is a line of a link reference definition, as its newest view
 * reads it: its address or its title on a line of its own as well as its first line. A marker after
 * it would leave the definition none (format §3.2, rule 9). */
export function endsInDefinition(text: string): boolean {
  if (!text.includes(']:')) return false;
  return definitionLines(text.split(/\r?\n/)).at(-1) === true;
}

/** A label that folds otherwise than as its capitals: one with a space or a letter past ASCII. */
const FOLDED = /[^!-~]/;

/** A label as CommonMark matches it: case folded, its white space one space. */
function labelKey(label: string): string {
  // (printable ASCII with no space folds as its capitals do)
  if (!FOLDED.test(label)) return label.toUpperCase();
  return label
    .trim()
    .replace(/[ \t\r\n]+/g, ' ')
    .toLowerCase()
    .toUpperCase();
}

/** What may be a label in brackets: a reference's, full, collapsed or shortcut. */
const BRACKETED = /\[((?:[^[\]\\]|\\.){1,999})\]/g;

/**
 * The labels that `text` may use, as `labelKey` gives them: each text in brackets, with its markers
 * and without them (the file reads them in the label, its newest view does not).
 */
function labelsUsed(text: string): Set<string> {
  const used = new Set<string>();
  if (!text.includes(']')) return used;
  for (const [, label = ''] of text.matchAll(BRACKETED)) {
    used.add(labelKey(label));
    if (label.includes('<!--')) used.add(labelKey(label.replace(/<!--[^]*?-->/g, '')));
  }
  return used;
}

/**
 * The block of `text` around `from` to `to`: back to a blank line and on to one, at most
 * `NEAR_LINES` lines back and `after` lines on, and not past `end`.
 */
function blockAround(
  text: string,
  from: number,
  to: number,
  end: number,
  after = NEAR_LINES,
): [number, number] {
  let start = text.lastIndexOf('\n', from - 1) + 1;
  for (let n = 0; n < NEAR_LINES && start > 0; n++) {
    const above = text.lastIndexOf('\n', start - 2) + 1;
    if (/^[ \t]*$/.test(contentOf(text.slice(above, start - 1)))) break;
    start = above;
  }
  let stop = text.indexOf('\n', to);
  for (let n = 0; n < after && stop !== -1 && stop < end; n++) {
    const next = text.indexOf('\n', stop + 1);
    const line = text.slice(stop + 1, next === -1 ? end : next);
    if (/^[ \t]*$/.test(contentOf(line))) break;
    stop = next;
  }
  if (stop === -1 || stop > end) stop = end;
  return [start, stop];
}

/** @internal How many bodies `definitionPlaces` read whole, for the cost tests. */
export const definitionStats = { scans: 0 };

/** The last bodies `definitionIndex` read, with what it found: each body is read once, for the key
 * that writes it, and again as the text the next key starts from. */
/** The places of `]:` in the last body read whole, with the key of the label before each. */
let lastPlaces: { body: string; places: number[]; keys: string[] } | undefined;
let otherPlaces: typeof lastPlaces;
swapOnReadChange(() => {
  [lastPlaces, otherPlaces] = [otherPlaces, lastPlaces];
});

/**
 * Where `body` may define a label of `used` (keys of `labelKey`) outside `from`–`to`: the places of
 * `]:` after such a label, whether a definition stands there or not (`definitionsUsed` reads the
 * block around each). A body that differs from the last one read whole only between `from` and `to`
 * (the old body of the same key, the next key in the same paragraph) takes its places from that one,
 * so that a key reads a large file's labels once, not twice.
 */
function definitionPlaces(
  body: string,
  from: number,
  to: number,
  used: ReadonlySet<string>,
): number[] {
  const hits: number[] = [];
  const known = lastPlaces;
  const shift = known ? known.body.length - body.length : 0;
  if (
    known &&
    to + shift >= from &&
    body.slice(0, from) === known.body.slice(0, from) &&
    body.slice(to) === known.body.slice(to + shift)
  ) {
    known.keys.forEach((key, n) => {
      const at = known.places[n] ?? -1;
      if (used.has(key) && (at < from || at >= to + shift)) hits.push(at < from ? at : at - shift);
    });
    return hits;
  }
  const places: number[] = [];
  const keys: string[] = [];
  definitionStats.scans++;
  for (let at = body.indexOf(']:'); at !== -1; at = body.indexOf(']:', at + 2)) {
    const open = body.lastIndexOf('[', at);
    if (open === -1 || at - open > 1000) continue;
    const key = labelKey(body.slice(open + 1, at));
    places.push(at);
    keys.push(key);
    if (used.has(key) && (at < from || at >= to)) hits.push(at);
  }
  lastPlaces = { body, places, keys };
  return hits;
}

/**
 * The link reference definitions of `body` outside `from` to `to` whose labels the stretch `here`
 * (that text, as the file has it) uses, as lines of their own without their containers' prefixes,
 * in the body's order; '' where there are none, and `undefined` where the stretch can't be read
 * with them after it. A stretch read alone, with these after it, resolves its references as the
 * whole body does (the review of #2162). Only the definitions of the labels it uses: every
 * definition of the file, read on each key, would cost micromark's reading of all of them. A line
 * that holds a marker is no definition in the file, and is left out. CommonMark takes a label's first
 * definition: one before the stretch, of a label the stretch defines too, would come after the
 * stretch's, and the stretch is then read whole (`undefined`).
 */
export function definitionsUsed(
  body: string,
  from: number,
  to: number,
  here: string,
): string | undefined {
  if (!body.includes(']:')) return '';
  const used = labelsUsed(here);
  if (used.size === 0) return '';
  const found: string[] = [];
  const before = new Set<string>();
  const hits = definitionPlaces(body, from, to, used);
  for (const at of hits) {
    const open = body.lastIndexOf('[', at);
    const raw = body.slice(open + 1, at);
    // (on to the end of its title, which a few lines hold: one that runs on further is left out, and
    // the stretch then reads otherwise than the whole body, which only widens a write)
    const [start, stop] = blockAround(body, open, at, at < from ? from : body.length, 8);
    if (start < to && stop > from) continue;
    // The definition the label starts: its lines, as the block reads them.
    const lines = body.slice(start, stop).split('\n');
    const first = body.slice(start, open).split('\n').length - 1;
    const of = definitionLines(lines);
    const lineStart = body.lastIndexOf('\n', open) + 1;
    if (!of[first] || contentOf(body.slice(lineStart, open)).trim() !== '') continue;
    const joined = `${lines
      .slice(first)
      .map((line) => contentOf(line).trimStart())
      .join('\n')}\n`;
    const end = definitionAt(joined, 0);
    if (end === undefined) continue;
    const own = lines.slice(first, first + joined.slice(0, end).split('\n').length - 1);
    if (own.some((line) => line.includes('<!--'))) continue;
    const shown = own.map((line) => contentOf(line).trimStart());
    pushAll(found, shown);
    if (at < from) before.add(labelKey(raw));
  }
  if (found.length === 0) return '';
  if (before.size > 0 && here.includes(']:')) {
    const lines = here.split('\n');
    const of = definitionLines(lines);
    const clash = lines.some((text, i) => {
      const label = of[i]
        ? /^\[((?:[^[\]\\]|\\.)*)\]:/.exec(contentOf(text).trimStart())?.[1]
        : undefined;
      return label !== undefined && before.has(labelKey(label));
    });
    if (clash) return undefined;
  }
  return found.join('\n');
}

/** The body of `text`, without its ledger. */
function bodyLines(text: string): string[] {
  const ledger = text.lastIndexOf('\n<!-- redlines');
  return (ledger === -1 ? text : text.slice(0, ledger)).split('\n');
}

/**
 * How many lines of the body of `text` are lines of a link reference definition as its newest view
 * reads them (without the markers) and hold a marker: each leaves the definition no definition in
 * the file (format §3.2, rule 9), and what uses its label with no address (#1997).
 */
export function markedDefinitionLines(text: string): number {
  const lines = bodyLines(text);
  const of = definitionLines(lines);
  return lines.filter((line, i) => of[i] && line.includes('<!--')).length;
}

/**
 * Whether an edit is on the lines of a link reference definition as the newest view reads them
 * (format §3.2, rule 9), its line break included, or types one: a marker there leaves it no
 * definition, and every link and picture that uses its label with no address (#1997). Such an
 * edit's write is read for markers on them (`markedDefinitionLines`).
 */
export function onDefinitionLines(
  text: string,
  edits: readonly { from: number; to: number; insert: string }[],
): boolean {
  return edits.some((edit) => {
    if (edit.insert.split('\n').some((line) => STARTS_DEFINITION.test(contentOf(line)))) {
      return true;
    }
    if (!text.includes(']:')) return false;
    // The block that holds the edit: back to a blank line, and on to one.
    const end = text.lastIndexOf('\n<!-- redlines');
    const [from, to] = blockAround(text, edit.from, edit.to, end === -1 ? text.length : end);
    const lines = text.slice(from, to).split('\n');
    const of = definitionLines(lines);
    let at = from;
    return lines.some((line, i) => {
      const start = at;
      at += line.length + 1;
      return of[i] && edit.from <= start + line.length && start <= edit.to;
    });
  });
}
