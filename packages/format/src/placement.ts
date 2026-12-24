// Keeping the form of marks that start a block (format §3.3) right after a change. An opener that
// stands alone on the line before a block carries the line break, blank line and prefix that follow
// it (`Segment.carrier`). A change can leave an opener at the start of a block with text after it
// (typing in front of a paragraph, or deleting what stood in front of the opener), where a
// renderer would read the rest of the line as raw HTML: it gets that form. Or it can leave one in
// the middle of a line with the carrier of its old place after it, which would split the paragraph:
// the carrier goes.

import {
  HARD_BREAK,
  LineIndex,
  afterBullet,
  afterDefinitions,
  bodyStart,
  breakEnd,
  openerRange,
  carrierEnd,
  closerRange,
  continuationPrefix,
  holdsPrefix,
  lineEnd,
  lineStart,
  lineStartKind,
  markerEnd,
  scaffold,
} from './blocks.ts';
import { EditError } from './errors.ts';
import { inspectPlace } from './inline.ts';
import { applyChanges } from './changes.ts';
import { readHtml, readHtmlExactly } from './micromark-read.ts';
import { underDivFence } from './div-ends.ts';
import { parse } from './parse.ts';
import { newestView, originalView } from './views.ts';
import type { DocView, MarkKind, MarkRange, Parsed, Range, Segment, TextChange } from './types.ts';
import { pushAll } from './many.ts';

/** Where a position of the text went in the changed text, or null when a change took it away or
 * it lies inside text that a change replaced. Text inserted at the position goes in front of it. */
export function forward(changes: readonly TextChange[], position: number): number | null {
  let delta = 0;
  for (const change of changes) {
    if (change.to <= position) delta += change.insert.length - (change.to - change.from);
    else if (change.from < position) return null;
    else break;
  }
  return position + delta;
}

/** Whether a change touches the text between `from` and `to`, or the place between its characters. */
function touches(changes: readonly TextChange[], from: number, to: number): boolean {
  return changes.some((change) => change.from < to && change.to > from);
}

/** Whether the line that a carrier ends on, the first of the opener's block, holds the whole prefix
 * of the container the opener at `from` is in: what comes before it on its line, without markers. */
function inContainer(text: string, from: number, carrierTo: number): boolean {
  const before = text.slice(lineStart(text, from), from).replace(/<!--.*?-->/g, '');
  const line = lineStart(text, carrierTo);
  return holdsPrefix(text.slice(line, lineEnd(text, line)), continuationPrefix(before));
}

/**
 * The openers that had a carrier in `before` and, after the changes, stand where it no longer
 * belongs: the carrier is still there in the new text, and the opener has text in front of it on its
 * line. The changes that remove those carriers, in offsets of `current`.
 */
function staleCarriers(
  text: string,
  changes: readonly TextChange[],
  current: string,
  before: Parsed,
  bodyEnd: number,
): TextChange[] {
  const repairs: TextChange[] = [];
  // One text for every opener, and its line breaks found once: a deletion's old text is one long
  // line, and a search back from each of its openers would cost that line each time.
  const body = current.slice(0, bodyEnd);
  const lines = new LineIndex(body);
  for (const mark of before.marks) {
    for (const segment of mark.segments) {
      const { open } = segment;
      if (!segment.carrier) continue;
      const end = open.to;
      if (touches(changes, open.from, segment.carrier.to)) continue;
      const start = forward(changes, open.from);
      if (start === null) continue;
      const markerLength = end - open.from;
      if (current.slice(start, start + markerLength) !== text.slice(open.from, end)) continue;
      const carrier = text.slice(end, segment.carrier.to);
      const newEnd = start + markerLength;
      if (!current.startsWith(carrier, newEnd)) continue;
      // Still the carrier of the opener in its new place, or more of it than before. Not where
      // the block's first line was in the opener's container and no longer is: a list marker typed
      // over, or text typed in front of the opener, moved the column the item's text starts at,
      // and the carrier is read on only because the item now starts a list under a line of text
      // (`carrierEnd`, #1509). The text at the old column would be outside the item (#1948): the
      // carrier goes, and the opener gets the one of its new place (`scaffolds`).
      if (
        carrierEnd(body, start, newEnd, lines) >= newEnd + carrier.length &&
        !(
          inContainer(text, open.from, segment.carrier.to) &&
          !inContainer(current, start, newEnd + carrier.length)
        )
      ) {
        continue;
      }
      repairs.push({ from: newEnd, to: newEnd + carrier.length, insert: '' });
    }
  }
  return repairs;
}

