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
import { parse } from './parse.ts';
import { encodePayload } from './payload.ts';
import type { EditContext, MarkEntry, Parsed, TextChange } from './types.ts';

/** What a prefix substitution wrote: the changes, and the id of its mark. */
export interface PrefixWrite {
  changes: TextChange[];
  id: string;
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
    return { changes, id };
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}
