// Format changes as intents (docs/research/multiuser.md §4.2): a toggle, a block's type, a link, a
// check, an indent, kept as what the person asked for (`FormatOp` carries its target: "bold on",
// not "toggle bold"), over the ranges they asked it of, with who, when and the bytes of the ids the
// format drew. `writeFormat` is the one place that writes them; `deriveFormat` writes the same
// again, on the text it was made on or on newer text, and gives what the first time gave.
//
// The ops of two people at once compose as Docs does: bold and italic both apply, and the last
// block type set wins, because each is derived again from its target on the newest text.

import {
  applyChanges,
  EditError,
  fineFormat,
  parse,
  TAKES_IN,
  trackedFormat,
  trackedFormatRanges,
  untrackedFormat,
} from '@redlines/format';
import type {
  EditContext,
  FormatOp,
  MarkdownDialect,
  Person,
  Range,
  TextChange,
} from '@redlines/format';
import { ChangeSet } from '@codemirror/state';
import { recording, replaying } from './intent.ts';

/** Which of the format's writers an intent used with Track Changes on. */
export type FormatWriter =
  /** `trackedFormat`: the fine form, else the unit that holds it. */
  | 'tracked'
  /** `fineFormat`: the fine form only; a block's keys try the unit next, as their own step. */
  | 'fine'
  /** `trackedFormatRanges`: many ranges at once, as the cells of a rectangle. */
  | 'ranges';

export interface FormatIntent {
  kind: 'format';
  id: string;
  tracking: boolean;
  ranges: readonly Range[];
  op: FormatOp;
  writer: FormatWriter;
  compose?: boolean;
  /** Several ranges written from the first to the last, where the last to the first was refused
   * (#2370): written again so, the ids it drew are drawn again in the same order. */
  forward?: boolean;
  /** The group of the marks of several ranges, decided together. */
  group?: string;
  author: Person | null;
  /** The dialect of the file it was written for (format §9.1). */
  dialect?: MarkdownDialect;
  /** To the minute. Empty when the format was written without tracking. */
  time: string;
  drawn: readonly (readonly number[])[];
}

/** What a caller says of a format change it asks for. */
export interface FormatRequest {
  tracking: boolean;
  /** In the order of the text, apart. */
  ranges: readonly Range[];
  op: FormatOp;
  writer?: FormatWriter;
  /** Write even one range as several are (each on the text before it, composed), as the Format
   * menu's commands over a selection of cells always did. */
  compose?: boolean;
  /** The ranges from the first to the last only (`FormatIntent.forward`). */
  forward?: boolean;
  group?: string;
  author: Person | null;
  time: string;
  /** The dialect of the file (format §9.1); GitHub's when left out. */
  dialect?: MarkdownDialect;
  /** Where ids come from; none for the system's. */
  random?: (n: number) => Uint8Array;
  /** Refuse a tracked write that takes another person's pending change out of the file (#2339). */
  keepTheirs?: boolean;
}

/**
 * The changes the format writes for the request, and the intent that says how. One range is one
 * write of the format; several are written from the last to the first, each on the text the ones
 * after it left, and composed, as the Format and Paragraph menus do.
 *
 * @throws EditError when the format refuses it.
 */
export function writeFormat(
  text: string,
  request: FormatRequest,
): { changes: TextChange[]; intent: Omit<FormatIntent, 'id'> } {
  const { tracking, ranges, op, group, author, time } = request;
  const writer = request.writer ?? 'tracked';
  const drawing = recording(request.random);
  let forward = request.forward === true;
  const ctx = (): EditContext => ({
    author: needAuthor(author, tracking),
    time,
    random: drawing.random,
    ...(request.dialect === undefined ? {} : { dialect: request.dialect }),
    ...(group === undefined ? {} : { group }),
  });
  const made = (() => {
    if (tracking && writer === 'ranges')
      return trackedFormatRanges(text, ranges, op, ctx()).changes;
    if (ranges.length === 1)
      return one(text, ranges[0]!, op, tracking, writer, ctx, author, drawing, request.dialect);
    const composed = (order: readonly Range[]) => {
      let doc = text;
      let total = ChangeSet.empty(text.length);
      for (const found of order) {
        const range = { from: total.mapPos(found.from, -1), to: total.mapPos(found.to, 1) };
        const step = one(doc, range, op, tracking, writer, ctx, author, drawing, request.dialect);
        const set = ChangeSet.of(
          step.map(({ from, to, insert }) => ({ from, to, insert })),
          doc.length,
        );
        doc = applyChanges(doc, step);
        total = total.compose(set);
      }
      return total;
    };
    // From the last range to the first, so that each is written on text the ones before it left as
    // it was. Where the format refuses that order, the first to the last: an item whose lines under
    // it a wider marker re-indents is written before the items after it turn, while its list is
    // still the one it was in (#2370).
    let total: ChangeSet;
    if (forward) total = composed(ranges);
    else {
      try {
        total = composed(ranges.toReversed());
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
        // The draws of the refused order are none of the intent's.
        drawing.drawn.length = 0;
        try {
          total = composed(ranges);
        } catch {
          throw error;
        }
        forward = true;
      }
    }
    const changes: TextChange[] = [];
    total.iterChanges((from, to, _a, _b, inserted) =>
      changes.push({ from, to, insert: inserted.toString() }),
    );
    return changes;
  })();
  // A list type written for a whole level (#2339) never takes another person's pending change in
  // the level's other items into a replacement's old text, which the caret's item alone would not
  // reach: it is refused in the words the editor asks in, and made without tracking on Make Edit
  // (#1601).
  if (tracking && request.keepTheirs && takesTheirs(text, made, author)) {
    throw new EditError(TAKES_IN, 'would-hide-marks');
  }
  return {
    changes: made,
    intent: {
      kind: 'format',
      tracking,
      ranges,
      op,
      writer,
      ...(request.compose ? { compose: true } : {}),
      ...(forward ? { forward: true } : {}),
      ...(group === undefined ? {} : { group }),
      author,
      ...(request.dialect === undefined ? {} : { dialect: request.dialect }),
      time: tracking ? time : '',
      drawn: drawing.drawn,
    },
  };
}

