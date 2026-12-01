// The decisions of a move of blocks whose new place holds other marks (format §3.14, #1463): the
// copy at the new place is the insertion of a move, and other people's changes, comments and
// highlights stand in it live, as they do in a moved row (§3.7). Rejecting the move takes the copy
// itself back to the old place, with the marks in it, and accepting a change in it writes the kept
// copy, the deletion's old text, again, so that the original view and what rejecting the move
// gives hold the decision. The marks in the copy stay theirs, and are never decided by the move.

import { CONTAINER_PREFIX, closerRange, openerRange } from './blocks.ts';
import { eolOf } from './edit-support.ts';
import { encodePayload } from './payload.ts';
import { ledgerFor, originalOfPayload, prefixBefore } from './payload-marks.ts';
import type { MarkRange, Parsed, Range, Segment, TextChange } from './types.ts';

/** A deletion whose payload starts with `row=` or `col=` belongs to a table (format §3.7). */
const TABLE_DELETION = /^(?:row|col)=/;

/** A move of blocks whose copy holds other marks: its marks, and what the copy holds. */
export interface CarriedMove {
  group: string;
  insertion: MarkRange;
  deletion: MarkRange;
  /** Every mark of the move's group: the insertion, the deletion and the splits. */
  members: MarkRange[];
  /** The insertion in the file: from its first opener to the end of its last closer. */
  span: Range;
  /** The text of the copy: from the end of the first opener's carrier to the last closer. */
  content: Range;
  /** The marks that stand in the copy, which are not the move's own. */
  inner: MarkRange[];
  /** The insertions that stand right against the copy's first opener or its last closer, on its
   * lines, which are the copy's too (#1517): text typed at the copy's very start or end. */
  edges: MarkRange[];
  /** The copy as it is written, without the move's own markers: what goes back at the old place. */
  live: string;
  /** What the deletion's old text holds before and after the copy as the original view reads it:
   * the break that set the blocks apart (before it for the last of the siblings), and the prefix of
   * the next line (a list item's bullet). */
  head: string;
  tail: string;
}

/** A comment or a highlight: an annotation, which no decision of the text under it decides. */
const isNote = (mark: MarkRange) => mark.kind === 'cmt' || mark.kind === 'hl';

/** Where a mark is: from its first marker to the end of its last. */
function extent(text: string, mark: MarkRange): Range {
  const segments = mark.segments;
  const first = segments[0]!;
  const last = segments.at(-1)!;
  return {
    from: first.open.from,
    to: last.close ? closerRange(text, last.close).to : openerRange(last).to,
  };
}

/**
 * The insertions of no group whose pieces stand right against a move's insertion, on the copy's
 * lines: the pieces that close where its first opener starts, one after another back, and those that
 * open where its last closer ends, one after another on; an insertion is one of them when every piece
 * of it is there or between the pieces of the move's insertion. Typing at the very start or end of a
 * block's text is written beside an insertion that starts or ends there, not in it (format §3.6), and
 * in a move's copy that text is the copy's own (#1517). Read piece by piece, the copy is the same
 * whichever of them is decided first: one split around another, or the other alone.
 */
