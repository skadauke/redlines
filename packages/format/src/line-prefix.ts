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
import { newestView } from './views.ts';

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

/**
 * The substitution of `text.slice(from, to)` by `insert` at the start of a line, written in the
 * prefix's form: the opener alone on the line, after the container's marks the line begins with
 * (`text` from the line's start to `from`, which must be only `>`, spaces and tabs), a blank line
 * of the container, then the line again with the new text in front of the old. `from` to `to`
 * holds no marker and stays on the line. Null where the line's start isn't a container's marks
 * alone, where the old text is empty or runs past the line, or where the write can't be placed.
 */
export function linePrefixWrite(
  text: string,
  parsed: Parsed,
  from: number,
  to: number,
  insert: string,
  ctx: EditContext,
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
    if (!laterLinesLazy(text, parsed, from, insert, lead, applyChanges(text, changes))) return null;
    return { changes, id };
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}
