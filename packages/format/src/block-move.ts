// Moving blocks (format §3.14): the edits that take whole blocks, a run of siblings, from where they
// stand and put them where a gap between siblings is. The units are those of a widened edit
// (`widen-units.ts`): a paragraph, heading or other block, a code block, a table, a quote, a list, a
// list item. They are read from the newest view, so that other people's pending changes are no part
// of what moves: the copy at the new place holds the text as it reads now, and the old place keeps
// the text, with their changes in it, as a deletion. The edits are made as every edit is, by the
// tracked layer (`trackedEdits`, with one group for the marks) or plainly, so a move with Track
// Changes on is one suggestion that is accepted or rejected whole, and reads alike in every order.

import { applyChanges } from './changes.ts';
import { withDialect } from './dialect.ts';
import { acceptMarks, rejectMarks } from './decide.ts';
import { EditError } from './errors.ts';
import { idsIn, newId } from './ids.ts';
import { setLedger } from './ledger-write.ts';
import { parse } from './parse.ts';
import { fineEdits as trackedEdits } from './track.ts';
import type { EditContext, MarkRange, Range, TextChange } from './types.ts';
import { Untrackable, widen } from './widen.ts';
import { unitsOf } from './widen-units.ts';
import type { Unit, UnitKind } from './widen-units.ts';
import { carriedMoves } from './moved-blocks.ts';
import { newestView, originalChanges, originalView } from './views.ts';
import { maxOf, minOf } from './many.ts';

/** A place between two siblings where a run can land. Offsets are in the source of the file. */
export interface BlockGap {
  /** Where the sibling after the gap starts (its line's start); for the gap after the last
   * sibling, where that one ends. Information only: the edits are made from `index`. */
  at: number;
  /** The gap is below the line that `at` ends: the one after the last sibling. */
  after: boolean;
  /** Where the sibling above the gap ends (its last line's end), if there is one. */
  above?: number;
  /** Which gap of the siblings it is: 0 above the first, the count below the last. */
  index: number;
}

/** A run of whole siblings that can move: a block, an item, several of them. */
export interface BlockRun {
  /** The kind of the first, and how many there are. */
  kind: UnitKind;
  count: number;
  /** Where the first block's text starts, past its bullet or quote marker. */
  textFrom: number;
  /** The run in the source: its first line's start to its last line's end. */
  from: number;
  to: number;
  /** The same in the newest view, which names it again for `moveBlockEdits`. */
  viewFrom: number;
  viewTo: number;
  /** Where the run could land, without the places it already stands at. */
  gaps: BlockGap[];
  /** The indexes of its first and last sibling. */
  first: number;
  last: number;
  /** The run ends in a code fence that nothing closes, which holds what follows it: wherever the
   * run goes but last, it would hold other blocks, so it has no place to go (#1103). */
  unclosed?: boolean;
  /** Whether there is a place above and below it. */
  canMoveUp: boolean;
  canMoveDown: boolean;
}

interface Read {
  view: string;
  siblings: Unit[];
  first: number;
  last: number;
  map: ReturnType<typeof newestView>['map'];
}

const overlaps = (unit: Unit, from: number, to: number) =>
  unit.lineFrom <= Math.max(from, to) && Math.min(from, to) <= unit.to;

/** The siblings that `from` to `to` (offsets of the newest view) touches, at the deepest level that
 * holds the whole selection: through lists and quotes, and through an item only into a list or
 * a quote in it. */
function readRun(text: string, from: number, to: number): Read | undefined {
  const { text: view, map } = newestView(text);
  let siblings = unitsOf(view, parse(view));
  if (siblings.length === 0) return undefined;
  let first: number;
  let last: number;
  for (;;) {
    const touched = siblings.flatMap((unit, i) => (overlaps(unit, from, to) ? [i] : []));
    const a = touched[0];
    const b = touched.at(-1);
    if (a === undefined || b === undefined) return undefined;
    first = a;
    last = b;
    const only = siblings[a];
    if (a !== b || !only) break;
    const inside = only.children.filter((child) => overlaps(child, from, to));
    // A selection of the whole unit moves the unit. Otherwise a list or a quote is moved by what
    // is in it; an item is, when the selection is inside a list or a quote of its own (otherwise
    // the item moves whole, with what it holds).
    const whole = Math.min(from, to) < Math.max(from, to) && Math.min(from, to) <= only.lineFrom;
    const covered = Math.max(from, to) >= only.to;
    if (whole && covered) break;
    const low = Math.min(from, to);
    const deeper =
      only.kind === 'list' || only.kind === 'quote'
        ? inside
        : only.kind === 'item'
          ? inside.filter(
              (child) => (child.kind === 'list' || child.kind === 'quote') && low >= child.lineFrom,
            )
          : [];
    if (deeper.length === 0) break;
    siblings = only.children;
  }
  return { view, siblings, first, last, map };
}

const lineEnd = (unit: Unit) => unit.to;
const CLOSER = /^<!--\/[a-z0-9]{4}-->/;

/** Whether a unit is a fenced code block whose fence nothing closes, which holds the rest of its
 * container (#1103). */
