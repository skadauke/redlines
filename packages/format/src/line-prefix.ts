// The substitution of a line's prefix alone (format §3.3, "A line's prefix"): where a block change
// writes something new at the start of a block's first line (the `> ` of a quote put on, a
// heading's `#`s) and another person's mark stands later on that line, the start of the line up to
// their mark is the substitution, its opener alone on a line of its own, and their mark stays where
// it is, live, after the closer:
//
//   <!--sub k3x9 1. beta -->⏎⏎> 1. beta <!--/k3x9--><!--hl qnxz-->café…
//
// In a container the opener's line and the blank line carry the container's own marks
// (`> <!--sub k3x9 [!note]-->⏎>⏎> > [!note]<!--/k3x9-->`). One form in one place: a quote level
// (#2289) and the block commands write it through this.

import { applyChanges } from './changes.ts';
import { addPerson, commitEdit, eolOf, workingLedger } from './edit-support.ts';
import { EditError } from './errors.ts';
import { idsIn, newId } from './ids.ts';
import { readHtml } from './micromark-read.ts';
import { parse } from './parse.ts';
import { encodePayload } from './payload.ts';
import type { EditContext, MarkEntry, Parsed, TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';

/** What a prefix substitution wrote: the changes, and the id of its mark. */
export interface PrefixWrite {
  changes: TextChange[];
  id: string;
}

/**
 * Whether the block's later lines, which the prefix form leaves as they are, are lazy lines of the
 * block the change makes: the file after the write, newest, reads (micromark) as the same file with
 * `insert` written at the start of every later line too, after the same container prefix `lead`.
 * The block's later lines run to the first blank line (or the ledger); one that doesn't start with
 * `lead`, or starts inside a marker, can't be read so, and isn't lazy. A block of one line has none.
 */
function laterLinesLazy(
  text: string,
  parsed: Parsed,
  from: number,
  insert: string,
  lead: string,
  written: string,
): boolean {
  const end = parsed.ledgerRange?.from ?? text.length;
  const markers = parsed.marks.flatMap((mark) =>
    mark.segments.flatMap((segment) => [segment.open, ...(segment.close ? [segment.close] : [])]),
  );
  const plain: TextChange[] = [{ from, to: from, insert }];
  let at = text.indexOf('\n', from);
  while (at >= 0 && at + 1 < end) {
    const start = at + 1;
    const next = text.indexOf('\n', start);
    const line = text.slice(start, next < 0 || next > end ? end : next).replace(/\r$/, '');
    if (line.slice(lead.length).trim() === '' && line.startsWith(lead.trimEnd())) break;
    if (!line.startsWith(lead)) return false;
    const after = start + lead.length;
    if (markers.some((marker) => marker.from < after && after < marker.to)) return false;
    plain.push({ from: after, to: after, insert });
    at = next;
  }
  if (plain.length === 1) return true;
  return (
    readHtml(newestView(written).text) === readHtml(newestView(applyChanges(text, plain)).text)
  );
}

/** Whether the write `after` reads (micromark) as the plain write `plain` of `text` in its newest
 * view, and as `text` in its oldest. A plain write that can't be applied reads as nothing. */
function readsAsPlain(text: string, after: string, plain: readonly TextChange[]): boolean {
  let plainly: string;
  try {
    plainly = newestView(applyChanges(text, plain)).text;
  } catch {
    return false;
  }
  return (
    readHtml(newestView(after).text) === readHtml(plainly) &&
    readHtml(originalView(after).text) === readHtml(originalView(text).text)
  );
}

/**
 * The substitution of `text.slice(from, to)` by `insert` at the start of a line, written in the
 * prefix's form: the opener alone on the line, after the container's marks the line begins with
 * (`text` from the line's start to `from`, which must be only `>`, spaces and tabs), a blank line
 * of the container, then the line again with the new text in front of the old. `from` to `to`
 * holds no marker and stays on the line. Null where the line's start isn't a container's marks
 * alone, where the old text is empty or runs past the line, or where the write can't be placed.
 *
 * The write stands for a plain one, and reads (micromark, newest) as it does: by default `insert`
 * at the start of the line and of every later line of its block, which must be lazy (above). A
 * caller that writes for fewer lines, such as a quote put on one item of a list with items after
 * it, names its plain write, `plain`, in the offsets of `text`: then the write's newest view reads
 * as the plain write's, and its oldest view as `text`'s, or it is not written.
 */
export function linePrefixWrite(
  text: string,
  parsed: Parsed,
  from: number,
  to: number,
  insert: string,
  ctx: EditContext,
  plain?: readonly TextChange[],
): PrefixWrite | null {
  const start = text.lastIndexOf('\n', from - 1) + 1;
  const lead = text.slice(start, from);
  if (!/^[> \t]*$/.test(lead)) return null;
  const old = text.slice(from, to);
  if (old === '' || /[\r\n]/.test(old) || old.includes('<!--')) return null;
  const eol = eolOf(text, parsed.ledgerRange);
  const id = newId(idsIn(text), ctx.random);
  const written =
    `<!--sub ${id} ${encodePayload(old, eol)}-->${eol}${lead.trimEnd()}${eol}` +
    `${lead}${insert}${old}<!--/${id}-->`;
  const ledger = workingLedger(parsed.ledger);
  addPerson(ledger, ctx.author);
  const entry: MarkEntry = { by: ctx.author.handle, at: ctx.time };
  if (ctx.group !== undefined) entry.group = ctx.group;
  if (ctx.note !== undefined) entry.note = ctx.note;
  ledger.marks[id] = entry;
  try {
    const changes = commitEdit(text, [{ from, to, insert: written }], ledger, {
      parsed,
      created: [id],
    });
    // The mark is read as written: one segment, its opener where it was put.
    const read = parse(applyChanges(text, changes));
    const mark = read.marks.find((one) => one.id === id);
    if (!mark || mark.segments.length !== 1 || read.warnings.length > 0) return null;
    const after = applyChanges(text, changes);
    // Named, the plain write is read in both views: newest, as the plain write; oldest, as before.
    const reads = plain
      ? readsAsPlain(text, after, plain)
      : laterLinesLazy(text, parsed, from, insert, lead, after);
    if (!reads) return null;
    return { changes, id };
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}