function edgeInsertions(text: string, parsed: Parsed, insertion: MarkRange): MarkRange[] {
  const first = insertion.segments[0];
  const last = insertion.segments.at(-1);
  if (!first || !last?.close) return [];
  const candidates = parsed.marks.filter(
    (mark) =>
      mark.kind === 'ins' &&
      mark.payload === undefined &&
      mark.id !== insertion.id &&
      mark.entry.group === undefined &&
      mark.entry.move === undefined &&
      mark.segments.every((segment) => segment.close),
  );
  const pieces = candidates.flatMap((mark) => mark.segments);
  /** A piece's text holds no line break but its opener's carrier. */
  const oneLine = (segment: Segment) =>
    !/[\r\n]/.test(text.slice(segment.carrier?.to ?? segment.open.to, segment.close!.from));
  const end = (segment: Segment) => closerRange(text, segment.close!).to;
  const region: Range[] = [];
  // Back from the first opener, where it has no carrier of its own: an insertion's opener took it.
  // Only typing at the start of the copy's block is its start: the piece's opener has a carrier, or
  // nothing but a container's prefix and markers stands before it on its line. In a list the first
  // opener stands at the end of the item above, and what was typed there is that item's, whatever
  // is decided first (the review of #1647).
  const startsBlock = (segment: Segment) => {
    if (segment.carrier) return true;
    const line = text.lastIndexOf('\n', segment.open.from - 1) + 1;
    return /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?$/.test(
      text.slice(line, segment.open.from).replace(/<!--[\s\S]*?-->/g, ''),
    );
  };
  for (let at = first.carrier ? -1 : first.open.from; at !== -1;) {
    const piece = pieces.find((segment) => end(segment) === at);
    if (!piece || !oneLine(piece)) break;
    region.push({ from: piece.open.from, to: at });
    at = piece.carrier ? -1 : piece.open.from;
  }
  // The run back from the first opener is the copy's only where it starts the block.
  const back = region.at(-1);
  if (back) {
    const head = pieces.find((segment) => segment.open.from === back.from);
    if (!head || !startsBlock(head)) region.length = 0;
  }
  // On from the last closer, where the run ends the copy's block: nothing but markers after it on its
  // line. Text typed at the start of the block after the copy, joined to it by a decision of the
  // move's split, is that block's (the review of #1647, a CRLF file).
  const forward = region.length;
  for (let at = end(last); ;) {
    const piece = pieces.find((segment) => segment.open.from === at && !segment.carrier);
    if (!piece || !oneLine(piece)) break;
    region.push({ from: at, to: end(piece) });
    at = end(piece);
  }
  const tail = region.at(-1);
  if (region.length > forward && tail) {
    const eol = text.indexOf('\n', tail.to);
    const rest = text
      .slice(tail.to, eol === -1 ? text.length : eol)
      .replace(/<!--[\s\S]*?-->/g, '');
    if (rest.trim() !== '') region.length = forward;
  }
  if (region.length === 0) return [];
  const own = { from: first.open.from, to: end(last) };
  const within = (segment: Segment) => {
    const where = { from: segment.open.from, to: end(segment) };
    return (
      (where.from >= own.from && where.to <= own.to) ||
      region.some((range) => range.from <= where.from && where.to <= range.to)
    );
  };
  const edges = candidates.filter(
    (mark) =>
      mark.segments.every(within) &&
      mark.segments.some((segment) => region.some((range) => range.from === segment.open.from)),
  );
  return edges;
}

/** The copy of a move: its insertion with the insertions at its edges, from the first marker to the
 * end of the last (`span`), and its text, from the end of the first opener's carrier, or from the
 * opener of an insertion at its start, to the last closer, or to the end of an insertion at its end
 * (`content`). */
function copyBounds(
  text: string,
  insertion: MarkRange,
  edges: readonly MarkRange[],
): { span: Range; content: Range } {
  const first = insertion.segments[0]!;
  const last = insertion.segments.at(-1)!;
  const span = extent(text, insertion);
  const content = { from: openerRange(first).to, to: last.close!.from };
  for (const edge of edges) {
    const where = extent(text, edge);
    if (where.from < span.from) {
      span.from = where.from;
      content.from = where.from;
    }
    if (where.to > span.to) {
      span.to = where.to;
      content.to = where.to;
    }
  }
  return { span, content };
}

/** The copy's text with the markers of the move's own marks taken out of it (the insertion's inner
 * closers and openers, the splits' markers), and other marks left as they are. */
function liveText(text: string, content: Range, members: readonly MarkRange[]): string {
  const cuts: Range[] = [];
  for (const mark of members) {
    for (const segment of mark.segments) {
      const open = openerRange(segment);
      if (open.from >= content.from && open.to <= content.to) cuts.push(open);
      if (segment.close && segment.close.from >= content.from && segment.close.to <= content.to) {
        cuts.push(segment.close);
      }
    }
  }
  cuts.sort((a, b) => a.from - b.from);
  let out = '';
  let at = content.from;
  for (const cut of cuts) {
    if (cut.from < at) continue;
    out += text.slice(at, cut.from);
    at = cut.to;
  }
  return out + text.slice(at, content.to);
}

