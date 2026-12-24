// An edit in the new text of the author's own pending substitution (format §3.6, "Editing your own
// pending change"): a picture aligned, then aligned back, then aligned again (#2031). The new text
// is the author's, so the edit changes it in place; where it is the old text again, the
// substitution goes. It never writes a second substitution inside the first, which a reader can't
// find the picture in.

import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { changesBetween } from './edit-support.ts';
import { excerptOf, type Excerpt } from './excerpt.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { readHtmlExactly } from './micromark-read.ts';
import type { EditContext, MarkRange, Parsed, TextChange } from './types.ts';
import { newestView } from './views.ts';

/** A tag alone on its line with a closer right after it. */
const LONE_TAG_CLOSED = /(?:^|\n)[ \t>]*<[^<>\n]+><!--\/[a-z0-9]{4}-->/;
/** New text that ends in a tag alone on its line, which its closer would follow on that line. */
const LONE_TAG_END = /(?:^|\n)[ \t>]*<[^<>\n]+>$/;

/** `text` without the line breaks (and the spaces on those lines) at its start and its end. */
function trimmed(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+/, '').replace(/(?:\r?\n[ \t]*)+$/, '');
}

interface Written {
  changes: TextChange[];
  markIds: string[];
  extendedIds: string[];
}

/**
 * `write()`, the edit as the writers make it, or, where `edits` lie in the new text of one pending
 * substitution of the author's whose new text holds no marker and whose old text holds no mark, and
 * `write()` would put a substitution of the author's inside it (or can't write it at all), or would
 * leave its new text the old text again:
 * - the substitution rejected, where the edit gives its old text back: the bytes before it;
 * - else the edit written afresh on the file with the substitution rejected (`fresh`), as one
 *   substitution of the old text by the new.
 * Another person's substitution is no concern here: an edit in its new text is written inside it.
 */