/** An opener that had no carrier and has one after the changes: where it is in the new text, where
 * its carrier ends there, and the kind of its mark. */
interface Phantom {
  kind: MarkKind;
  /** Who made the mark. */
  by: string;
  from: number;
  to: number;
  carrierTo: number;
  /** It had a carrier, which now reaches further. */
  grown?: boolean;
}

/**
 * The openers that had no carrier and are alone on their line before a block after the changes,
 * where the line break after them would be read as part of them (format §3.3): the break would go
 * from the views and from the decisions on the mark. `current` is `text` with the `body` changes.
 *
 * Also the openers of changes whose carrier reaches further than it did: the changes took away the
 * marker that stood on the line after the carrier, such as the closer of a block change whose text
 * is all deleted, and the carrier takes in the blank lines that came after it. The opener would
 * then start the next block, and rejecting the change would join its text to that block.
 */
function phantomCarriers(
  text: string,
  body: readonly TextChange[],
  current: string,
  before: Parsed,
): Phantom[] {
  // Read once, and only when a mark gets as far as needing it: most edits have none that does.
  let shown: string | undefined;
  const shownText = () =>
    (shown ??= current.slice(0, parse(current).ledgerRange?.from ?? current.length));
  // Its line breaks, found once for every opener (see `staleCarriers`).
  let lines: LineIndex | undefined;
  const shownLines = () => (lines ??= new LineIndex(shownText()));
  const found: Phantom[] = [];
  for (const mark of before.marks) {
    for (const segment of mark.segments) {
      const { open, carrier } = segment;
      if (carrier) {
        // A carrier reaches further only where a change took away what came right after it.
        if (mark.kind === 'cmt' || mark.kind === 'hl') continue;
        if (!body.some((change) => change.from <= carrier.to && carrier.to < change.to)) continue;
      }
      const end = markerEnd(text, open.from);
      if (!canCarry(mark, segment) || touches(body, open.from, carrier?.to ?? end)) continue;
      const start = forward(body, open.from);
      if (start === null) continue;
      const to = start + end - open.from;
      if (current.slice(start, to) !== text.slice(open.from, end)) continue;
      const carrierTo = carrierEnd(shownText(), start, to, shownLines());
      if (!carrier) {
        if (carrierTo > to)
          found.push({ kind: mark.kind, by: mark.entry.by, from: start, to, carrierTo });
        continue;
      }
      const was = forward(body, carrier.to);
      if (was !== null && carrierTo > was) {
        found.push({ kind: mark.kind, by: mark.entry.by, from: start, to, carrierTo, grown: true });
      }
    }
  }
  return found;
}

/** Whether the changes leave an opener that had no carrier alone on its line before a block. */
export function leavesPhantomCarrier(
  text: string,
  body: readonly TextChange[],
  current: string,
  before: Parsed,
): boolean {
  return phantomCarriers(text, body, current, before).length > 0;
}

/**
 * What a decision does about the openers that would get a carrier (it took away the marker that
 * stood after them on their line, such as the split in front of a break): the opener of a comment
 * or a highlight goes behind the break, which is the line break, the blank line and the prefix of
 * the next line (`breakEnd`). The marker itself is not touched, and no view changes. The opener of
 * any other mark can not, and the decision is refused: the line break would go from both views,
 * which a comparison of the words does not see.
 *
 * @throws EditError when the opener of another kind of mark would get a carrier.
 */
