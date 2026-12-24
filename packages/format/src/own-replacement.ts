// A replacement of the author's, written as it is given: its opener at `from`, the old text from
// `from` to `to` in its payload, the new text, and its closer right after it. For a form that the
// tracked writer doesn't take, where it keeps every other person's mark out of the change: a
// picture's size in an item in a quote or a quote in an item, written apart from the caption under
// it (#2476). Kept only where it holds no mark in its old text, reads as its newest view, and every
// order of deciding the marks near it reads alike and gives one text.
import { blankAfter, blankBefore } from './blank-lines.ts';
import { applyChanges, eolOf } from './changes.ts';
import { addPerson, changesBetween, workingLedger } from './edit-support.ts';
import { EditError } from './errors.ts';
import { idsIn, newId } from './ids.ts';
import { normalizeLedger } from './ledger-order.ts';
import { setLedger } from './ledger-write.ts';
import { parse } from './parse.ts';
import { encodePayload } from './payload.ts';
import { payloadMarksOf } from './payload-marks.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, MarkEntry } from './types.ts';
import { ordersDifferNear, ordersReadNear, readsOtherMicromark } from './widen.ts';

/** The replacement of `from`–`to` by `now`, written as given, or undefined where it isn't sound. */
export function ownReplacement(
  text: string,
  from: number,
  to: number,
  now: string,
  ctx: EditContext,
  taken?: ReadonlySet<string>,
): TrackedEdits | undefined {
  const parsed = parse(text);
  const body = parsed.ledgerRange?.from ?? text.length;
  if (to > body || from > to) return undefined;
  const across = (start: number, end: number) =>
    parsed.marks.some((mark) =>
      mark.segments.some(
        (segment) => segment.open.from < end && (segment.close?.to ?? segment.open.to) > start,
      ),
    );
  // (no mark of anyone in the old text, so that rejecting gives the bytes back)
  if (across(from, to)) return undefined;
  // Written and checked in its blocks and the ledger alone, and put back in the file, so that
  // the size costs as much in a long file as in a short one.
  if (taken === undefined) {
    const near = ownBlocks(text.slice(0, body), from, to);
    if (near && !across(near.from, near.from) && !across(near.to, near.to)) {
      // (the window's trailing breaks give way to those the file has before its ledger, and come
      // back after)
      const window = text.slice(near.from, near.to);
      const trail = /(?:\r?\n)*$/.exec(window)?.[0] ?? '';
      const tail = /(?:\r?\n)*$/.exec(text.slice(0, body))?.[0] ?? '';
      const local = window.slice(0, window.length - trail.length) + tail + text.slice(body);
      const written = ownReplacement(
        local,
        from - near.from,
        to - near.from,
        now,
        ctx,
        idsIn(text),
      );
      if (!written) return undefined;
      const done = applyChanges(local, written.changes);
      const ledgerAt = parse(done).ledgerRange?.from ?? done.length;
      const whole =
        text.slice(0, near.from) +
        done.slice(0, ledgerAt).replace(/(?:\r?\n)*$/, '') +
        trail +
        text.slice(near.to, body) +
        done.slice(ledgerAt);
      return { ...written, changes: changesBetween(text, whole) };
    }
  }
  const eol = eolOf(text, parsed.ledgerRange);
  const id = newId(taken ?? idsIn(text), ctx.random);
  const ledger = workingLedger(parsed.ledger);
  addPerson(ledger, ctx.author);
  const entry: MarkEntry = { by: ctx.author.handle, at: ctx.time };
  if (ctx.group !== undefined) entry.group = ctx.group;
  if (ctx.note !== undefined) entry.note = ctx.note;
  ledger.marks[id] = entry;
  const written = `<!--sub ${id} ${encodePayload(text.slice(from, to), eol)}-->${now}<!--/${id}-->`;
  const before = applyChanges(text, [{ from, to, insert: written }]);
  let done: string;
  try {
    done = applyChanges(before, setLedger(before, normalizeLedger(before, ledger)));
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  const changes = changesBetween(text, done);
  if (payloadMarksOf(parse(done)).length > 0 || readsOtherMicromark(text, changes, true)) {
    return undefined;
  }
  // (from the blank line before the replacement to the one after it: every order of deciding the
  // marks there reads as its newest view, and gives one text)
  const near = blankBefore(done, Math.max(0, from - 1))?.from ?? 0;
  const far = blankAfter(done, from + written.length)?.to ?? done.length;
  if (ordersReadNear(done, near, far) !== 'alike' || ordersDifferNear(done, near, far)) {
    return undefined;
  }
  return { changes, markIds: [id], extendedIds: [] };
}

/**
 * The top-level blocks from the one holding `from` to the one holding `to`, with the blank lines
 * after them: from a blank line (or the file's start) to the next blank line followed by a line
 * at the left edge. Undefined where a neighbour could join them (a list, a quote or indented text
 * on either side) and so be read otherwise apart, or where they are the whole body.
 */
function ownBlocks(
  body: string,
  from: number,
  to: number,
): { from: number; to: number } | undefined {
  const edge = /^[^\s>*+\-\d]/;
  const blank = /\n[ \t]*\r?\n/g;
  let start = 0;
  let before = '';
  for (let m = blank.exec(body); m && m.index + m[0].length <= from; m = blank.exec(body)) {
    before = body.slice(start, m.index);
    start = m.index + m[0].length;
  }
  while (/^[ \t]*\r?\n/.test(body.slice(start))) start = body.indexOf('\n', start) + 1;
  if (start > 0) {
    const last =
      before
        .split(/\r?\n/)
        .filter((line) => /\S/.test(line))
        .at(-1) ?? '';
    if (!edge.test(last)) return undefined;
  }
  blank.lastIndex = to;
  let end = body.length;
  for (let m = blank.exec(body); m; m = blank.exec(body)) {
    let next = m.index + m[0].length;
    while (/^[ \t]*\r?\n/.test(body.slice(next, next + 200))) next = body.indexOf('\n', next) + 1;
    if (next >= body.length) break;
    if (/^\S/.test(body.slice(next))) {
      if (!edge.test(body.slice(next))) return undefined;
      end = next;
      break;
    }
  }
  if (start === 0 && end === body.length) return undefined;
  return { from: start, to: end };
}