export function againInOwnSub(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  writeOn: (text: string, edits: readonly TextChange[], ctx: EditContext) => Written,
  fresh: (text: string, edits: readonly TextChange[], ctx: EditContext) => Written,
  readsOther: (text: string, changes: readonly TextChange[]) => boolean,
  near = false,
): Written {
  const writeWith = (made: EditContext) => writeOn(text, edits, made);
  const write = () => writeWith(ctx);
  // No substitution in the file: nothing to read (the cost of a keystroke stays as it was).
  if (!text.includes('<!--sub ')) return write();
  const parsed = parse(text);
  const end = parsed.ledgerRange?.from ?? text.length;
  const body = edits.filter((edit) => edit.from < end);
  if (body.length === 0 || body.length !== edits.length) return write();
  const from = Math.min(...body.map((edit) => edit.from));
  const to = Math.max(...body.map((edit) => edit.to));
  const sub = ownSubHolding(parsed.marks, ctx.author.handle, from, to);
  // A substitution with more to it than its author and time (a note, a group, a move, the markup it
  // simplified, fields of another version) is kept as it is: the edit is written in it.
  const more = (entry: Record<string, unknown>) =>
    Object.keys(entry).some((key) => key !== 'by' && key !== 'at' && entry[key] !== undefined);
  if (!sub || more(sub.entry as unknown as Record<string, unknown>)) return write();
  const segment = sub.segments[0]!;
  const inside = (mark: MarkRange) =>
    mark !== sub &&
    mark.segments.some(
      (g) => g.open.from < segment.content.to && (g.close?.to ?? g.open.to) > segment.content.from,
    );
  if (parsed.marks.some(inside)) return write();
  // In a long file, on the blocks around the edit with the ledger (`excerptOf`): what is written
  // there reads only them, and the rest of the file stays as it is (the review of #2542: the
  // fourth space read a 0.5 MB file whole, more than once, 1.2 to 3.8 s).
  // Not where a link reference definition stands, which a reference outside the blocks may use.
  const excerpt =
    near || /^[ \t>]*\[[^\]\n]+\]:/m.test(text) ? undefined : excerptOf(text, parsed, edits);
  if (excerpt) {
    const at = excerpt.toExcerpt;
    const there = edits.map((edit) => ({ ...edit, from: at(edit.from), to: at(edit.to) }));
    const done = againInOwnSub(excerpt.text, there, ctx, writeOn, fresh, readsOther, true);
    const whole = inFile(text, parsed, excerpt, applyChanges(excerpt.text, done.changes));
    if (whole !== null) return { ...done, changes: changesBetween(text, whole) };
  }
  // The ids the first write drew, for the write afresh to draw again.
  const drawn: Uint8Array[] = [];
  const original = ctx.random;
  const recording: EditContext = original
    ? {
        ...ctx,
        random: (n) => {
          const bytes = original(n);
          drawn.push(Uint8Array.from(bytes));
          return bytes;
        },
      }
    : ctx;
  // The edit as the writers make it, at the cost they make it. A write they refuse stays refused:
  // the refusal is theirs, and nothing here nests.
  let first: Written;
  try {
    first = writeWith(recording);
  } catch (error) {
    // The writers refuse the edit in the substitution's new text, where it reads as code that would
    // hold the substitution's closer (a quote's fourth space, #2323): written afresh on the file
    // with the substitution rejected, as the first edit was, where that writes it; else refused.
    // Not where its old text holds a mark (§3.6), as below.
    if (payloadMarksOf(parsed).some((found) => found.chain[0]?.owner === sub.id)) throw error;
    const afresh = writtenAfresh(text, edits, sub, ctx, fresh, readsOther);
    if (afresh) return afresh;
    throw error;
  }
  // A letter typed in front of a `>` that is the new text's own, which the writers put after it
  // (the review of #2542): written afresh, where that reads right. Not a space, which the writers
  // put after a quote's marker as in any quote, nor a letter put after an item's indent, as after a
  // split.
  if (first.changes.length > 0 && putPastQuote(text, edits, first.changes)) {
    const afresh = writtenAfresh(text, edits, sub, ctx, fresh, readsOther);
    if (afresh) return afresh;
  }
  // Where they took the substitution away, as text deleted back to its old text does, that stands.
  const { open } = segment;
  if (
    first.markIds.length === 0 &&
    first.changes.some((change) => change.from <= open.from && open.to <= change.to)
  ) {
    return first;
  }
  // The new text with the edits in it, and the old text, each without the line breaks around it.
  const raw = applyChanges(
    text.slice(segment.content.from, segment.content.to),
    edits.map((edit) => ({
      ...edit,
      from: edit.from - segment.content.from,
      to: edit.to - segment.content.from,
    })),
  );
  const now = trimmed(raw);
  const old = segment.payload ?? sub.payload ?? '';
  // Line prefixes (an item's indentation, a quote's markers) aside: the old text has none.
  const bare = (t: string) => oneBlankLine(t.replaceAll('\r\n', '\n')).replace(/^[ \t>]*/gm, '');
  // Its old text again, which can only be where the two are about as long. Text deleted back to it
  // is the writers' (format §3.6): only an edit that writes text is read here.
  const back =
    edits.some((edit) => edit.insert !== '') &&
    Math.abs(now.length - old.length) <= 2 * (old.split('\n').length + 2) &&
    bare(now) === bare(trimmed(old));
  // The edit written in place, with no mark of its own, and no closer left right after a tag alone
  // on its line: as the writers make it.
  if (!back && first.markIds.length === 0 && !LONE_TAG_END.test(raw)) return first;
  if (payloadMarksOf(parsed).some((found) => found.chain[0]?.owner === sub.id)) {
    return first;
  }
  // A write that nests no substitution of the author's, and closes no replacement after a lone
  // tag, is kept before anything is rejected or read (a Return's split inside it): the cost of the
  // key stays the writers'.
  const wrong = (from: string, changes: readonly TextChange[]) =>
    LONE_TAG_CLOSED.test(applyChanges(from, changes)) && readsOther(from, changes);
  const kept = () =>
    !nestsOwn(applyChanges(text, first.changes), sub.id, ctx.author.handle) &&
    !wrong(text, first.changes);
  if (!back && kept()) return first;
  const target = newestView(applyChanges(text, edits)).text;
  let rejected: TextChange[];
  try {
    rejected = reject(text, sub.id, ctx.dialect);
  } catch {
    return first;
  }
  const dropped = applyChanges(text, rejected);
  const before = newestView(dropped);
  // Its old text again: the substitution goes, and the bytes are as they were before it.
  // Or, its new text being its old text, with its opener and its closer each alone on a line, they
  // differ only in a line the closer's line leaves blank (in an item, a blank line that would make
  // the list loose): it goes, as the closer's line does.
  const unblank = (t: string) => t.replace(/^[ \t]*\r?\n/gm, '');
  const markersAlone = /^\r?\n/.test(raw) && /\r?\n[ \t>]*$/.test(raw);
  if (
    sameText(before.text, target) ||
    (back && markersAlone && unblank(before.text) === unblank(target))
  ) {
    return { changes: changesBetween(text, dropped), markIds: [], extendedIds: [] };
  }
  const written = first;
  // (`wrong`: a write that closes a replacement right after a tag alone on its line, which a reader
  // of the file reads as an HTML block holding the closer, and the newest view as the tag, §3.5.)
  if (back && kept()) return written;
  // Written afresh, as the first edit was: one substitution of the old text by the new.
  const change = oldTextReplaced(text, edits, sub, rejected, dropped) ?? viewChange(before, target);
  let again: Written;
  try {
    again = fresh(dropped, [change], replaying(ctx, drawn));
  } catch {
    return written;
  }
  // Only where the file reads as its newest view (the review of #2542: an item's or a quote's
  // spaces made the new text code that held the closer).
  if (wrong(dropped, again.changes) || readsOther(dropped, again.changes)) return written;
  const result = applyChanges(dropped, again.changes);
  if (!sameText(newestView(result).text, target)) return written;
  // Never another person's mark in the new substitution, or moved by it (the review of #2542).
  if (movesTheirs(dropped, result, ctx.author.handle)) return written;
  return { changes: changesBetween(text, result), markIds: again.markIds, extendedIds: [] };
}