export function movedPhantoms(
  text: string,
  body: readonly TextChange[],
  current: string,
  before: Parsed,
): TextChange[] {
  const repairs: TextChange[] = [];
  for (const phantom of phantomCarriers(text, body, current, before)) {
    if (phantom.grown) {
      const name = before.ledger.people.find((person) => person.handle === phantom.by)?.name;
      const what = CHANGE_NAMES[phantom.kind] ?? 'change';
      throw new EditError(
        `Decide ${name ?? phantom.by}'s ${what} next to it first: decided now, this change would join the text of that ${what} to the block after it.`,
        'no-legal-placement',
      );
    }
    if (phantom.kind !== 'cmt' && phantom.kind !== 'hl') {
      throw new EditError(
        "A change can't be made here: a marker would be left alone on its line, and the line break after it would be read as part of it.",
        'no-legal-placement',
      );
    }
    const end = breakEnd(current, phantom.to);
    if (end === phantom.to) continue;
    repairs.push(
      { from: phantom.from, to: phantom.from, insert: current.slice(phantom.to, end) },
      { from: phantom.to, to: end, insert: '' },
    );
  }
  return repairs;
}

/** What a refusal calls a mark of each kind. */
const CHANGE_NAMES: Partial<Record<MarkKind, string>> = {
  ins: 'insertion',
  del: 'deletion',
  sub: 'substitution',
  fmt: 'format change',
};

/** The ranges of the markers of the parsed text, with their carriers. */
function hiddenRanges(parsed: Parsed): Range[] {
  const ranges: Range[] = [];
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      ranges.push(openerRange(segment));
      if (segment.close) ranges.push(closerRange(parsed.text, segment.close));
    }
  }
  return ranges.sort((a, b) => a.from - b.from);
}

/** A marker of the parsed text: its mark's kind, whether it closes the mark, and whether it can
 * stand last in front of a block's text with the line break, blank line and prefix after it as its
 * carrier (an opener, but not a split or the mark of a table). */
interface MarkerSpot extends Range {
  kind: MarkKind;
  closes: boolean;
  carries: boolean;
}

/** Whether the opener of the segment can have a carrier: not a split, whose break follows it, and
 * not a mark of a table. */
function canCarry(mark: MarkRange, segment: Segment): boolean {
  if (mark.kind === 'split') return false;
  if (mark.kind === 'ins') return mark.payload !== 'row' && mark.payload !== 'col';
  return !(mark.kind === 'del' && /^(?:row|col)=/.test(segment.payload ?? ''));
}

function markerSpots(parsed: Parsed): MarkerSpot[] {
  const spots: MarkerSpot[] = [];
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      const { kind } = mark;
      spots.push({ ...segment.open, kind, closes: false, carries: canCarry(mark, segment) });
      if (segment.close) spots.push({ ...segment.close, kind, closes: true, carries: false });
    }
  }
  return spots.sort((a, b) => a.from - b.from);
}

/**
 * Where the text of the last line with text before `position` ends, in front of the syntax of a
 * hard break, when `position` is the start of a line's content: the stretch from there to
 * `position` is the line break, the blank lines and the prefix of the line, which no marker is in.
 */
function previousTextEnd(text: string, position: number): number | undefined {
  let start = lineStart(text, position);
  while (start > 0) {
    const before = lineStart(text, start - 1);
    const end = lineEnd(text, before);
    const line = text.slice(before, end);
    if (!/^[ \t>]*$/.test(line)) return end - (HARD_BREAK.exec(line)?.[0].length ?? 0);
    start = before;
  }
  return undefined;
}

/**
 * Moves the closers `[from, to)` that start a line to the end of the line before, by moving the
 * line break, the blank lines and the prefix between them to the other side of the closers
 * (`Para A.⏎⏎<!--/c8d2-->End.` becomes `Para A.<!--/c8d2-->⏎⏎End.`): the mark ends by white space
 * earlier, and no view changes. Not possible when a marker stands in that stretch, or the end of
 * the line before takes none.
 */