/**
 * The copy as it goes back: its text without the move's markers, and the container prefix its first
 * line has. Where the insertion's opener stands at the end of the block above it, the break that
 * follows (the move's split) is no part of the copy, and is left out, with the prefix of the copy's
 * first line: quote markers, and the marker of a list item, which the kept copy leaves at the old
 * place.
 */
function copyOf(
  text: string,
  content: Range,
  members: readonly MarkRange[],
): { live: string; prefix: string } {
  const raw = liveText(text, content, members);
  const lead = /^(?:[ \t>]*\r?\n)+((?:[ \t>]|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t]))*)/.exec(raw);
  if (!lead) return { live: raw, prefix: prefixBefore(text, content.from) };
  const prefix = lead[1] ?? '';
  return { live: raw.slice(lead[0].length), prefix: CONTAINER_PREFIX.test(prefix) ? prefix : '' };
}

/** The copy as the original view reads it: the marks in it rejected. Undefined where that can't be
 * read on its own. */
function originalOfCopy(
  parsed: Parsed,
  live: string,
  prefix: string,
  inner: readonly MarkRange[],
): string | undefined {
  const ledger = ledgerFor(parsed, new Set(inner.map((mark) => mark.id)));
  const read = originalOfPayload(live, ledger, prefix);
  return read === live && inner.some((mark) => mark.kind !== 'cmt' && mark.kind !== 'hl')
    ? undefined
    : read.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
}

/** What may stand in the kept copy around the copy: line breaks, white space and the prefixes of
 * containers, a quote's `>` and a list item's marker. */
const AROUND = /^(?:[\s>]|[-*+](?=[ \t\n]|$)|\d{1,9}[.)](?=[ \t\n]|$))*$/;

/** The kept copy as what stands before the copy, the copy as the original view reads it, and what
 * stands after it; undefined where it isn't that. */
function aroundCopy(old: string, read: string): { head: string; tail: string } | undefined {
  if (read === '') return undefined;
  for (let at = old.indexOf(read); at !== -1; at = old.indexOf(read, at + 1)) {
    const head = old.slice(0, at);
    const tail = old.slice(at + read.length);
    if (AROUND.test(head) && AROUND.test(tail)) return { head, tail };
  }
  return undefined;
}

/**
 * The moves of blocks in a file whose copy holds other marks, and whose kept copy is the copy as
 * the original view reads it (the move as it was written, with what was decided in the copy since
 * written into the kept copy, #475). A move whose kept copy says otherwise (text typed into the
 * copy as the mover's own insertion, by an older build) is decided as an insertion and a deletion,
 * as any move with no marks in its copy is. One insertion and one deletion, linked, in a group with
 * nothing but splits besides.
 */