/**
 * The edit written afresh on `text` with `sub` rejected, as one substitution of its old text by
 * the new, where that gives the newest view the edit makes, leaves every mark of another person's
 * as it was (`movesTheirs`), and reads as its newest view (`readsOther`); else null.
 */
function writtenAfresh(
  text: string,
  edits: readonly TextChange[],
  sub: MarkRange,
  ctx: EditContext,
  fresh: (text: string, edits: readonly TextChange[], ctx: EditContext) => Written,
  readsOther: (text: string, changes: readonly TextChange[]) => boolean,
): Written | null {
  try {
    const target = newestView(applyChanges(text, edits)).text;
    const rejected = reject(text, sub.id, ctx.dialect);
    const dropped = applyChanges(text, rejected);
    const before = newestView(dropped);
    const change =
      oldTextReplaced(text, edits, sub, rejected, dropped) ?? viewChange(before, target);
    const again = fresh(dropped, [change], ctx);
    if (readsOther(dropped, again.changes)) return null;
    const result = applyChanges(dropped, again.changes);
    if (!sameText(newestView(result).text, target)) return null;
    if (movesTheirs(dropped, result, ctx.author.handle)) return null;
    return { changes: changesBetween(text, result), markIds: again.markIds, extendedIds: [] };
  } catch {
    return null;
  }
}

/** The file with the excerpt's blocks as `result` has them, and `result`'s ledger: null where the
 * result doesn't keep the blank line before its ledger that the excerpt has. */
function inFile(text: string, parsed: Parsed, excerpt: Excerpt, result: string): string | null {
  const ledger = parsed.ledgerRange!;
  const after = parse(result).ledgerRange;
  if (!after) return null;
  const gap = excerpt.ledgerAt - excerpt.text.slice(0, excerpt.ledgerAt).trimEnd().length;
  if (result.slice(after.from - gap, after.from).trim() !== '') return null;
  const head = result.slice(0, after.from - gap);
  const from = excerpt.toFile(0);
  const to = excerpt.toFile(excerpt.ledgerAt - gap);
  return `${text.slice(0, from)}${head}${text.slice(to, ledger.from)}${result.slice(after.from)}`;
}

