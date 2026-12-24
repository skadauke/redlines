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
): TrackedEdits | undefined {
  const parsed = parse(text);
  const body = parsed.ledgerRange?.from ?? text.length;
  if (to > body || from > to) return undefined;
  // (no mark of anyone in the old text, so that rejecting gives the bytes back)
  const crossed = parsed.marks.some((mark) =>
    mark.segments.some(
      (segment) => segment.open.from < to && (segment.close?.to ?? segment.open.to) > from,
    ),
  );
  if (crossed) return undefined;
  const eol = eolOf(text, parsed.ledgerRange);
  const id = newId(idsIn(text), ctx.random);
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