function movedBack(
  current: string,
  hidden: readonly Range[],
  from: number,
  to: number,
): TextChange[] | undefined {
  const gapStart = previousTextEnd(current, from);
  if (gapStart === undefined) return undefined;
  if (hidden.some((range) => range.from < from && range.to > gapStart)) return undefined;
  if (inspectPlace(current, hidden, gapStart).kind !== 'ok') return undefined;
  return [
    { from: gapStart, to: from, insert: '' },
    { from: to, to, insert: current.slice(gapStart, from) },
  ];
}

/**
 * Whether a break written at `position` falls between blocks in both views: what stands before it
 * there, in the newest view and in the original view, ends in a blank line, or nothing is there,
 * from the start of the body on (format §3.8). A break written in the middle of a paragraph of
 * either view would split it, and one written after a bullet would leave the bullet alone on its
 * line, which a view shows.
 */
function betweenBlocks(current: string, position: number): boolean {
  const between = (view: DocView) => {
    const before = view.text.slice(bodyStart(view.text), view.map.fromSource(position));
    return /^[\s>]*$/.test(before) || /\n[ \t>]*\n[ \t>]*$/.test(before);
  };
  return between(newestView(current)) && between(originalView(current));
}

/** The markers that stand one after the other from `at`, the first of a line. */
function markersFrom(spots: readonly MarkerSpot[], at: number): MarkerSpot[] {
  const chain: MarkerSpot[] = [];
  for (let spot = spots.find((s) => s.from === at); spot;) {
    chain.push(spot);
    const end: number = spot.to;
    spot = spots.find((s) => s.from === end);
  }
  return chain;
}

/**
 * The markers at the start of a block with text after them, which were not like that before: the
 * changes that give the openers among them the form of §3.3. Closers may stand in front of the
 * opener on its line (where one mark ends and the next starts a block); each opener of the line
 * that can carry gets the break that puts what follows it, the next marker or the text, on a line of
 * its own.
 *
 * A line that ends in closers, which no opener is left to keep off the text, is what a decision
 * leaves when it takes away the opener that did (`removing`); an edit that leaves one is refused
 * (`commitEdit`). The closers of comments and highlights, which change no view, go back to the end
 * of the line before; others get a line of their own. A split or a mark of a table can not be put
 * right.
 */