export function carriedMoves(
  text: string,
  parsed: Parsed,
  /** Moves with a mark that reaches out of the copy too, which can't go back with it but whose kept
   * copy is still written again when a change in the copy is accepted. */
  reaching = false,
): CarriedMove[] {
  const groups = new Map<string, MarkRange[]>();
  for (const mark of parsed.marks) {
    const group = mark.entry.group;
    if (group === undefined) continue;
    groups.set(group, [...(groups.get(group) ?? []), mark]);
  }
  const found: CarriedMove[] = [];
  const eol = eolOf(text, parsed.ledgerRange);
  for (const [group, members] of groups) {
    const insertions = members.filter((mark) => mark.kind === 'ins');
    const deletions = members.filter((mark) => mark.kind === 'del');
    const insertion = insertions[0];
    const deletion = deletions[0];
    if (insertions.length !== 1 || deletions.length !== 1 || !insertion || !deletion) continue;
    if (members.some((mark) => mark.kind !== 'ins' && mark.kind !== 'del' && mark.kind !== 'split'))
      continue;
    if (insertion.entry.move !== deletion.id || deletion.entry.move !== insertion.id) continue;
    if (insertion.payload !== undefined || TABLE_DELETION.test(deletion.payload ?? '')) continue;
    if (deletion.segments.length !== 1 || insertion.segments.some((segment) => !segment.close))
      continue;
    const edges = edgeInsertions(text, parsed, insertion);
    const { span, content } = copyBounds(text, insertion, edges);
    if (content.from > content.to) continue;
    const inside = (range: Range) => range.from >= content.from && range.to <= content.to;
    const others = parsed.marks.filter((mark) => mark.entry.group !== group);
    const touching = others.filter((mark) => {
      const where = extent(text, mark);
      return where.from < span.to && where.to > span.from;
    });
    // A comment or a highlight that reaches out of the copy stays where it is, and keeps the end
    // outside it (#1517): the copy goes back without its marker, as text that a decision takes away
    // leaves an annotation's marker.
    const notes = touching.filter((mark) => isNote(mark) && !inside(extent(text, mark)));
    const inner = touching.filter((mark) => !notes.includes(mark));
    // A change that reaches out of the copy can't go back with it.
    if (!reaching && inner.some((mark) => !inside(extent(text, mark)))) continue;
    const { live, prefix } = copyOf(text, content, [...members, ...notes]);
    // A copy with no marks in it is rejected as an insertion and a deletion are, which reads the same.
    // What the mover writes in it is a mark of its own too (`track.ts`), and goes back with it. But
    // where a comment or a highlight reaches out of it, the move's halves are still decided together
    // (`reaching`), as they were while the note counted as the copy's: decided apart, a note that
    // ends at a moved table's last cell would wrap the move's split with nothing between, and no
    // decision could take it (#1517).
    if (inner.length === 0 && !(reaching && notes.length > 0)) continue;
    const read = originalOfCopy(parsed, live, prefix, inner);
    const old = (deletion.payload ?? '').replace(/\r\n?/g, '\n');
    const around = read === undefined ? undefined : aroundCopy(old, read);
    if (!around) continue;
    found.push({
      group,
      insertion,
      deletion,
      members,
      span,
      content,
      inner,
      edges,
      live,
      head: around.head.replace(/\n/g, eol),
      tail: around.tail.replace(/\n/g, eol),
    });
  }
  return found;
}

/**
 * The changes that reject a carried move: the copy is taken out of the new place, with the move's
 * markers, and written at the old place in place of the deletion, with the marks in it as they are,
 * followed by the break that the deletion kept. The splits of the move are rejected as any split is,
 * by the caller.
 */
export function rejectCarried(text: string, move: CarriedMove): TextChange[] {
  const open = openerRange(move.deletion.segments[0]!);
  return [
    { from: open.from, to: open.to, insert: move.head + move.live + move.tail },
    { from: move.span.from, to: move.span.to, insert: '' },
  ];
}

/**
 * The kept copy written again after a decision in the copy (#475): the deletion's opener with the
 * copy as the original view now reads it, and the break after it. And where the decision accepted
 * an insertion in the copy, which stood between two pieces of the move's insertion, the pieces are
 * one again around its text, which is the copy's now: so that the views, and the move's decisions,
 * read it as the copy. No changes where all is as it was, or where the copy can't be read.
 */