function isUnclosed(view: string, unit: Unit): boolean {
  if (unit.kind !== 'code') return false;
  const tail = view.slice(unit.lineFrom, unit.to).split('\n');
  const fence = /^[ \t>]*(`{3,}|~{3,})/.exec(tail[0] ?? '')?.[1];
  if (fence === undefined) return false;
  const closing = new RegExp(`^[ \\t>]*${fence[0] === '~' ? '~' : '`'}{${fence.length},}[ \\t]*$`);
  return !(tail.length > 1 && closing.test(tail.at(-1) ?? ''));
}

/** The gaps of a read: all but the two that touch the run. */
function gapsOf(read: Read): BlockGap[] {
  const { siblings, first, last, map } = read;
  const gaps: BlockGap[] = [];
  // Nothing goes below a fence that nothing closes: it would be the fence's own text.
  const held = siblings.findIndex((unit) => isUnclosed(read.view, unit));
  for (let i = 0; i <= siblings.length; i++) {
    if (i >= first && i <= last + 1) continue;
    if (held !== -1 && i > held) continue;
    const next = siblings[i];
    const previous = siblings[i - 1];
    const above = previous ? { above: map.toSource(lineEnd(previous), -1) } : {};
    if (next) gaps.push({ at: map.toSource(next.lineFrom, -1), after: false, index: i, ...above });
    else if (previous)
      gaps.push({ at: map.toSource(lineEnd(previous), -1), after: true, index: i, ...above });
  }
  return gaps;
}

/**
 * The run of siblings that the selection `range` (offsets of the source) touches, or undefined
 * where there is nothing to move (an empty file, a range in front matter or the ledger). A caret in
 * a paragraph names the paragraph; in an item, the item; a selection of several blocks, those.
 */
export function blockRunAt(text: string, range: Range): BlockRun | undefined {
  const { map } = newestView(text);
  const read = readRun(text, map.fromSource(range.from), map.fromSource(range.to));
  const firstUnit = read?.siblings[read.first];
  const lastUnit = read?.siblings[read.last];
  if (!read || !firstUnit || !lastUnit) return undefined;
  const unclosed = isUnclosed(read.view, lastUnit);
  return {
    kind: firstUnit.kind,
    count: read.last - read.first + 1,
    from: read.map.toSource(firstUnit.lineFrom, 1),
    textFrom: read.map.toSource(firstUnit.from, 1),
    to: read.map.toSource(lastUnit.to, -1),
    viewFrom: firstUnit.lineFrom,
    viewTo: lastUnit.to,
    gaps: unclosed ? [] : gapsOf(read),
    first: read.first,
    last: read.last,
    ...(unclosed ? { unclosed } : {}),
    canMoveUp: read.first > 0 && !unclosed,
    canMoveDown: read.last < read.siblings.length - 1,
  };
}

/** The gap just above the run, or just below it, if there is one. */
export function neighbourGap(run: BlockRun, up: boolean): BlockGap | undefined {
  return run.gaps.find((gap) => gap.index === (up ? run.first - 1 : run.last + 2));
}

/**
 * The edits that move `run` to `gap` (one of its `gaps`): the run's text and the break that follows
 * it (or, for the last of its siblings, the break before it) are taken out, and the text with a
 * break of the siblings' kind goes in at the gap. In offsets of the source, for the tracked layer
 * or for a plain edit, with where the run is in the newest view after them. Exact in the newest
 * view only: another person's pending changes are not carried (§3.14). Undefined when the run, as the file reads now, is not the one the run names
 * (the text has changed since).
 */
export function moveBlockEdits(
  text: string,
  run: BlockRun,
  gap: BlockGap,
): { edits: TextChange[]; moved: Range; verbatim?: true } | undefined {
  const [plan] = plansOf(text, run, gap, false, true);
  if (plan && (plan.anchors > 0 || plan.pending)) {
    // Every way takes out a comment's or a highlight's marker, which typed text can't put back, and
    // the marker left alone would split a list that the move keeps whole (#1052): the text goes as
    // the file has it, markers and all, as edits that are made as they are.
    const own = plansOf(text, run, gap, true, true)[0];
    if (own) return { edits: own.source, moved: own.moved, verbatim: true };
  }
  return plan && { edits: plan.source, moved: plan.moved };
}

/** The edits of one way of writing a move, in offsets of the source and of the newest view (for
 * `widen`). */
interface Plan {
  source: TextChange[];
  view: TextChange[];
  /** Where the moved blocks are in the newest view after the move. */
  moved: Range;
  /** The move brings two lists side by side (`joinsLists`): the fine write isn't sound (#871). */
  joins?: boolean;
  /** How many comments and highlights have a marker in the text that the plan takes out. */
  anchors: number;
  /** The text that the plan takes out holds pending changes (insertions, deletions, replacements,
   * splits, format changes), of anyone. */
  pending: boolean;
  /** The edits are the file's own text, markers and all, taken out and put in again: they can't go
   * through the writers of typed text, which refuse markup. */
  verbatim?: boolean;
  /** The siblings that the run passes move, the other way, and the run stays where it is. */
  passes?: boolean;
  /** Those siblings put in on the other side of the break, which only a held table's move tries. */
  across?: boolean;
}

/**
 * The edits that move siblings `a` to `b` to the gap `g`. The text goes in at the start of the
 * sibling that the gap is above, or, with `behind`, after the end of the sibling above the gap.
 */
function build(
  text: string,
  read: Read,
  a: number,
  b: number,
  g: number,
  behind: boolean,
  verbatim = false,
  plain = false,
): Plan | undefined {
  const { view, siblings, map } = read;
  const firstUnit = siblings[a];
  const lastUnit = siblings[b];
  if (!firstUnit || !lastUnit) return undefined;
  const chunk = view.slice(firstUnit.lineFrom, lastUnit.to);
  const after = siblings[b + 1];
  const before = siblings[a - 1];
  // What takes the run's place in the text: the break after it, or, at the end, the break before.
  const taken: Range = after
    ? { from: firstUnit.lineFrom, to: after.lineFrom }
    : before
      ? { from: before.to, to: lastUnit.to }
      : { from: firstUnit.lineFrom, to: lastUnit.to };
  // The break that stands between siblings here, as the first two of them have it, with one blank
  // line at most: a second (the two line breaks that Return at a soft line break writes with Track
  // Changes on, which read as one after its split) would go into the moved text as a stray blank
  // line (walk seed 307, #1321).
  const [left, right] = siblings;
  const between =
    left && right
      ? view.slice(left.to, right.lineFrom).replace(/^(\n[ \t>]*\n)(?:[ \t>]*\n)+/, '$1')
      : '\n\n';
  const target = siblings[g];
  const above = siblings[g - 1];
  // A block put right below or above an HTML block is put apart from it by a blank line, where the siblings
  // stand apart by a line break alone: the HTML block takes the next line as its own (#1103).
  const precede = target && !(behind && above) ? above : (above ?? siblings.at(-1));
  const before1 = target && !(behind && above);
  const html =
    (precede !== undefined && view[precede.from] === '<') ||
    (before1 && view[firstUnit.from] === '<');
  const breakOf =
    html && left?.kind !== 'item' && !/\n[ \t>]*\n/.test(between)
      ? between.replace(
          /^(\n)([ \t>]*)$/,
          (_, nl: string, prefix: string) => `${nl}${prefix.trimEnd()}\n${prefix}`,
        )
      : between;

  const place =
    target && !(behind && above)
      ? { at: target.lineFrom, insert: chunk + breakOf }
      : { at: (above ?? siblings.at(-1) ?? firstUnit).to, insert: breakOf + chunk };
  // After a block, past the closers of the marks that end it, but not past the ledger.
  let landing = map.toSource(place.at, -1);
  if (place.insert.startsWith(breakOf) && !place.insert.endsWith(breakOf)) {
    for (let m = CLOSER.exec(text.slice(landing)); m; m = CLOSER.exec(text.slice(landing))) {
      landing += m[0].length;
    }
  }
  const byFrom = (x: TextChange, y: TextChange) => x.from - y.from;
  const takenFrom = map.toSource(taken.from, 1);
  const takenTo = map.toSource(taken.to, -1);
  const anchors = parse(text).marks.filter(
    (mark) =>
      (mark.kind === 'cmt' || mark.kind === 'hl') &&
      mark.segments.some(
        (segment) => segment.open.from < takenTo && (segment.close ?? segment.open).to > takenFrom,
      ),
  ).length;
  const pending = parse(text).marks.some(
    (mark) =>
      mark.kind !== 'cmt' &&
      mark.kind !== 'hl' &&
      mark.segments.some(
        (segment) => segment.open.from < takenTo && (segment.close ?? segment.open).to > takenFrom,
      ),
  );
  const lead = place.insert.startsWith(chunk) ? 0 : breakOf.length;
  let insert = place.insert;
  const cut = verbatim
    ? { from: map.toSource(taken.from, -1), to: takenTo }
    : { from: takenFrom, to: takenTo };
  if (verbatim) {
    const own = verbatimChunk(text, map, firstUnit.lineFrom, lastUnit.to, cut);
    if (!own) return undefined;
    insert = place.insert.startsWith(chunk) ? own + breakOf : breakOf + own;
  }
  const removed = taken.to - taken.from;
  // An empty item can't start a list under a line of text: when the move makes one the first of its
  // siblings, a blank line goes above the list, as the file needs to read it (#1103).
  const blank = blankAbove(view, siblings, a, b, g);
  const gain = blank ? blank.insert.length : 0;
  const start = place.at + lead - (place.at > taken.from ? removed : 0) + gain;
  // The blank line goes in with the edit that stands where the list starts: in front of the moved
  // text where it lands first, and in place of the text taken out where that was first.
  const lead1 = blank && g === 0 ? blank.insert : '';
  const gone = plain && blank && g !== 0 ? blank.insert : '';
  const apart: TextChange[] =
    blank && g !== 0 && !plain
      ? [{ from: map.toSource(blank.at, -1), to: map.toSource(blank.at, -1), insert: blank.insert }]
      : [];
  return {
    anchors,
    pending,
    ...(verbatim ? { verbatim } : {}),
    moved: { from: start, to: start + chunk.length },
    source: [
      { from: cut.from, to: cut.to, insert: gone },
      { from: landing, to: landing, insert: lead1 + insert },
      ...apart,
    ].toSorted(byFrom),
    view: [
      { from: taken.from, to: taken.to, insert: gone },
      { from: place.at, to: place.at, insert: lead1 + place.insert },
      ...(blank && g !== 0 && !plain
        ? [{ from: blank.at, to: blank.at, insert: blank.insert }]
        : []),
    ].toSorted(byFrom),
  };
}

/** A line that can't start a list under a line of text: a bare marker, or a number other than 1. */
const CANT_START = /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]*$|(?!0*1[.)])\d{1,9}[.)])/;

/**
 * Where a blank line is needed above a list after a move: the move makes an item with no text the
 * first of the siblings (the moved run, or the one after it where the run was first), and a line of
 * text stands right above the list. Undefined when none is.
 */
function blankAbove(
  view: string,
  siblings: readonly Unit[],
  a: number,
  b: number,
  g: number,
): { at: number; insert: string } | undefined {
  const top = siblings[0];
  if (!top || top.kind !== 'item') return undefined;
  const next = siblings[b + 1];
  const lineAt = (from: number) => {
    const end = view.indexOf('\n', from);
    return view.slice(from, end === -1 ? undefined : end);
  };
  const first =
    g === 0
      ? lineAt(siblings[a]?.lineFrom ?? 0)
      : a === 0 && next
        ? lineAt(next.lineFrom)
        : undefined;
  if (first === undefined || !CANT_START.test(first)) return undefined;
  if (top.lineFrom === 0) return undefined;
  const above = view.slice(view.lastIndexOf('\n', top.lineFrom - 2) + 1, top.lineFrom - 1);
  if (/^[ \t>]*$/.test(above)) return undefined;
  const quote = /^(?:[ \t]*>)*/.exec(view.slice(top.lineFrom))?.[0] ?? '';
  return { at: top.lineFrom, insert: `${quote}\n` };
}

/**
 * The run's own text in the source, with its markers, to be taken out and put in again as it is: the
 * source from the start of the first block's text to the end of the last, and the closers of marks
 * that end it. Undefined when a mark reaches out of it, or lies in what the deletion `cut` takes
 * besides it, which a verbatim move could not carry whole.
 */
function verbatimChunk(
  text: string,
  map: Read['map'],
  viewFrom: number,
  viewTo: number,
  cut: Range,
): string | undefined {
  const from = map.toSource(viewFrom, -1);
  let to = map.toSource(viewTo, -1);
  // The markers that stand right after the last text on its line (a pending deletion, say) go with it.
  const past = map.toSource(viewTo, 1);
  if (past > to && !text.slice(to, past).includes('\n')) to = past;
  for (let m = CLOSER.exec(text.slice(to)); m; m = CLOSER.exec(text.slice(to))) to += m[0].length;
  if (cut.from > from || cut.to < to) return undefined;
  for (const mark of parse(text).marks) {
    for (const segment of mark.segments) {
      const low = segment.open.from;
      const high = Math.max(segment.carrier?.to ?? 0, segment.close?.to ?? segment.open.to);
      const touches = low < cut.to && high > cut.from;
      if (touches && !(low >= from && high <= to)) return undefined;
    }
  }
  return text.slice(from, to);
}

/**
 * The ways to write the move of `run` to `gap`, the first preferred: the run itself moves, put in
 * above the sibling at the gap or after the one above it, then the same text again with the
 * siblings that it passes moving the other way, which reads as the same file.
 */
function plansOf(
  text: string,
  run: BlockRun,
  gap: BlockGap,
  verbatim = false,
  plain = false,
): Plan[] {
  const read = readRun(text, run.viewFrom, run.viewTo);
  const firstUnit = read?.siblings[read.first];
  const lastUnit = read?.siblings[read.last];
  if (!read || !firstUnit || !lastUnit) return [];
  if (firstUnit.lineFrom !== run.viewFrom || lastUnit.to !== run.viewTo) return [];
  const { first, last } = read;
  const g = gap.index;
  if (g >= first && g <= last + 1) return [];
  const plans = [
    build(text, read, first, last, g, false, verbatim, plain),
    build(text, read, first, last, g, true, verbatim, plain),
  ];
  // The siblings that the run passes move the other way, to where the run was.
  const passing =
    g < first
      ? build(text, read, g, first - 1, last + 1, true, verbatim, plain)
      : build(text, read, last + 1, g - 1, first, false, verbatim, plain);
  plans.push(passing && { ...passing, passes: true });
  // They may be put in on the other side of the break there, as the run may: a table that holds
  // another person's pending change then stays where it is, and nothing in it moves (#1373).
  const across =
    g < first
      ? build(text, read, g, first - 1, last + 1, false, verbatim, plain)
      : build(text, read, last + 1, g - 1, first, true, verbatim, plain);
  if (across) plans.push({ ...across, passes: true, across: true });
  const [primary, ...others] = plans.filter((plan): plan is Plan => plan !== undefined);
  if (!primary) return [];
  const joins = joinsLists(read.siblings, first, last, g);
  // Every way reads as the same file, and the run the person moved is where the first puts it.
  const all = [primary, ...others.map((plan) => ({ ...plan, moved: primary.moved }))];
  return all.map((plan) => ({ ...plan, joins }));
}

/**
 * Whether moving siblings `first` to `last` to the gap `g` brings two lists side by side that were
 * not. The newest view reads them as one list (the second nested in the last item of the first, or
 * both a loose list), where the file, with a marker of the move between them, reads two.
 */
function joinsLists(siblings: readonly Unit[], first: number, last: number, g: number): boolean {
  const run = siblings.slice(first, last + 1);
  const rest = siblings.filter((_, i) => i < first || i > last);
  const at = g <= first ? g : g - run.length;
  const after = [...rest.slice(0, at), ...run, ...rest.slice(at)];
  return after.some((unit, i) => {
    const next = after[i + 1];
    return (
      unit.kind === 'list' &&
      next?.kind === 'list' &&
      Math.abs(siblings.indexOf(next) - siblings.indexOf(unit)) !== 1
    );
  });
}

/**
 * Whether a move written as `changes`, whose marks share `group`, is one change as its card decides
 * it: rejecting the group gives the body of `text` back byte for byte, and accepting it the newest
 * view of the plain move (`source`), but for blank lines and the numbers of ordered lists.
 */
function decidesAsAMove(
  text: string,
  changes: readonly TextChange[],
  group: string,
  source: readonly TextChange[],
): boolean {
  const after = applyChanges(text, changes);
  const ids = parse(after)
    .marks.filter((mark) => mark.entry.group === group)
    .map((mark) => mark.id);
  if (ids.length === 0) return false;
  const body = (t: string) => {
    const range = parse(t).ledgerRange;
    return range ? t.slice(0, range.from) : t;
  };
  try {
    const rejected = applyChanges(after, rejectMarks(after, ids));
    if (body(rejected).trimEnd() !== body(text).trimEnd()) return false;
    const accepted = applyChanges(after, acceptMarks(after, ids));
    const plain = applyChanges(
      text,
      source.toSorted((x, y) => x.from - y.from || x.to - y.to),
    );
    return flatView(accepted) === flatView(plain);
  } catch (error) {
    if (error instanceof EditError) return false;
    throw error;
  }
}

/** The newest view of a file, its blank lines one line break and its ordered lists unnumbered. */
const flatView = (file: string) =>
  newestView(file)
    .text.trimEnd()
    .replace(/^(\s*(?:>\s*)*)\d{1,9}([.)])/gm, '$1N$2')
    .replace(/\n(?:[ \t]*\n)+/g, '\n');

/** Whether the tracked `changes` and the plain `source` edits leave the same newest view, but for
 * blank lines (a closer stands alone on its line, §3.12) and the numbers of ordered lists. */
function readsAs(text: string, source: readonly TextChange[], changes: readonly TextChange[]) {
  const flat = (edits: readonly TextChange[]) =>
    newestView(
      applyChanges(
        text,
        edits.toSorted((x, y) => x.from - y.from || x.to - y.to),
      ),
    )
      .text.trimEnd()
      .replace(/^(\s*(?:>\s*)*)\d{1,9}([.)])/gm, '$1N$2')
      .replace(/\n(?:[ \t]*\n)+/g, '\n');
  try {
    return flat(source) === flat(changes);
  } catch (error) {
    if (error instanceof RangeError) return true; // overlapping edits: nothing to compare
    throw error;
  }
}

/** Whether a change writes a marker inside a code unit (a fenced block, indented code, a raw HTML block), past its first line: a move takes
 * whole blocks, and a marker there is read as the code's own text. */
function insideCode(text: string, changes: readonly TextChange[]): boolean {
  const code: Range[] = [];
  const walk = (units: readonly Unit[]) => {
    for (const unit of units) {
      if (unit.kind === 'code') {
        const open = text.indexOf('\n', unit.lineFrom);
        if (open !== -1 && open < unit.to) code.push({ from: open, to: unit.to });
      }
      walk(unit.children);
    }
  };
  walk(unitsOf(text, parse(text)));
  return changes.some(
    (change) =>
      change.insert.includes('<!--') &&
      code.some((range) => range.from < change.from && change.from < range.to),
  );
}

/** Whether `changes` write against or into the copy of a move that carries marks (§3.14). */
function touchesCarried(text: string, changes: readonly TextChange[]): boolean {
  const parsed = parse(text);
  if (!parsed.marks.some((mark) => mark.entry.move !== undefined)) return false;
  const ledgerAt = parsed.ledgerRange?.from ?? text.length;
  const body = changes.filter((change) => change.from < ledgerAt);
  return carriedMoves(text, parsed, true).some((move) =>
    body.some((change) => change.from <= move.span.to && change.to >= move.span.from),
  );
}

/** A line that is a whole tag (CommonMark's seventh kind of HTML block), or a thematic break, with
 * a marker after it. */
const MARKED_TAG_LINE =
  /^[ \t>]*(?:<[A-Za-z][A-Za-z0-9-]*(?:\s[^<>\n]*)?\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>|(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})<!--/gm;

/** Whether `changes` write a marker right after a tag alone on its line, or a thematic break,
 * where `text` had none: the line would read as a paragraph. */
function marksBlockLine(text: string, changes: readonly TextChange[]): boolean {
  const count = (t: string) => {
    const at = parse(t).ledgerRange?.from ?? t.length;
    return t.slice(0, at).match(MARKED_TAG_LINE)?.length ?? 0;
  };
  return count(applyChanges(text, changes)) > count(text);
}

/**
 * The widened write of a move. A table's move never decides another person's pending changes: a
 * replacement that holds them in its old text would turn them into text when it is accepted, so the
 * move is not written tracked: the person is asked first, as for any edit no unit can hold (#1279).
 */
function widenMove(text: string, view: TextChange[], ctx: EditContext, run: BlockRun) {
  const widened = widen(text, view, ctx);
  // A replacement that takes in the copy of a move that carries marks would hold the copy in no
  // old text (it is an insertion), and the marks in it would go: rejecting the move would no longer
  // give the file back (the second move of a carried table). The person is asked first (#1569).
  const carried = carriedMoves(text, parse(text), true);
  const replaced = widened.changes.filter((change) => change.to > change.from);
  if (
    carried.some((move) =>
      replaced.some((change) => change.from < move.span.to && change.to > move.span.from),
    )
  ) {
    throw new Untrackable(
      'no-unit',
      'The move takes in the copy of an earlier move, with the marks it carries.',
    );
  }
  if (run.kind === 'table' && widened.held.length > 0) {
    throw new Untrackable(
      'no-unit',
      'A table is moved past or with another person’s pending changes, which a tracked move would decide.',
      undefined,
      widened.held,
    );
  }
  return widened;
}

/**
 * The tracked move of `run` to `gap`: the edits of `moveBlockEdits` (with where the run lands) written as the author's tracked
 * changes, a deletion at the old place and an insertion at the new, all in one group so that they
 * are decided together. Where a fine write isn't sound (a line break that someone else inserted
 * lies between, a block that can't take a mark), the move is widened: the blocks from the old place
 * to the new are replaced by a substitution, one change, that keeps others' pending changes in its
 * old text (§3.12). Undefined when the run is no longer there.
 *
 * @throws Untrackable when not even the widened write can be made (too many blocks between the
 * places): the caller asks first, and makes the move without tracking (§3.13).
 */
export function trackedBlockMove(
  text: string,
  run: BlockRun,
  gap: BlockGap,
  ctx: EditContext,
): { changes: TextChange[]; moved: Range } | undefined {
  return withDialect(ctx.dialect, () => {
    const plans = plansOf(text, run, gap);
    const [plan] = plans;
    if (!plan) return undefined;
    // The copy of the mover's own move that carries marks, moved again: one move from the old place.
    const again = moveAgain(text, run, gap, ctx);
    if (again) return again;
    const group = ctx.group ?? newId(idsIn(text), ctx.random);
    // The blocks hold marks of their own, which the copy carries: rejecting the move takes it back
    // with them, and accepting it leaves them pending at the new place (#1569, #1463).
    const carried = carriedWrite(text, run, gap, { ...ctx, group }, plan);
    if (carried) return carried;
    // A block that holds a pending change which its copy can't carry stays where it is: only the
    // blocks it passes move, the other way, so that the change is never decided by the move (#1373,
    // #1569). For a table that holds another person's, there is no other way: a replacement would
    // decide it, so the person is asked where this can't be written.
    const end = runEnd(text, run);
    const inRun = (mark: MarkRange) =>
      mark.kind !== 'cmt' &&
      mark.kind !== 'hl' &&
      mark.segments.some(
        (segment) => segment.open.from < end && (segment.close ?? segment.open).to > run.from,
      );
    const marks = parse(text).marks.filter(inRun);
    const held = run.kind === 'table' && marks.some((mark) => mark.entry.by !== ctx.author.handle);
    // A change of a group (an earlier move, the block's own copy moved again) is written as before.
    if (held || marks.some((mark) => mark.entry.group === undefined)) {
      // Only blocks with no pending change of anyone's, the mover's own included: a fine move of
      // text that holds pending changes rewrites them (#1052, the review of #1459).
      for (const next of plans.filter((other) => other.passes && !other.joins && !other.pending)) {
        try {
          const { changes } = trackedEdits(text, next.source, { ...ctx, group });
          if (insideCode(text, changes) || marksBlockLine(text, changes)) continue;
          if (touchesCarried(text, changes)) continue;
          if (!readsAs(text, next.source, changes)) continue;
          const linked = linkMove(text, changes, group);
          // Decided as its card decides it, the move gives the file back byte for byte, or the
          // plain move: a write that joins an earlier change (a second move beside the first) is
          // not one change of its own, and the next way is tried, or the person is asked.
          if (!decidesAsAMove(text, linked, group, next.source)) continue;
          return { changes: linked, moved: next.moved };
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
        }
      }
      if (held) return { changes: widenMove(text, plan.view, ctx, run).changes, moved: plan.moved };
    }
    if (plan.pending && !plan.joins) {
      // Text that holds pending changes goes one way only: the blocks from the old place to the
      // new replaced, with the changes kept in the old text. The fine write puts deletions among
      // the markers of an insertion, a mark each on a line of its own, which read otherwise when
      // some of them are decided and others not (#1052, walk seed 44).
      try {
        return { changes: widenMove(text, plan.view, ctx, run).changes, moved: plan.moved };
      } catch (error) {
        if (!(error instanceof EditError) && !(error instanceof Untrackable)) throw error;
      }
    }
    for (const next of plans.filter((other) => !other.joins && !other.across)) {
      try {
        const { changes } = trackedEdits(text, next.source, { ...ctx, group });
        // A fine write whose newest view has other fences than the file's (a replacement that starts
        // at the closing fence of an earlier code block and writes a stray one, #586 seed 102) is
        // wrong: the next way, then the widened one, which asks if it can't be made.
        if (insideCode(text, changes)) continue;
        // A marker written right after a tag alone on its line, an HTML block's (a picture given a
        // size), or after a thematic break, makes the line a paragraph, which the newest view doesn't
        // read: its closer goes on the next line (§3.5), which the fine write doesn't do. The next
        // way, then the widened one.
        if (marksBlockLine(text, changes)) continue;
        // A write against or into the copy of a move that carries marks is decided otherwise in some
        // orders, with that move's decisions (the review of #1617: a block moved past such a copy):
        // the next way, then the widened one, which asks there.
        if (touchesCarried(text, changes)) continue;
        // A fine write that joins the line above to the item below (a deletion that ends where an
        // item starts takes its bullet, as a Delete over the break does) reads otherwise than the
        // plain move: the next way, then the widened one (#586, block-move-random seed 142).
        if (!readsAs(text, next.source, changes)) continue;
        const linked = linkMove(text, changes, group);
        // Decided as its card decides it, the move gives the file back byte for byte, or the plain
        // move: a write into an earlier move's insertion (a second move of its copy, or of the block
        // beside it) is no change of its own, and the next way is tried, then the widened one, or the
        // person is asked (the review of #1617).
        if (!decidesAsAMove(text, linked, group, next.source)) continue;
        return { changes: linked, moved: next.moved };
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
    return { changes: widenMove(text, plan.view, ctx, run).changes, moved: plan.moved };
  });
}

/**
 * Where the run's own text ends in the source, with the markers that stand right after its last text
 * on its line (a pending deletion of its last words, say) and the closers of marks that end it, as
 * `verbatimChunk` takes them.
 */
function runEnd(text: string, run: BlockRun): number {
  const { map } = newestView(text);
  let to = run.to;
  const past = map.toSource(run.viewTo, 1);
  if (past > to && !text.slice(to, past).includes('\n')) to = past;
  for (let m = CLOSER.exec(text.slice(to)); m; m = CLOSER.exec(text.slice(to))) to += m[0].length;
  return to;
}

/** Where `pos` is once `changes` (sorted, apart) are made: in a replaced range, at its start, or
 * with `assoc` 1 at its end. */
function mapThrough(changes: readonly TextChange[], pos: number, assoc: -1 | 1 = -1): number {
  let delta = 0;
  for (const change of changes) {
    if (change.to < pos || (change.to === pos && change.from < pos)) {
      delta += change.insert.length - (change.to - change.from);
    } else if (change.from <= pos && (change.from < pos || assoc === 1) && change.to >= pos) {
      return change.from + delta + (assoc === 1 ? change.insert.length : 0);
    } else break;
  }
  return pos + delta;
}

/** The siblings of a read, as the newest view has their text. */
const textsOf = (read: Read) =>
  read.siblings.map((unit) => read.view.slice(unit.lineFrom, unit.to));

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((text, i) => text === b[i]);

/**
 * A move of blocks that goes with a pending move of the mover's own among the same siblings, written
 * as one move from where the blocks stood before that one (format §3.14): that move taken back, and
 * the order asked for reached from there by one move, or by none (a move back, which is the first
 * taken back). Only where it matters: the earlier move's copy carries marks, or the blocks moved hold
 * a pending change, where a second move written apart from the first can't be decided as one change
 * of its own (the review of #1617: a second move written into the first one's insertion, whose
 * rejection glued a heading to the paragraph). Undefined where no such move is there, or the order
 * asked for is no one move from the old one: the move is written as any other.
 */
function moveAgain(
  text: string,
  run: BlockRun,
  gap: BlockGap,
  ctx: EditContext,
): { changes: TextChange[]; moved: Range } | undefined {
  const parsed = parse(text);
  if (!parsed.marks.some((mark) => mark.entry.move !== undefined)) return undefined;
  const read = readRun(text, run.viewFrom, run.viewTo);
  if (!read || read.first !== run.first || read.last !== run.last) return undefined;
  const now = textsOf(read);
  const moving = now.slice(run.first, run.last + 1);
  const rest = now.filter((_, i) => i < run.first || i > run.last);
  const at = gap.index <= run.first ? gap.index : gap.index - run.count;
  const want = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  // The mover's own pending moves: one deletion and one insertion, linked, and splits.
  const groups = new Map<string, MarkRange[]>();
  for (const mark of parsed.marks) {
    if (mark.entry.group === undefined) continue;
    groups.set(mark.entry.group, [...(groups.get(mark.entry.group) ?? []), mark]);
  }
  const carried = new Set(carriedMoves(text, parsed).map((move) => move.group));
  const end = runEnd(text, run);
  const holds = parsed.marks.some(
    (mark) =>
      mark.entry.group === undefined &&
      mark.segments.some((s) => s.open.from < end && (s.close ?? s.open).to > run.from),
  );
  const { map } = newestView(text);
  for (const [group, members] of groups) {
    const insertion = members.find((mark) => mark.kind === 'ins');
    const deletion = members.find((mark) => mark.kind === 'del');
    if (!insertion || !deletion || insertion.entry.move !== deletion.id) continue;
    if (members.some((mark) => mark.entry.by !== ctx.author.handle)) continue;
    if (members.some((mark) => !['ins', 'del', 'split'].includes(mark.kind))) continue;
    // Where it matters: the move carries marks, or another mark lies among the blocks the two moves
    // reach, which a second move written apart could decide or write into.
    const reach = [insertion, deletion].flatMap((mark) =>
      mark.segments.flatMap((s) => [s.open.from, (s.close ?? s.open).to]),
    );
    const lo = Math.min(run.from, gap.at, minOf(reach));
    const hi = Math.max(end, gap.at, maxOf(reach));
    const among = parsed.marks.some(
      (mark) =>
        mark.entry.group !== group &&
        mark.segments.some((s) => s.open.from < hi && (s.close ?? s.open).to > lo),
    );
    if (!carried.has(group) && !holds && !among) continue;
    let back: TextChange[];
    try {
      back = rejectMarks(
        text,
        members.map((mark) => mark.id),
      ).toSorted((x, y) => x.from - y.from || x.to - y.to);
    } catch (error) {
      if (error instanceof EditError) continue;
      throw error;
    }
    const rejected = applyChanges(text, back);
    // The siblings there, read from one that is no part of either move.
    const span = {
      from: insertion.segments[0]!.open.from,
      to: insertion.segments.at(-1)!.close?.to ?? insertion.segments.at(-1)!.open.to,
    };
    const steady = read.siblings.find((unit, i) => {
      if (i >= run.first && i <= run.last) return false;
      const from = map.toSource(unit.lineFrom, 1);
      const to = map.toSource(unit.to, -1);
      return to <= span.from || from >= span.to;
    });
    if (!steady) continue;
    const there = newestView(rejected);
    const from = there.map.fromSource(mapThrough(back, map.toSource(steady.lineFrom, 1), 1));
    const to = there.map.fromSource(mapThrough(back, map.toSource(steady.to, -1)));
    const old = readRun(rejected, from, to);
    if (!old || old.siblings.length !== read.siblings.length) continue;
    const before = textsOf(old);
    if (same(before, want)) {
      // A move back: the first move taken back.
      const home = before.indexOf(moving[0]!);
      const first = old.siblings[home]!;
      const last = old.siblings[home + run.count - 1]!;
      return { changes: back, moved: { from: first.lineFrom, to: last.to } };
    }
    // One move from the old order to the one asked for: a run of the blocks that differ, moved down
    // past the rest of them or up past it, the blocks the person moved first.
    let i = 0;
    while (i < want.length && want[i] === before[i]) i++;
    let j = want.length - 1;
    while (j > i && want[j] === before[j]) j--;
    const ways: { first: number; count: number; index: number }[] = [];
    for (let c = 1; c <= j - i; c++) {
      if (same(want.slice(i, j + 1), [...before.slice(i + c, j + 1), ...before.slice(i, i + c)]))
        ways.push({ first: i, count: c, index: j + 1 });
      if (
        same(want.slice(i, j + 1), [
          ...before.slice(j - c + 1, j + 1),
          ...before.slice(i, j - c + 1),
        ])
      )
        ways.push({ first: j - c + 1, count: c, index: i });
    }
    // The blocks the person moved, where one move of them reaches the order; else the blocks they
    // passed, moved the other way, which is the same order.
    const way =
      ways.find((w) => same(before.slice(w.first, w.first + w.count), moving)) ??
      ways.toSorted((x, y) => x.count - y.count)[0];
    if (!way) continue;
    const a = old.siblings[way.first]!;
    const b = old.siblings[way.first + way.count - 1]!;
    const runThere = blockRunAt(rejected, {
      from: there.map.toSource(a.lineFrom, 1),
      to: there.map.toSource(b.to, -1),
    });
    if (!runThere || runThere.first !== way.first || runThere.count !== way.count) continue;
    const gapThere = runThere.gaps.find((other) => other.index === way.index);
    if (!gapThere) continue;
    let done: { changes: TextChange[]; moved: Range } | undefined;
    try {
      done = trackedBlockMove(rejected, runThere, gapThere, ctx);
    } catch (error) {
      if (error instanceof Untrackable || error instanceof EditError) continue;
      throw error;
    }
    if (!done) continue;
    const after = applyChanges(rejected, done.changes);
    // Never at the cost of another change: every mark the file has besides the move taken back is
    // still a mark there, not old text of a replacement that would decide it (a move from the old
    // place past a block that holds a pending change is widened).
    const live = new Set(parse(after).marks.map((mark) => mark.id));
    const taken = new Set(members.map((mark) => mark.id));
    if (parsed.marks.some((mark) => !taken.has(mark.id) && !live.has(mark.id))) continue;
    return { changes: diffOf(text, after), moved: done.moved };
  }
  return undefined;
}

/** The kinds of mark that a moved copy carries live (format §3.14). */
const CARRIED_KINDS = new Set(['ins', 'del', 'sub', 'cmt', 'hl']);

/**
 * The move of blocks that hold marks wholly inside them (another person's pending changes, comments,
 * highlights, the mover's own), written with the marks carried into the copy (format §3.14, #1569):
 * the move as it would be written of the blocks as the original view reads them, a deletion at the
 * old place whose old text is that, and an insertion at the new, and then the marks put back live in
 * the copy, the move's insertion split around an insertion (§3.6). This is the shape of a move whose
 * copy someone edited afterwards (`moved-blocks.ts`), which is decided as a moved row is: rejecting
 * it takes the copy back, marks and all; accepting it leaves them pending at the new place; the
 * marks stay their authors' and are decided on their own. Undefined where the blocks hold no such
 * marks, a mark reaches out of them or is of another kind (a split, a format change, a table's rows
 * or columns), or the write doesn't decide as that: the caller writes the move as before.
 */
function carriedWrite(
  text: string,
  run: BlockRun,
  gap: BlockGap,
  ctx: EditContext & { group: string },
  plan: Plan,
): { changes: TextChange[]; moved: Range } | undefined {
  const parsed = parse(text);
  // From a mark's first marker to the end of its last, in document order.
  const markExtent = (mark: MarkRange): Range => ({
    from: mark.segments[0]!.open.from,
    to: maxOf(mark.segments.map((s) => Math.max(s.open.to, s.carrier?.to ?? 0, s.close?.to ?? 0))),
  });
  const end = runEnd(text, run);
  const touching = parsed.marks.filter((mark) => {
    const where = markExtent(mark);
    return where.from < end && where.to > run.from;
  });
  if (touching.length === 0) return undefined;
  for (const mark of touching) {
    const where = markExtent(mark);
    if (where.from < run.textFrom || where.to > end) return undefined;
    if (!CARRIED_KINDS.has(mark.kind)) return undefined;
    if (mark.entry.group !== undefined || mark.entry.move !== undefined) return undefined;
    if (mark.kind === 'ins' && mark.payload !== undefined) return undefined;
    if (mark.kind === 'del' && /^(?:row|col)=/.test(mark.payload ?? '')) return undefined;
  }
  // The blocks as the original view reads them: the changes that make it, in the blocks only.
  const all = originalChanges(text, parsed, false);
  const inside = all.filter((change) => change.to > run.from && change.from < end);
  if (inside.some((change) => change.from < run.textFrom || change.to > end)) return undefined;
  if (inside.length === 0) return undefined;
  const plainText = applyChanges(text, inside);
  // Where each change is in the plain text, and the file's own text it stands for.
  const pieces: { from: number; to: number; live: string; insertion: boolean }[] = [];
  let shift = 0;
  for (const change of inside) {
    const from = change.from + shift;
    pieces.push({
      from,
      to: from + change.insert.length,
      live: text.slice(change.from, change.to),
      insertion: change.insert === '' && /^<!--ins [a-z0-9]{4}-->/.test(text.slice(change.from)),
    });
    shift += change.insert.length - (change.to - change.from);
  }
  const blockFrom = run.from;
  const blockTo = end + shift;
  const block = plainText.slice(blockFrom, blockTo);
  // The same run and gap in the plain text.
  const plainView = newestView(plainText);
  const plainRun = blockRunAt(plainText, {
    from: run.count === 1 ? run.textFrom : blockFrom,
    to: run.count === 1 ? run.textFrom : blockTo,
  });
  if (
    !plainRun ||
    plainRun.kind !== run.kind ||
    plainRun.count !== run.count ||
    plainRun.first !== run.first ||
    plainRun.from !== blockFrom ||
    plainRun.to !== blockTo
  ) {
    return undefined;
  }
  const plainGap = plainRun.gaps.find((other) => other.index === gap.index);
  if (!plainGap || plainView.text.slice(plainRun.viewFrom, plainRun.viewTo) !== block) {
    return undefined;
  }
  let moved: string;
  try {
    const done = trackedBlockMove(plainText, plainRun, plainGap, ctx);
    if (!done) return undefined;
    moved = applyChanges(plainText, done.changes);
  } catch (error) {
    if (error instanceof EditError || error instanceof Untrackable) return undefined;
    throw error;
  }
  // The copy: the move's insertion, linked to its deletion, whose text without the move's own
  // markers is the blocks as the original view reads them.
  const movedParsed = parse(moved);
  const own = movedParsed.marks.filter((mark) => mark.entry.group === ctx.group);
  const insertion = own.find((mark) => mark.kind === 'ins');
  const deletion = own.find((mark) => mark.kind === 'del');
  if (!insertion || !deletion || insertion.entry.move !== deletion.id) return undefined;
  if (insertion.segments.some((segment) => !segment.close)) return undefined;
  const markers: Range[] = own
    .flatMap((mark) =>
      mark.segments.flatMap((segment) => [
        { from: segment.open.from, to: segment.carrier?.to ?? segment.open.to },
        ...(segment.close ? [segment.close] : []),
      ]),
    )
    .sort((a, b) => a.from - b.from);
  const first = insertion.segments[0]!;
  const contentFrom = first.carrier?.to ?? first.open.to;
  const contentTo = insertion.segments.at(-1)!.close!.from;
  // Offsets of the copy's text (the move's markers taken out) in the file, by where they stand.
  const source: number[] = [];
  let copy = '';
  for (let at = contentFrom; at <= contentTo;) {
    const marker = markers.find((range) => range.from === at && range.to > at);
    if (marker && at < contentTo) {
      at = marker.to;
      continue;
    }
    source.push(at);
    if (at < contentTo) copy += moved[at];
    at++;
  }
  // The copy may hold the break that sets it apart, before or after the blocks.
  const offset = copy.indexOf(block);
  if (offset === -1 || copy.indexOf(block, offset + 1) !== -1) return undefined;
  const edits: TextChange[] = [];
  const id = insertion.id;
  for (const piece of pieces) {
    const a = offset + piece.from - blockFrom;
    const b = offset + piece.to - blockFrom;
    const from = source[a];
    const to = source[b];
    if (from === undefined || to === undefined) return undefined;
    // A piece is put in the copy's text: never across a marker of the move's, nor at its edge.
    if (markers.some((range) => range.from < to && range.to > from)) return undefined;
    if (piece.insertion && (a === 0 || b === copy.length)) return undefined;
    edits.push({
      from,
      to,
      insert: piece.insertion ? `<!--/${id}-->${piece.live}<!--ins ${id}-->` : piece.live,
    });
  }
  let after = applyChanges(moved, edits);
  // The carried marks keep their entries and threads, as the file had them.
  const ledger = structuredClone(parse(after).ledger);
  for (const mark of touching) {
    const entry = parsed.ledger.marks[mark.id];
    if (entry) ledger.marks[mark.id] = entry;
  }
  const threads = parsed.ledger.comments.filter((thread) =>
    touching.some((mark) => mark.id === thread.id),
  );
  for (const thread of threads) {
    if (!ledger.comments.some((other) => other.id === thread.id)) ledger.comments.push(thread);
  }
  after = applyChanges(after, setLedger(after, ledger));
  if (!carriesAsAMove(text, after, ctx.group, run, gap)) return undefined;
  return { changes: diffOf(text, after), moved: plan.moved };
}

/**
 * Whether a carried move, written from `text` as `after` with the group `group`, is decided as a
 * moved row is (format §3.14): the copy is read as one that carries its marks, rejecting the move
 * gives the body back byte for byte, accepting it the file's own text moved, marks and all, and the
 * original view is the file's.
 */
function carriesAsAMove(
  text: string,
  after: string,
  group: string,
  run: BlockRun,
  gap: BlockGap,
): boolean {
  const parsed = parse(after);
  const warnings = (t: string) =>
    parse(t)
      .warnings.map((warning) => warning.code)
      .sort()
      .join();
  if (warnings(after) !== warnings(text)) return false;
  if (!carriedMoves(after, parsed).some((move) => move.group === group)) return false;
  const ids = parsed.marks.filter((mark) => mark.entry.group === group).map((mark) => mark.id);
  const body = (t: string) => {
    const range = parse(t).ledgerRange;
    return range ? t.slice(0, range.from) : t;
  };
  try {
    if (body(applyChanges(after, rejectMarks(after, ids))) !== body(text)) return false;
    const own = plansOf(text, run, gap, true, true)[0];
    if (!own) return false;
    const plain = applyChanges(
      text,
      own.source.toSorted((x, y) => x.from - y.from || x.to - y.to),
    );
    if (flatView(applyChanges(after, acceptMarks(after, ids))) !== flatView(plain)) return false;
    if (flatView(after) !== flatView(plain)) return false;
    return originalView(after).text === originalView(text).text;
  } catch (error) {
    if (error instanceof EditError) return false;
    throw error;
  }
}

/**
 * The changes from `text` to `after`, few and small: the lines that differ, found as the shortest
 * edit of lines (Myers), each run of them trimmed to the characters that differ, so that the blocks a
 * move passes are not written again (the review of #1617). Checked: where the changes don't give
 * `after`, one change from where the texts first differ to where they last do.
 */
function diffOf(text: string, after: string): TextChange[] {
  const whole = (): TextChange[] => {
    let start = 0;
    while (start < text.length && start < after.length && text[start] === after[start]) start++;
    let end = 0;
    while (
      end < text.length - start &&
      end < after.length - start &&
      text[text.length - 1 - end] === after[after.length - 1 - end]
    ) {
      end++;
    }
    if (start === text.length && start === after.length) return [];
    return [{ from: start, to: text.length - end, insert: after.slice(start, after.length - end) }];
  };
  const a = text.split(/(?<=\n)/);
  const b = after.split(/(?<=\n)/);
  const n = a.length;
  const m = b.length;
  const max = n + m;
  // Myers: the furthest x on each diagonal, for each number of edits, to trace back.
  const v = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    if (d > 2000) return whole();
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1))
          ? (v.get(k + 1) ?? 0)
          : (v.get(k - 1) ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v.set(k, x);
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Back from the end: the lines kept, as pairs of indexes.
  const kept: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const w = trace[d]!;
    const k = x - y;
    const prev =
      k === -d || (k !== d && (w.get(k - 1) ?? -1) < (w.get(k + 1) ?? -1)) ? k + 1 : k - 1;
    const px = w.get(prev) ?? 0;
    const py = px - prev;
    while (x > px && y > py) {
      x--;
      y--;
      kept.push([x, y]);
    }
    if (d > 0) {
      x = px;
      y = py;
    }
  }
  kept.reverse();
  // The runs between kept lines, as changes in offsets of `text`, trimmed.
  const offsets = (lines: string[]) => {
    const out = [0];
    for (const line of lines) out.push(out.at(-1)! + line.length);
    return out;
  };
  const oa = offsets(a);
  const ob = offsets(b);
  const changes: TextChange[] = [];
  let ia = 0;
  let ib = 0;
  for (const [ka, kb] of [...kept, [n, m] as [number, number]]) {
    if (ka > ia || kb > ib) {
      let from = oa[ia]!;
      let to = oa[ka]!;
      let insert = after.slice(ob[ib], ob[kb]);
      let lead = 0;
      while (lead < to - from && lead < insert.length && text[from + lead] === insert[lead]) lead++;
      from += lead;
      insert = insert.slice(lead);
      let tail = 0;
      while (
        tail < to - from &&
        tail < insert.length &&
        text[to - 1 - tail] === insert[insert.length - 1 - tail]
      ) {
        tail++;
      }
      to -= tail;
      insert = insert.slice(0, insert.length - tail);
      if (from !== to || insert !== '') changes.push({ from, to, insert });
    }
    ia = ka + 1;
    ib = kb + 1;
  }
  return applyChanges(text, changes) === after ? changes : whole();
}

/**
 * The marks of a fine move linked as a move (format §3.14): each insertion's ledger entry names the
 * first deletion of the group in `move`, and each deletion's the first insertion, as the two halves
 * of a moved table row do (§3.7). The link changes nothing a reader sees or any decision: it says
 * that the insertion is the deletion's text at a new place, so that it can be drawn as a move. The
 * changes are the move's, with the ledger written once, with the links.
 */
function linkMove(text: string, changes: TextChange[], group: string): TextChange[] {
  const after = applyChanges(text, changes);
  const parsed = parse(after);
  const marks = parsed.marks.filter((mark) => mark.entry.group === group);
  const insertion = marks.find((mark) => mark.kind === 'ins');
  const deletion = marks.find((mark) => mark.kind === 'del');
  if (
    !insertion ||
    !deletion ||
    marks.some((mark) => mark.kind !== 'ins' && mark.kind !== 'del' && mark.kind !== 'split')
  ) {
    return changes;
  }
  const ledger = structuredClone(parsed.ledger);
  for (const mark of marks) {
    const entry = ledger.marks[mark.id];
    if (entry && mark.kind !== 'split')
      entry.move = mark.kind === 'ins' ? deletion.id : insertion.id;
  }
  const linked = applyChanges(after, setLedger(after, ledger));
  if (linked === after) return changes;
  // The ledger is the end of the file: the move's own changes without the ledger's, and one change
  // from where the text they make first differs from the linked one.
  const ledgerAt = parse(text).ledgerRange?.from;
  const inLedger = (change: TextChange) =>
    change.insert.includes('<!-- redlines') || (ledgerAt !== undefined && change.from >= ledgerAt);
  const body = changes.filter((change) => !inLedger(change));
  const mid = applyChanges(text, body);
  if (mid === linked) return body;
  let start = 0;
  while (start < mid.length && mid[start] === linked[start]) start++;
  let end = 0;
  while (
    end < mid.length - start &&
    mid[mid.length - 1 - end] === linked[linked.length - 1 - end]
  ) {
    end++;
  }
  const delta = mid.length - text.length;
  let shift = 0;
  let lastEnd = 0;
  for (const change of body.toSorted((a, b) => a.from - b.from)) {
    lastEnd = change.from + shift + change.insert.length;
    shift += change.insert.length - (change.to - change.from);
  }
  if (start < lastEnd) return changes;
  return [
    ...body,
    {
      from: Math.max(start - delta, 0),
      to: mid.length - end - delta,
      insert: linked.slice(start, linked.length - end),
    },
  ];
}