function scaffolds(
  current: string,
  parsed: Parsed,
  before: Parsed,
  eol: string,
  removing: boolean,
  touched: readonly Range[],
): TextChange[] {
  const warned = new Set(
    before.warnings.flatMap((warning) =>
      warning.code === 'line-start-marker' ? (warning.id ?? []) : [],
    ),
  );
  const hidden = hiddenRanges(parsed);
  const spots = markerSpots(parsed);
  const repairs: TextChange[] = [];
  // A marker that started a line of text before the edit is left where it stands, but for an opener
  // that starts an item's text: a line that starts with a marker opens an HTML block, in a tight
  // list (`**bob**` stays as it is written, and plain text keeps a line break, `<li>bob\n</li>`) and
  // a loose one (`<li>bob</li>` where the newest view has `<li><p>bob</p></li>`), #1974. An edit in
  // its list gives it its line (§3.3) where the list reads otherwise and then reads as its newest
  // view, with its line breaks read (a lazy line under a paragraph, `2. <!--ins x-->bob`, is left).
  // Only the list is read, and only for an edit in it: an edit elsewhere leaves the opener.
  const lists = new Map<number, OldList | undefined>();
  const oldList = (at: number): OldList | undefined => {
    const end = parsed.ledgerRange ? parsed.ledgerRange.from : current.length;
    const lines = listLines(current, at, end);
    if (!touched.some((r) => r.from <= lines.to && lines.from <= r.to)) return undefined;
    const list = listAround(current, at, parsed);
    if (!list) return undefined;
    if (!lists.has(list.from)) {
      lists.set(list.from, listReadsOtherwise(current, list, []) ? list : undefined);
    }
    return lists.get(list.from);
  };
  for (const warning of parsed.warnings) {
    const { range } = warning;
    if (warning.code !== 'line-start-marker' || !range || warning.id === undefined) continue;
    if (current.startsWith('<!--split', range.from)) continue;
    const old = warned.has(warning.id);
    const list = old && movableItemOpener(current, range.from) ? oldList(range.from) : undefined;
    if (old && !list) continue;
    const read = lineStartKind(current, range.from, hidden);
    // Under the definitions a paragraph starts with, an opener stands as at a block's start (#1849),
    // and under a div's opening fence in a pandoc file (#2268).
    // An old opener after a bullet is at its item's start, where the reader of line starts may take
    // a numbered line under a paragraph for a lazy one (#446): micromark decides it below.
    const kind =
      read === 'continuation' &&
      (old || afterDefinitions(current, range.from, hidden) || underDivFence(current, range.from))
        ? 'block'
        : read;
    if (kind !== 'block' && !(removing && kind === 'continuation')) continue;
    const chain = markersFrom(spots, range.from);
    const stop = chain.findIndex((spot) => !spot.closes && !spot.carries);
    const run = stop === -1 ? chain : chain.slice(0, stop);
    const last = run.at(-1);
    if (!last) continue;
    // Closers of comments and highlights alone: they end a mark by white space earlier.
    if (removing && run.every((s) => s.closes && (s.kind === 'cmt' || s.kind === 'hl'))) {
      const moved = movedBack(current, hidden, range.from, last.to);
      if (moved) {
        pushAll(repairs, moved);
        continue;
      }
    }
    if (kind !== 'block') continue;
    const prefix = current.slice(lineStart(current, range.from), range.from);
    const form = scaffold(prefix, eol, afterBullet(current, range.from, hidden));
    const carrying = run.filter((spot) => spot.carries);
    // (An empty insertion that is all of the line's markers, with text after its closer, keeps its
    // closer by its opener: the line goes after the closer, which would otherwise start the text's
    // line, where a renderer reads it as raw HTML, #2570.)
    const each = carrying.map((spot) => {
      const own = run.find((s) => s.closes && s.from === spot.to && s.kind === 'ins');
      const at = own && own === last && spot.kind === 'ins' ? own.to : spot.to;
      return { from: at, to: at, insert: form };
    });
    // On a task's box, where an opener's line under the box would end its paragraph (a loose
    // list), the openers stand one after the other on the box's line, and the last one carries the
    // line break (format §2.6, #1993).
    const lastCarrier = each.at(-1);
    // An opener on the line under another opener's carrier, on a task's box (a second mark that
    // starts the text after the first one): where its own line would end the box's paragraph, it
    // goes up to the box's line, after the opener above, whose carrier it then has (#1969).
    const above = run.every((spot) => !spot.closes)
      ? underBox(current, spots, range.from, prefix, eol)
      : undefined;
    const up: TextChange[] = above
      ? [
          { from: above.to, to: above.to, insert: current.slice(range.from, last.to) },
          { from: range.from, to: last.to, insert: '' },
        ]
      : [];
    // (An old marker is put right only where that reads as the newest view, and not where white
    // space follows it, which its own line would leave at the text's start.)
    if (list) {
      if (above || listReadsOtherwise(current, list, each)) continue;
      pushAll(repairs, each);
      continue;
    }
    if (above && readsOtherwise(current, each) && !readsOtherwise(current, up)) {
      pushAll(repairs, up);
    } else {
      pushAll(
        repairs,
        lastCarrier && each.length > 1 && onTaskBox(prefix) && readsOtherwise(current, each)
          ? [lastCarrier]
          : each,
      );
    }
    // Closers at the end of the line keep the text off no opener: they get a line of their own,
    // where that does not split a paragraph in either view.
    if (removing && stop === -1 && last.closes && betweenBlocks(current, last.to)) {
      repairs.push({ from: last.to, to: last.to, insert: form });
    }
  }
  return repairs;
}

/**
 * The opener on a task's box whose carrier puts the line of `at` under it: `at` stands after the
 * carrier's prefix (`prefix`, nothing but spaces and quote markers), and the opener ends the line
 * before. Undefined where there is none.
 */