export function resyncCarried(
  text: string,
  parsed: Parsed,
  insertionId: string,
  deletionId: string,
  head: string,
  tail: string,
): TextChange[] {
  const insertion = parsed.marks.find((mark) => mark.id === insertionId);
  const deletion = parsed.marks.find((mark) => mark.id === deletionId);
  const segment = deletion?.segments[0];
  if (!insertion || !deletion || !segment || deletion.segments.length !== 1) return [];
  if (insertion.segments.some((s) => !s.close)) return [];
  const group = insertion.entry.group;
  const members = parsed.marks.filter((mark) => group !== undefined && mark.entry.group === group);
  const { span, content } = copyBounds(text, insertion, edgeInsertions(text, parsed, insertion));
  const touching = parsed.marks.filter((mark) => {
    if (mark.entry.group === group && group !== undefined) return false;
    const where = extent(text, mark);
    return where.from < span.to && where.to > span.from;
  });
  // A comment or a highlight that reaches out of the copy is no part of it (`carriedMoves`).
  const notes = touching.filter((mark) => {
    const where = extent(text, mark);
    return isNote(mark) && (where.from < content.from || where.to > content.to);
  });
  const inner = touching.filter((mark) => !notes.includes(mark));
  const { live, prefix } = copyOf(text, content, [...members, ...notes]);
  const read = inner.length === 0 ? live : originalOfCopy(parsed, live, prefix, inner);
  if (read === undefined) return [];
  const changes: TextChange[] = [];
  const lf = (s: string) => s.replace(/\r\n?/g, '\n');
  const wanted = lf(head) + lf(read).replace(/\n+$/, '') + lf(tail);
  if (wanted !== (deletion.payload ?? '').replace(/\r\n?/g, '\n')) {
    changes.push({
      from: segment.open.from,
      to: segment.open.to,
      insert: `<!--del ${deletion.id} ${encodePayload(wanted)}-->`,
    });
  }
  // The pieces of the insertion are joined around what stands between them, comments, highlights
  // and deletions too, and split again around another insertion only, which no insertion holds
  // (format §3.6).
  const segments = insertion.segments;
  const id = insertion.id;
  for (let i = 0; i + 1 < segments.length; i++) {
    const close = segments[i]!.close!;
    const next = segments[i + 1]!;
    if (next.carrier) continue;
    const others = parsed.marks
      .filter((mark) => mark.kind === 'ins' && mark.id !== id)
      .flatMap((mark) => mark.segments)
      .filter((s) => s.close && s.open.from >= close.to && s.close.to <= next.open.from)
      .sort((a, b) => a.open.from - b.open.from);
    // The pieces' markers taken out, and written again around each other insertion: the move's
    // insertion is open, as it is after the first piece's text, until one comes.
    let joined = '';
    let at = close.to;
    let open = true;
    for (const other of others) {
      const gap = text.slice(at, other.open.from);
      if (gap !== '' && !open) {
        joined += `<!--ins ${id}-->`;
        open = true;
      }
      joined += gap;
      if (open) joined += `<!--/${id}-->`;
      open = false;
      joined += text.slice(other.open.from, other.close!.to);
      at = other.close!.to;
    }
    // The next piece goes on as the move's insertion.
    if (!open) joined += `<!--ins ${id}-->`;
    joined += text.slice(at, next.open.from);
    const from = close.from;
    const to = next.open.to;
    if (joined === text.slice(from, to)) continue;
    changes.push({ from, to, insert: joined });
  }
  return changes;
}

/**
 * The changes that accept an insertion at the edge of a carried move's copy (#1517): its text is the
 * copy's, and goes on as the move's insertion, so that rejecting the move takes it back with the copy
 * and the kept copy is written again with it. Its markers become the move's insertion's, and where
 * one of them meets a marker of that insertion (a closer and the opener after it), both go, so that
 * the pieces are one.
 */
export function acceptEdge(text: string, move: CarriedMove, edge: MarkRange): TextChange[] {
  const id = move.insertion.id;
  const changes: TextChange[] = [];
  const own = move.insertion.segments;
  const closes = new Map(own.map((s) => [closerRange(text, s.close!).to, s.close!]));
  const opens = new Map(own.filter((s) => !s.carrier).map((s) => [s.open.from, s.open] as const));
  for (const segment of edge.segments) {
    const close = closerRange(text, segment.close!);
    // The opener: after one of the insertion's closers, both go; else it is the insertion's.
    const before = closes.get(segment.open.from);
    if (before) changes.push({ from: before.from, to: segment.open.to, insert: '' });
    else changes.push({ from: segment.open.from, to: segment.open.to, insert: `<!--ins ${id}-->` });
    const after = opens.get(close.to);
    if (after) changes.push({ from: close.from, to: after.to, insert: '' });
    else changes.push({ from: close.from, to: close.to, insert: `<!--/${id}-->` });
  }
  return changes;
}