function needAuthor(author: Person | null, tracking: boolean): Person {
  // A tracked intent is always written by someone: a missing author is a bug of the caller's.
  if (!author && tracking) throw new TypeError('A tracked format needs an author.');
  return author as Person;
}

function one(
  text: string,
  range: Range,
  op: FormatOp,
  tracking: boolean,
  writer: FormatWriter,
  ctx: () => EditContext,
  author: Person | null,
  drawing: { random: ((n: number) => Uint8Array) | undefined },
  dialect: MarkdownDialect | undefined,
): TextChange[] {
  if (!tracking) {
    try {
      return untrackedFormat(text, range, op, {
        ...(drawing.random ? { random: drawing.random } : {}),
        ...(author ? { author } : {}),
        ...(dialect === undefined ? {} : { dialect }),
      });
    } catch (error) {
      const own =
        author && error instanceof EditError ? inOwnInsertion(text, range, op, ctx, author) : null;
      if (own) return own;
      throw error;
    }
  }
  return (writer === 'fine' ? fineFormat : trackedFormat)(text, range, op, ctx()).changes;
}

/** A line's container prefix, then nothing but markers. */
const AFTER_LINE_MARKERS =
  /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?(?:<!--[\s\S]*?-->[ \t]*)+$/;

/** The text of `text`'s line before `at`. */
const lineBefore = (text: string, at: number) => text.slice(text.lastIndexOf('\n', at - 1) + 1, at);

/**
 * A format of text that the author's own pending insertion holds, with Track Changes off (#2080):
 * the syntax goes in as typed text of the insertion, as the tracked write puts it there, so that
 * accepting keeps it with the rest and rejecting takes it with the rest. Only where that write
 * makes no mark, so that nothing is tracked that the author didn't type with Track Changes on; null
 * where it makes one, or refuses.
 */
function inOwnInsertion(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: () => EditContext,
  author: Person,
): TextChange[] | null {
  if (op.kind !== 'inline' && op.kind !== 'clear' && op.kind !== 'link') return null;
  let changes: TextChange[];
  try {
    changes = trackedFormat(text, range, op, ctx()).changes;
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
  const parsed = parse(text);
  // The ledger is left as it is: no entry is added, and nothing else in it changes.
  const limit = parsed.ledgerRange?.from ?? text.length;
  const inText = changes.filter((change) => change.to <= limit);
  if (inText.length === 0 || changes.some((change) => change.from < limit && change.to > limit)) {
    return null;
  }
  // Every change is inside the text of an insertion of the author's own, never around it: syntax
  // around a whole insertion would stay when it is rejected (#2080).
  const own = parsed.marks
    .filter((mark) => mark.kind === 'ins' && mark.entry.by === author.handle)
    .flatMap((mark) => mark.segments)
    .filter((segment) => segment.close !== undefined);
  const inside = (change: TextChange) =>
    own.some((segment) => segment.open.to <= change.from && change.to <= segment.close!.from);
  if (!inText.every(inside)) return null;
  // Syntax right after the markers that start a line would be read as part of an HTML block.
  if (
    inText.some(
      (change) => change.insert !== '' && AFTER_LINE_MARKERS.test(lineBefore(text, change.from)),
    )
  ) {
    return null;
  }
  const marks = (doc: string) =>
    parse(doc)
      .marks.map((mark) => mark.id)
      .sort()
      .join(' ');
  if (marks(applyChanges(text, changes)) !== marks(text)) return null;
  return inText;
}

/**
 * The changes an intent makes on `text`: what it wrote the first time, on the text it was made on.
 * On newer text, `ranges` are the places of its words there (`rederive.ts` places them), and ids
 * that are taken are drawn past.
 *
 * @throws EditError when the format refuses it there.
 */
export function deriveFormat(
  text: string,
  intent: FormatIntent,
  ranges: readonly Range[] = intent.ranges,
): TextChange[] {
  // Words that are gone have nothing to format: nothing is done, and nothing said.
  if (!ranges.length) return [];
  return writeFormat(text, {
    tracking: intent.tracking,
    ranges,
    op: intent.op,
    writer: intent.writer,
    ...(intent.compose ? { compose: true } : {}),
    ...(intent.forward ? { forward: true } : {}),
    ...(intent.group === undefined ? {} : { group: intent.group }),
    author: intent.author,
    time: intent.time,
    ...(intent.dialect === undefined ? {} : { dialect: intent.dialect }),
    random: replaying(intent),
  }).changes;
}

/** Whether `changes` take a pending change of someone other than `author` out of `text`: one of
 * theirs that is there before and not after. */
function takesTheirs(text: string, changes: readonly TextChange[], author: Person | null): boolean {
  if (changes.length === 0) return false;
  const theirs = (file: string) =>
    parse(file)
      .marks.filter((mark) => mark.entry.by !== author?.handle)
      .map((mark) => mark.id);
  const before = theirs(text);
  if (before.length === 0) return false;
  const after = new Set(theirs(applyChanges(text, changes)));
  return before.some((id) => !after.has(id));
}