function underBox(
  current: string,
  spots: readonly MarkerSpot[],
  at: number,
  prefix: string,
  eol: string,
): MarkerSpot | undefined {
  if (!/^[ \t>]*$/.test(prefix)) return undefined;
  const start = lineStart(current, at);
  if (start < eol.length || current.slice(start - eol.length, start) !== eol) return undefined;
  const end = start - eol.length;
  const opener = spots.find((spot) => spot.to === end && !spot.closes && spot.carries);
  if (!opener) return undefined;
  return onTaskBox(current.slice(lineStart(current, opener.from), opener.from))
    ? opener
    : undefined;
}

/** Whether the text in front of an opener on its line, without markers, ends with a task's box. */
function onTaskBox(prefix: string): boolean {
  return /(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]+$/.test(
    prefix.replace(/<!--[^]*?-->/g, ''),
  );
}

/** Whether `current` with `repairs` reads otherwise than its newest view, to micromark. */
function readsOtherwise(current: string, repairs: readonly TextChange[]): boolean {
  const file = applyChanges(current, repairs);
  const ledger = parse(file).ledgerRange;
  const body = ledger ? file.slice(0, ledger.from) : file;
  return readHtml(body) !== readHtml(newestView(file).text);
}

/** The lines of a list that holds an old opener, in the offsets of the file. */
interface OldList {
  from: number;
  to: number;
}

/** A line's text after its quote markers and indentation. */
const lineRest = (line: string) => line.replace(/^(?:[ \t]*>)*[ \t]*/, '');
const ITEM_LINE = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

/** The line of `text` that holds `at`, before `end`, read as a list reads it. */
function lineAt(text: string, at: number, end: number) {
  const from = lineStart(text, at);
  const next = text.indexOf('\n', at);
  const to = next < 0 || next >= end ? end : next;
  const line = text.slice(from, to).replace(/\r$/, '');
  const rest = lineRest(line);
  return {
    from,
    to,
    blank: rest.trim() === '',
    listy:
      ITEM_LINE.test(rest) || (/^[ \t]/.test(line.replace(/^(?:[ \t]*>)*/, '')) && rest !== ''),
  };
}

/**
 * The lines of the list around `at`: its lines between blank lines, with the runs of lines above
 * and below that a blank line parts from it where they hold an item or an indented line, so that
 * whether the list is loose is in it. Read from `at` outwards, never the whole file.
 */
function listLines(text: string, at: number, end: number): OldList {
  type Line = ReturnType<typeof lineAt>;
  const up = (line: Line) => (line.from > 0 ? lineAt(text, line.from - 1, end) : undefined);
  const down = (line: Line) => (line.to < end ? lineAt(text, line.to + 1, end) : undefined);
  /** The first and last lines of the run of lines (between blank lines) that holds `line`. */
  const run = (line: Line) => {
    let first = line;
    let last = line;
    let any = line.listy;
    for (let l = up(first); l && !l.blank; l = up(first)) {
      first = l;
      any ||= l.listy;
    }
    for (let l = down(last); l && !l.blank; l = down(last)) {
      last = l;
      any ||= l.listy;
    }
    return { first, last, any };
  };
  let { first, last } = run(lineAt(text, at, end));
  for (;;) {
    let l = up(first);
    while (l?.blank) l = up(l);
    if (!l || !first.listy) break;
    const above = run(l);
    if (!above.any) break;
    first = above.first;
  }
  for (;;) {
    let l = down(last);
    while (l?.blank) l = down(l);
    if (!l || !l.listy) break;
    last = run(l).last;
  }
  return { from: first.from, to: last.to };
}

/**
 * The list around `at` (`listLines`), where reading it alone reads it as the file does: undefined
 * where a fence or raw HTML is open above it or in it, or a mark runs across its edges.
 */