/**
 * Whether `result` changes a mark of another person's that `text` has: gone, or its kind, its
 * segments' bytes or its entry changed, or now inside a mark of the author's (moved into a payload,
 * or written inside the author's new substitution).
 */
function movesTheirs(text: string, result: string, me: string): boolean {
  const before = parse(text);
  const after = parse(result);
  const bytes = (t: string, mark: MarkRange) =>
    mark.segments.map((g) => t.slice(g.open.from, (g.close ?? g.open).to)).join('|');
  // How many of the author's marks hold the mark's opener in their text.
  const holders = (read: Parsed, mark: MarkRange) =>
    read.marks.filter(
      (other) =>
        other.entry.by === me &&
        other.segments.some(
          (g) =>
            g.close !== undefined &&
            mark.segments.some((h) => g.content.from <= h.open.from && h.open.from < g.content.to),
        ),
    ).length;
  return before.marks.some((mark) => {
    if (mark.entry.by === me) return false;
    const now = after.marks.find((found) => found.id === mark.id);
    return (
      !now ||
      now.kind !== mark.kind ||
      bytes(result, now) !== bytes(text, mark) ||
      JSON.stringify(now.entry) !== JSON.stringify(mark.entry) ||
      holders(after, now) !== holders(before, mark)
    );
  });
}

/**
 * The edit as it is made on the file with the substitution rejected: its old text, where it stands
 * there, replaced by its new text with the edits in it, each without the line breaks around it,
 * as a first edit of the old text is (the Image menu's replaces the whole picture). Null where the
 * old text isn't found where the substitution was.
 */
function oldTextReplaced(
  text: string,
  edits: readonly TextChange[],
  sub: MarkRange,
  rejected: readonly TextChange[],
  dropped: string,
): TextChange | null {
  const segment = sub.segments[0]!;
  const old = segment.payload ?? sub.payload ?? '';
  const opener = segment.open.from;
  let at = opener;
  let delta = 0;
  for (const change of rejected.toSorted((a, b) => a.from - b.from)) {
    if (change.to <= opener && change.from < opener) {
      delta += change.insert.length - (change.to - change.from);
    } else break;
  }
  at += delta;
  const written = [old, old.replaceAll('\n', '\r\n')].find((form) => dropped.startsWith(form, at));
  if (written === undefined) return null;
  const { content } = segment;
  const shifted = edits.map((edit) => ({
    ...edit,
    from: edit.from - content.from,
    to: edit.to - content.from,
  }));
  const now = applyChanges(text.slice(content.from, content.to), shifted);
  const lead = (s: string) => /^(?:[ \t]*\r?\n)*/.exec(s)![0].length;
  const trail = (s: string) => /(?:\r?\n[ \t]*)*$/.exec(s)![0].length;
  // The first line's prefix stands before the old text already: the prefix of the line the
  // substitution's opener is on (a quote's markers, an item's indentation), no more. Spaces typed
  // past it are the new text's own, which may make it indented code (#2323).
  const before = text.slice(text.lastIndexOf('\n', opener - 1) + 1, opener);
  const width = before.replace(/[-*+]|\d{1,9}[.)]/g, (marker) => ' '.repeat(marker.length)).length;
  // The new text's own lines around it, in a quote its blank quote lines (`>`) as well.
  const leadNow = /^(?:[ \t>]*\r?\n)*/.exec(now)![0].length;
  const trailNow = /(?:\r?\n[ \t>]*)*$/.exec(now)![0].length;
  const first = now.slice(leadNow, Math.max(leadNow, now.length - trailNow));
  const prefix = Math.min(/^[ \t>]*/.exec(first)![0].length, width);
  let from = at + lead(written);
  let to = Math.max(from, at + written.length - trail(written));
  let insert = first.slice(prefix);
  // Only what differs: the old text's own line prefix (a quote's markers) is not written again,
  // which would make the write a replacement of the line where it is spaces typed (#2323).
  while (from < to && insert !== '' && dropped[from] === insert[0]) {
    from++;
    insert = insert.slice(1);
  }
  while (to > from && insert !== '' && dropped[to - 1] === insert.at(-1)) {
    to--;
    insert = insert.slice(0, -1);
  }
  return { from, to, insert };
}

