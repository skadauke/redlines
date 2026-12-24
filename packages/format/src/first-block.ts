// The deletion of the body's first block where another person's pending text is in it (#2487).
// With no block in front of it there is no break for the markers to go behind (`frontCover`, #2401),
// and the deletion was widened to a replacement that held the other person's change in its old
// text (§3.12). It is written in pieces on the block's own line instead, the other person's markers
// where they stand, the line break after the block in the last piece, so that their mark stays live.

import { bodyStart } from './blocks.ts';
import { applyChanges } from './changes.ts';
import { paragraphBreaks } from './edit-support.ts';
import { parse } from './parse.ts';
import { encodePayload } from './payload.ts';
import type { TrackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';
import { ordersReadNear, readsOtherMicromark } from './widen.ts';

/**
 * `written`, a deletion of all of the body's first block that was widened to hold another person's
 * mark, written instead as deletions on the block's line around that person's markers, where that
 * reads right: undefined elsewhere.
 */
export function firstBlockKept(
  text: string,
  edits: readonly TextChange[],
  written: TrackedEdits,
  author: string,
): TrackedEdits | undefined {
  const [edit] = edits;
  if (edits.length !== 1 || !edit || edit.insert !== '' || written.markIds.length !== 1) return;
  const id = written.markIds[0]!;
  // Only in place of a replacement that took another person's marker into its old text (§3.12).
  const after = applyChanges(text, written.changes);
  const readAfter = parse(after);
  const was = readAfter.marks.find((mark) => mark.id === id);
  if (was?.kind !== 'sub' || !(was.payload ?? '').includes('<!-')) return;
  const ledger = readAfter.ledgerRange?.from ?? after.length;
  const parsed = parse(text);
  const { from, to } = edit;
  const cut = to;
  // A setext heading's underline stays, a paragraph of its own once its text is deleted.
  const underline = /^\r?\n {0,3}(?:=+|-+)[ \t]*\r?\n/.test(text.slice(to));
  // At the body's start, or a line of its own under a blank line.
  if (
    from !== bodyStart(text) &&
    !/\r?\n[ \t]*\r?\n$/.test(text.slice(Math.max(0, from - 8), from))
  )
    return;
  const end = parsed.ledgerRange?.from ?? text.length;
  // All of a paragraph's one line, the start of the body, with a blank line and text after it.
  const eol = /^\r?\n/.exec(text.slice(cut))?.[0];
  if (!eol) return;
  if (!underline && !/^\r?\n(?:[ \t]*\r?\n)*[ \t]*\S/.test(text.slice(cut + eol.length, end)))
    return;
  const range = text.slice(from, to);
  if (/[\r\n*_~`\\]/.test(range) || !/^[\p{L}\p{N}]/u.test(range)) return;
  // The markers in it: whole marks of other people, an insertion or a replacement each, the
  // replacement's old text no marker.
  const inside = parsed.marks.filter((mark) =>
    mark.segments.some((s) => s.open.from < to && (s.close ?? s.open).to > from),
  );
  if (inside.length === 0) return;
  const runs: { at: number; to: number }[] = [];
  for (const mark of inside) {
    if (mark.entry.by === author || (mark.kind !== 'ins' && mark.kind !== 'sub')) return;
    if (mark.kind === 'sub' && (mark.payload ?? '').includes('<!-')) return;
    for (const s of mark.segments) {
      if (!s.close || s.open.from < from || s.close.to > to || s.carrier) return;
      runs.push({ at: s.open.from, to: s.open.to }, { at: s.close.from, to: s.close.to });
    }
  }
  runs.sort((a, b) => a.at - b.at);
  // Every stretch of text between the markers is deleted, the last with the line break after it.
  const crlf = text.includes('\r\n') ? '\r\n' : '\n';
  let body = '';
  let at = from;
  const piece = (stretch: string) =>
    stretch ? `<!--del ${id} ${encodePayload(stretch, crlf)}-->` : '';
  for (const run of runs) {
    body += piece(text.slice(at, run.at)) + text.slice(run.at, run.to);
    at = run.to;
  }
  body += piece(text.slice(at, cut) + (underline ? eol : eol + eol));
  const file = text.slice(0, from) + body + text.slice(cut, end) + after.slice(ledger);
  const changes = [
    { from, to: cut, insert: body },
    { from: end, to: text.length, insert: after.slice(ledger) },
  ];
  if (applyChanges(text, changes) !== file) return;
  // Every mark stands, and the other people's as the same kind.
  const read = parse(file);
  if (read.warnings.length > 0) return;
  for (const mark of parsed.marks) {
    const now = read.marks.find((m) => m.id === mark.id);
    if (!now || now.kind !== mark.kind) return;
  }
  if (read.marks.find((m) => m.id === id)?.kind !== 'del') return;
  // Read on the block in front, the paragraph and the block after it, with the ledger.
  const lf = text.lastIndexOf('\n\n', Math.max(0, from - 3));
  const crlfAt = text.lastIndexOf('\n\r\n', Math.max(0, from - 4));
  const a = Math.max(lf === -1 ? 0 : lf + 2, crlfAt === -1 ? 0 : crlfAt + 3, 0);
  const blank = /\r?\n[ \t]*\r?\n/g;
  blank.lastIndex = cut;
  let b = end;
  for (let n = 0; n < 2; n++) {
    const found = blank.exec(text);
    if (!found || found.index >= end) break;
    b = found.index;
    blank.lastIndex = found.index + found[0].length;
  }
  if (from < a || cut > b) return;
  const small = text.slice(a, b) + text.slice(end);
  const smallChanges = [
    { from: from - a, to: cut - a, insert: body },
    { from: b - a, to: small.length, insert: after.slice(ledger) },
  ];
  const smallFile = applyChanges(small, smallChanges);
  // The newest view is the newest view before, without the paragraph's text.
  const smallAfter = applyChanges(small, [{ from: from - a, to: cut - a, insert: '' }]);
  const same = (one: string, two: string) => paragraphBreaks(one) === paragraphBreaks(two);
  if (!same(originalView(smallFile).text, originalView(small).text)) return;
  if (!same(newestView(smallFile).text, newestView(smallAfter).text)) return;
  if (readsOtherMicromark(small, smallChanges, true)) return;
  if (ordersReadNear(smallFile, 0, b - a + body.length - (cut - from)) !== 'alike') return;
  return { changes, markIds: [id], extendedIds: [] };
}