function listAround(text: string, at: number, parsed: Parsed): OldList | undefined {
  const { from, to } = listLines(
    text,
    at,
    parsed.ledgerRange ? parsed.ledgerRange.from : text.length,
  );
  const above = text.slice(0, from);
  const here = text.slice(from, to);
  const fences = (source: string) => (source.match(/^[ \t>]*(?:`{3,}|~{3,})/gm) ?? []).length;
  if (fences(above) % 2 === 1 || fences(here) % 2 === 1) return undefined;
  if (above.split('<!--').length !== above.split('-->').length) return undefined;
  const across = (edge: number) =>
    parsed.marks.some((mark) =>
      mark.segments.some(
        (segment) => segment.open.from < edge && (segment.close?.to ?? segment.open.to) > edge,
      ),
    );
  return across(from) || across(to) ? undefined : { from, to };
}

/**
 * Whether the list, with `repairs` (in the offsets of the file, inside the list), reads otherwise
 * than its newest view, with the line breaks read, as the oracle of the suites reads them (format
 * §12). Only the list is read, with the file's ledger.
 */
function listReadsOtherwise(
  current: string,
  list: OldList,
  repairs: readonly TextChange[],
): boolean {
  const here = applyChanges(
    current.slice(list.from, list.to),
    repairs.map((r) => ({ ...r, from: r.from - list.from, to: r.to - list.from })),
  );
  const ledger = parse(current).ledgerRange;
  const file = ledger ? `${here}\n\n${current.slice(ledger.from)}` : here;
  return readHtmlExactly(here) !== readHtmlExactly(newestView(file).text);
}

/**
 * What a body of changes leaves to put right: the changes that give the openers at the start of a
 * block their own line, and take the carrier from an opener that is no longer at the start of one.
 * `current` is `text` with `changes` applied, and `parsed` is what is read in it with the ledger
 * the edit will write, which knows the comments it adds. The result is in the offsets of `current`.
 */
export function placementRepairs(
  text: string,
  changes: readonly TextChange[],
  current: string,
  before: Parsed,
  parsed: Parsed,
  removing = false,
): TextChange[] {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const bodyEnd = parsed.ledgerRange ? parsed.ledgerRange.from : current.length;
  // Carriers that no longer belong go first: they move openers about, and the openers at the start
  // of a block are only known when none is left.
  const stale = staleCarriers(text, changes, current, before, bodyEnd);
  if (stale.length > 0) return stale.sort((a, b) => a.from - b.from);
  // The changes' ranges in `current`.
  let shift = 0;
  const touched = [...changes]
    .sort((a, b) => a.from - b.from)
    .map((change) => {
      const from = change.from + shift;
      shift += change.insert.length - (change.to - change.from);
      return { from, to: from + change.insert.length };
    });
  return scaffolds(current, parsed, before, eol, removing, touched).sort((a, b) => a.from - b.from);
}

/** Whether the marker at `at` follows a bullet or a number on its line, at an item's text's start. */
function startsItemText(text: string, at: number): boolean {
  return /(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(
    text.slice(lineStart(text, at), at).replace(/<!--[^]*?-->/g, ''),
  );
}

/** Whether the old opener at `at` could get its line: it starts an item's text, and no white
 * space follows it and the markers after it, which its own line would leave at the text's start. */
function movableItemOpener(text: string, at: number): boolean {
  if (!startsItemText(text, at)) return false;
  let end = at;
  while (text.startsWith('<!--', end)) {
    const close = text.indexOf('-->', end);
    if (close < 0) return false;
    end = close + 3;
  }
  return !/[ \t]/.test(text[end] ?? '');
}

/**
 * Whether an edit is in a list that holds an opener in the older form, with the item's text after
 * it on its line (which line-start-marker warns of), that the placement could give its line: such
 * an edit goes the whole way, where the placement reads the list (#1974). An edit elsewhere does not.
 */
export function editsItemOpenerList(text: string, parsed: Parsed, edit: TextChange): boolean {
  return parsed.warnings.some((warning) => {
    if (warning.code !== 'line-start-marker' || warning.range === undefined) return false;
    if (!movableItemOpener(text, warning.range.from)) return false;
    const end = parsed.ledgerRange ? parsed.ledgerRange.from : text.length;
    const lines = listLines(text, warning.range.from, end);
    if (edit.from > lines.to || lines.from > edit.to) return false;
    return listAround(text, warning.range.from, parsed) !== undefined;
  });
}