/** The one change from the view `before` to `target`, at the source of `before`. */
function viewChange(before: ReturnType<typeof newestView>, target: string): TextChange {
  let head = 0;
  while (head < before.text.length && before.text[head] === target[head]) head++;
  let tail = 0;
  while (
    tail < before.text.length - head &&
    tail < target.length - head &&
    before.text[before.text.length - 1 - tail] === target[target.length - 1 - tail]
  ) {
    tail++;
  }
  const from = before.map.toSource(head, 1);
  return {
    from,
    to: Math.max(from, before.map.toSource(before.text.length - tail, -1)),
    insert: target.slice(head, target.length - tail),
  };
}

/** `ctx` drawing the bytes of `drawn` first, each for a draw of its length, then its own. */
function replaying(ctx: EditContext, drawn: readonly Uint8Array[]): EditContext {
  const original = ctx.random;
  if (!original) return ctx;
  const queue = [...drawn];
  return {
    ...ctx,
    random: (n) => {
      const next = queue[0];
      if (next && next.length === n) {
        queue.shift();
        return Uint8Array.from(next);
      }
      queue.length = 0;
      return original(n);
    },
  };
}

/**
 * Whether the writers put a letter typed in front of a `>` after it: one edit that types text
 * other than white space, whose newest view, written, has a `>` where the edit typed the text.
 */
function putPastQuote(
  text: string,
  edits: readonly TextChange[],
  written: readonly TextChange[],
): boolean {
  const [edit] = edits;
  if (edits.length !== 1 || !edit || !/\S/.test(edit.insert)) return false;
  const got = newestView(applyChanges(text, written)).text;
  const meant = newestView(applyChanges(text, edits)).text;
  if (sameText(got, meant)) return false;
  let at = 0;
  while (at < got.length && got[at] === meant[at]) at++;
  const typed = got.indexOf(edit.insert, at);
  return typed > at && got.slice(at, typed).includes('>');
}

/**
 * Whether two views are one text: alike, or alike up to runs of blank lines and the line breaks at
 * the end, and read alike. A replacement's new text keeps the line break its closer's line needs
 * after a block, which its view shows as one more blank line, or one at the end: a reader reads
 * none.
 */
function sameText(a: string, b: string): boolean {
  if (a === b) return true;
  const end = (s: string) => oneBlankLine(s).replace(/(?:\r?\n)+$/, '');
  return end(a) === end(b) && readHtmlExactly(a) === readHtmlExactly(b);
}

/** `text` with each run of blank lines one blank line. */
function oneBlankLine(text: string): string {
  return text.replace(/(\r?\n)[ \t]*(\r?\n)(?:[ \t]*\r?\n)+/g, '$1$2');
}

/** The author's pending substitution of one segment whose new text holds `from`–`to`. */
function ownSubHolding(
  marks: readonly MarkRange[],
  author: string,
  from: number,
  to: number,
): MarkRange | undefined {
  return marks.find(
    (mark) =>
      mark.kind === 'sub' &&
      mark.entry.by === author &&
      mark.segments.length === 1 &&
      mark.segments[0]!.close !== undefined &&
      mark.segments[0]!.content.from <= from &&
      to <= mark.segments[0]!.content.to,
  );
}

/** Whether a substitution of the author's stands inside the new text of `id` in `text`. */
function nestsOwn(text: string, id: string, author: string): boolean {
  const marks = parse(text).marks;
  const outer = marks.find((mark) => mark.id === id);
  const segment = outer?.segments[0];
  if (!segment) return true;
  return marks.some(
    (mark) =>
      mark.id !== id &&
      mark.kind === 'sub' &&
      mark.entry.by === author &&
      mark.segments.some(
        (g) =>
          g.open.from >= segment.content.from && (g.close?.to ?? g.open.to) <= segment.content.to,
      ),
  );
}
