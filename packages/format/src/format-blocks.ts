// Block format changes (format §2.6): the type of a block, the indentation of a list item, and the
// box of a task item.
//
// - A change of type is a mark that starts the block where §3.3 puts one: alone on the line before
//   a paragraph or a heading, after the bullet of a list item, after the `> ` of a quote. Its payload
//   is `was=TYPE`, with the old syntax after the type when the serializer writes it otherwise, so
//   that rejecting gives back the bytes. A heading's `#`s are inside the mark; a bullet, a box and a
//   `> ` are in front of it, and a quote's `> ` starts each of its lines.
// - The type of an alert, `> [!NOTE]`, is a mark that covers the whole alert, `was=callout-TYPE`,
//   alone on the line before it, so that the alert's own lines are as they were in every renderer.
// - An indent is a mark after the bullet that covers the item and the lines under it, `was=indent=N`.
// - A list item that gets a wider marker moves the lines under it with its text, in one mark that
//   covers them, `was=TYPE was=column=N`; a narrower one gets the spaces that keep its text's column.
// - A box is a point mark at the end of the item's first line, `+check` or `-check`.
// - A block that Markdown would read into the block next to it once changed is refused, not
//   repaired: one that changes into another kind of block stands on its own, between blank lines.
// - A block change of the author's own is changed in place, or goes when the block goes back.

import {
  CONTAINER_PREFIX,
  blockEdges,
  closesFenceAt,
  isBodyStart,
  lineEnd,
  lineStart,
  numberedFromTwo,
  onlyMarkers,
  viewBreaks,
} from './blocks.ts';
import {
  ALERT_LINE,
  CALLOUT_TYPE,
  type CalloutWas,
  calloutWas,
  calloutWord,
  readCalloutWas,
  typeOfWord,
} from './callout.ts';
import { closeOfDiv, readFenceLine, readFenceWas, rewriteFence, titleOf } from './callout-fence.ts';
import { applyChanges, eolOf, plainPayload } from './changes.ts';
import { accept, reject } from './decide.ts';
import { isPandoc } from './dialect.ts';
import { EditError } from './errors.ts';
import { decodePayload } from './payload.ts';
import {
  encodeValue,
  isAlignOps,
  isColumnOps,
  isIndentOps,
  isInlineFormat,
  opsOf,
  readWas,
} from './format-ops.ts';
import type { BlockType, FormatOp, ParsedFormatOp } from './format-ops.ts';
import type { FormatReader } from './format-reader.ts';
import { DELIMITER_ROW, inspectPlace, paragraphRange } from './inline.ts';
import { parse } from './parse.ts';
import { alignChange } from './table-align.ts';
import { lineStartsTouched, linesAboveStart, listGoesOnEveryWay } from './list-run.ts';
import type { DocView, MarkRange, Parsed, Range, Segment, TextChange } from './types.ts';
import { newestView } from './views.ts';

const refused = (reason: string) => new EditError(reason, 'no-legal-placement');

const NOT_A_TYPE =
  "This block can't change type: Markdown writes it in a way a change couldn't give back. Change it in Plain.";
export const INSIDE =
  "A block inside a list or a quote can't change type. Change the list item or the quote it is in.";
export const ON_ITS_OWN =
  'Only a block with a blank line before and after it (or right under a heading, a thematic break or a closing fence) can change into another kind of block: Markdown would read it into the block next to it.';
const ONE_LINE = 'A heading is one line. Join the lines of this paragraph first.';
const BREAK_PENDING = 'A pending change to a line break is in the way. Decide it first.';
const STARTS_BLOCK =
  "This block can't change type: a line of it would start a block of its own in the new one, as a list item or a heading.";
const PULLS_IN =
  "This can't become a list item: the indented block after it would become part of the item.";
const NUMBERED_UNDER =
  "This item can't go right under a line of text. Put a blank line before it, or number it 1.";
export const QUOTE_BLOCKS = "A quote that holds a list or another quote can't change type.";
export const QUOTE_PARAGRAPHS = "A quote of more than one paragraph can't change type.";
const INDENTED =
  "A paragraph indented by spaces can't change type. Take the spaces away first, or change the list item it is in.";
const PLACE = "A marker can't go at the end of this line, where Markdown would read it otherwise.";
const NEXT_ITEM =
  "This item can't change its list type: the numbered item after it would then be read as part of it. Turn off Track Changes to renumber this list.";
const UNDER_IT =
  "This item can't get a wider bullet: the lines under it would no longer be indented enough to be its own.";
const NARROWER =
  "This item can't get a narrower bullet: lines under it that are not part of it now would be read as part of it.";
const AT_START =
  'A pending change or a comment starts this block, and would have to move. Decide it first.';
/** Why a task's box can't be tracked in front of a heading's text in an item (#2027): the change's
 * own opener would stand after the box, and its carrier's line break in the heading. */
export { TAKES_IN } from './takes-in.ts';

/** Why a block command is refused where the replacement of its list would take in another
 * person's pending change and no write without tracking can be made either (the review of #2170):
 * the words name what to do. */
/** `LIST_PENDING` for Quote, whose unit may be a quote or a callout and not a list (#2186): where
 * nothing can be written without tracking either, only deciding the changes makes it possible. */
export const QUOTE_PENDING =
  "Accept or reject the changes in these blocks first: their quote can't be changed tracked or untracked.";

export const LIST_PENDING =
  'Accept or reject the changes in this list first, or turn Track Changes off.';

export const BOX_IN_HEADING =
  "This item's text is a heading, read so from the line under it: a box in front of it can't be tracked.";
const AT_START_OWN =
  'Your new text starts this block, and would have to move. Accept or reject your new text and its line breaks first.';
const OWN_FIRST = 'Accept or reject your other change to this block first.';
const NOT_ITEM = 'Only a list item can be indented or outdented.';
const FIRST_ITEM = 'The first item has no item above it to go under.';
const NO_PARENT = "This item can't be outdented: it isn't under another item.";
/** Why an item can't be outdented: the numbered item after it would become text of its own. The
 * editor's Backspace says it in the same words (it reads the refusal, not its text). */
export const NUMBERED_CHILD =
  "This item can't be outdented here: the next item would join its text. Put a blank line between them, or number it 1.";
/** Why an item can't be outdented: the item after it is empty in one reading of the file and not in another. */
const EMPTIED_CHILD =
  "This item can't be outdented while the item after it is changed: a pending change empties that item in some readings, and right under this text it would turn the text into a heading. Accept or reject that change first.";
const QUOTE_TIGHT =
  "A list in a quote written with no space after the `>` can't be indented or outdented, because the lines would need a space the quote doesn't have. Add the space after each `>` first.";
const TABS = "Lines indented with tabs can't be moved. Indent them with spaces first.";
const NO_ROOM = "This item can't be outdented: a line under it isn't indented as far as the item.";
export const STACKED =
  "This change of a block's type can't be rejected while another change starts the block. Decide that one first.";
const LOST =
  "This type change can't be rejected: the block was edited since. Accept it, or fix the block in Plain.";
const NOT_AN_ALERT =
  'This is not an alert: an alert is a quote at the left edge whose first line is a type in brackets, such as [!NOTE].';
const ALERT_ON_ITS_OWN =
  'An alert changes type only with a blank line before and after it (or right under a heading, a thematic break or a closing fence), so that no line goes on from it.';
const ALERT_END =
  "This alert ends in a line that takes no marker at its end, such as a code block's fence, a rule or HTML, so its type can't change here. Change it in Plain, or add a line of text at the end of the alert.";
const ALERT_LOST =
  "This alert's type change can't be rejected: its first line was edited. Accept it, or fix it in Plain.";

/** What a tracked change of a block's type can't be, where these refusals stop it, in the words of
 * the question that offers it without tracking (`untrackedWhat` in formatting.ts, #1601). */
export const BLOCK_UNTRACKED_WHAT: ReadonlyMap<string, string> = new Map([
  [NOT_A_TYPE, "This block's type can't be changed with tracking."],
  [STARTS_BLOCK, "Changing this block's type can't be tracked."],
  [INDENTED, "This indented paragraph's type can't be changed with tracking."],
  [PLACE, "This change of type can't be tracked here."],
  [
    AT_START,
    "A pending change or comment starts this block, so its type can't be changed with tracking.",
  ],
  [AT_START_OWN, "Your new text starts this block, so its type can't be changed with tracking."],
  [BOX_IN_HEADING, "A box in front of this item's heading can't be tracked."],
  [ALERT_END, "This alert's type can't be changed with tracking."],
]);

/** The syntax that the serializer writes for each type. */
const SYNTAX: Record<BlockType, string> = {
  p: '',
  h1: '# ',
  h2: '## ',
  h3: '### ',
  h4: '#### ',
  h5: '##### ',
  h6: '###### ',
  ul: '- ',
  ol: '1. ',
  task: '- [ ] ',
  quote: '> ',
};

const isList = (type: BlockType) => type === 'ul' || type === 'ol' || type === 'task';
const isContainer = (type: BlockType) => isList(type) || type === 'quote';
const isHeading = (type: BlockType) => /^h[1-6]$/.test(type);

/** A list item's marker and the spaces after it, then its box. */
const ITEM = /^((?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$))(\[[ xX]\](?:[ \t]+|$))?/;

/** The markers of changes and comments, as the newest view drops them (a deletion with its text). */
const MARKERS = /<!--(?:\/[a-z0-9]+|(?:split|ins|del|sub|fmt|cmt|hl) [a-z0-9]+(?: [^]*?)?)-->/g;

/** A line as the original view reads it: every change on it rejected; null where one line can't tell. */
function originalLine(row: string): string | null {
  const text = row
    .replace(/<!--ins ([a-z0-9]+)-->[^]*?<!--\/\1-->/g, '')
    .replace(
      /<!--sub ([a-z0-9]+) ([^]*?)-->[^]*?<!--\/\1-->/g,
      (_all, _id: string, payload: string) => plainPayload(decodePayload(payload)),
    )
    .replace(/<!--del [a-z0-9]+ ([^]*?)-->/g, (_all, payload: string) =>
      plainPayload(decodePayload(payload)),
    )
    .replace(/<!--\/[a-z0-9]+-->|<!--(?:cmt|hl) [a-z0-9]+(?: [^]*?)?-->/g, '');
  return /<!--(?:split|fmt) /.test(text) ? null : text;
}

/**
 * Whether a line holding a marker is an item with no text in some readings of the file (as it is,
 * the newest view, the original view) and an item with text in others: right under text it is an
 * underline of a heading in the first and a list in the other (outdenting an item, #433).
 */
function readsOtherwise(row: string): boolean {
  if (!/<!--/.test(row)) return false;
  const original = originalLine(row);
  const noNotes = row.replace(/<!--(?:cmt|hl) [a-z0-9]+(?: [^]*?)?-->/g, '');
  const readings = [noNotes, row.replace(MARKERS, ''), ...(original === null ? [] : [original])];
  const empty = readings.map((r) => /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]*$/.test(r));
  const item = readings.map((r) => ITEM.test(r.trimStart()));
  return empty.some(Boolean) && item.some((is, i) => is && !empty[i]);
}
const HEADING = /^#{1,6}(?:[ \t]+|$)/;
/** A line that would make the paragraph above it a setext heading. */
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/** The start of a line that can start a block of its own: a list item, a quote, an ATX heading, a
 * fence, a thematic break or an HTML block. In a list item or a quote it would not go on with the
 * paragraph, as a lazy line does in a paragraph of its own. */
const BLOCK_START =
  /^ {0,3}(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$|<[A-Za-z/!?])/;

/** What reading a block needs: the file read, and who is changing it. */
interface BlockReader extends FormatReader {
  parsed: Parsed;
  /** The author of the change, whose own pending changes are changed in place. */
  owner: string | undefined;
  /** The original view, every pending change rejected, when the file has changes of its text: the
   * lines of a block there must pass the same checks. */
  original?: DocView;
  /** The newest view, when the file has changes of its text. */
  newest?: DocView;
}

/** The lines around and in a block as they are with every pending change rejected: those after its
 * first line, without a quote's `> `, and the lines just before and after it. */
function linesBefore(
  reader: BlockReader,
  block: Block,
):
  | { inside: string[]; previous: string | undefined; next: string | undefined; ends: boolean }
  | undefined {
  const { original } = reader;
  if (!original) return undefined;
  const text = original.text;
  const from = lineStart(text, original.map.fromSource(block.top));
  const to = lineEnd(text, original.map.fromSource(block.end));
  const inside: string[] = [];
  for (let at = text.indexOf('\n', from) + 1; at > 0 && at <= to; at = text.indexOf('\n', at) + 1) {
    const line = lineAt(text, at);
    inside.push(block.type === 'quote' ? line.replace(/^> ?/, '') : line);
  }
  // The first line of the body has none before it, after front matter too (format §3.8).
  const previous = isBodyStart(text, from) ? undefined : lineAt(text, lineStart(text, from - 1));
  const after = text.indexOf('\n', to);
  const next = after === -1 || after + 1 >= text.length ? undefined : lineAt(text, after + 1);
  return { inside, previous, next, ends: endsBlockAbove(text, from) };
}

/** A block as a change of its type sees it. Positions are in the file. */
interface Block {
  type: BlockType;
  /** The start of the line its syntax is on. */
  line: number;
  /** Where the syntax of its container starts, after the line's indentation, and where it ends. */
  indent: number;
  prefix: number;
  /** Where the text starts after the container syntax, or the carrier of the author's own mark. */
  head: number;
  /** Where the text starts after a heading's syntax. */
  start: number;
  /**
   * Where its first line of text starts: `start`, but for a block whose text a pending change or a
   * comment starts with Track Changes off, which has the mark's opener at `head`, alone after the
   * container's syntax, and the text on a line of its own after the mark's carrier (format §3.3).
   */
  first: number;
  /**
   * With Track Changes off: the carriers of the marks that start its text, each from the end of its
   * opener to where the next opener, or the text, starts. The change writes them as the new type
   * has them (format §3.3).
   */
  leads?: Range[];
  /** The end of its last line. */
  end: number;
  /** The starts of its lines after the first. */
  lines: number[];
  /** Its syntax as written: the container's, or the heading's. */
  syntax: string;
  /** The start of the first line it takes, with the opener of its own mark. */
  top: number;
  /** The author's pending block change on it. */
  own?: { mark: MarkRange; segment: Segment; ops: ParsedFormatOp[] };
  /**
   * The author's own insertions that start its text right after that change's opener, read only
   * for an indent change (#1444): they stay where they are, and move with the item's lines.
   */
  ownText?: { mark: MarkRange; segment: Segment }[];
}

/** The text of a line, without its line break. */
const lineAt = (text: string, at: number) => text.slice(at, lineEnd(text, at));

/** Whether indented code stands in the lines right above `top`, up to a blank line or the body's
 * start: a line of four spaces or a tab that starts them, or that comes right after a heading, a
 * thematic break or a closing fence (anywhere else, such a line goes on the block above it). */
function indentedAbove(text: string, top: number): boolean {
  for (let at = top; !isBodyStart(text, at);) {
    at = lineStart(text, at - 1);
    if (isBlank(text, at)) return false;
    if (
      /^(?: {4}| {0,3}\t)/.test(lineAt(text, at)) &&
      (standsAfterBlank(text, at) || endsBlockAbove(text, at))
    ) {
      return true;
    }
  }
  return false;
}
const isBlank = (text: string, at: number) => lineAt(text, at).trim() === '';

/** The quote markers a line starts with, and the one space after each: what stands in front of a
 * list item's own indentation in a quote. */
const QUOTED = /^(?:[ \t]{0,3}>[ \t]?)*/;
/** How long the quote markers at the start of the line at `at` are. */
const quoteLength = (text: string, at: number) => QUOTED.exec(lineAt(text, at))?.[0].length ?? 0;
/** How many quotes the line at `at` is in. */
const quoteDepth = (text: string, at: number) =>
  (QUOTED.exec(lineAt(text, at))?.[0].match(/>/g) ?? []).length;
/** The line at `at` without its quote markers. */
const unquoted = (text: string, at: number) => lineAt(text, at).slice(quoteLength(text, at));

/** The start of the run of lines that are not blank, which the line at `at` is in: no further up
 * than the start of the body, after front matter (format §3.8). */
function runStart(text: string, at: number): number {
  let start = lineStart(text, at);
  while (!isBodyStart(text, start) && !isBlank(text, lineStart(text, start - 1))) {
    start = lineStart(text, start - 1);
  }
  return start;
}

/** The start of the line after the one that holds `at`, or undefined at the end of the body. */
function nextLine(reader: BlockReader, at: number): number | undefined {
  const limit = reader.parsed.ledgerRange?.from ?? reader.text.length;
  const newline = reader.text.indexOf('\n', at);
  return newline === -1 || newline + 1 >= limit ? undefined : newline + 1;
}

/** Whether a line has nothing but a blank before it, or is the first of the body: of the file, or
 * the line after front matter, which is read as the first of a file (format §3.8). */
function standsAfterBlank(text: string, top: number): boolean {
  return isBodyStart(text, top) || isBlank(text, lineStart(text, top - 1));
}

/** An ATX heading line, and a thematic break line: blocks that take no lazy line after them. */
const ENDS_ITSELF =
  /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$)/;

/**
 * Whether the line right above the one at `at` ends a block that takes no lazy line (format §2.6,
 * "Blocks"): an ATX heading, a thematic break or the closing fence of a fenced code block. What
 * stands under it is no part of it, whatever follows, so that it needs no blank line to be a block
 * of its own. False for the first line of the body, which has none above it.
 */
function endsBlockAbove(text: string, at: number): boolean {
  if (isBodyStart(text, at)) return false;
  const above = lineStart(text, at - 1);
  return ENDS_ITSELF.test(lineAt(text, above)) || closesFenceAt(text, above);
}

/** The container syntax at the start of the line at `line`: its indentation, and a `> ` or a
 * list item's marker with its box. */
function containerAt(
  text: string,
  line: number,
  items = false,
): { type: BlockType; lead: number; syntax: string } {
  const raw = lineAt(text, line);
  const lead = /^[ \t]*/.exec(raw)?.[0].length ?? 0;
  const rest = raw.slice(lead);
  const quote = /^>[ \t]?/.exec(rest)?.[0];
  if (quote !== undefined) {
    // An indent change reads the item in a quote as the item it is: past the quote markers.
    if (items) {
      const inside = quoteLength(text, line);
      const after = raw.slice(inside);
      const spaces = /^[ \t]*/.exec(after)?.[0].length ?? 0;
      const item = ITEM.exec(after.slice(spaces));
      if (item) {
        const type = item[2] === undefined ? (/^\d/.test(item[0]) ? 'ol' : 'ul') : 'task';
        return { type, lead: inside + spaces, syntax: item[0] };
      }
    }
    return { type: 'quote', lead, syntax: quote };
  }
  const item = ITEM.exec(rest);
  if (!item) return { type: 'p', lead, syntax: '' };
  const type = item[2] === undefined ? (/^\d/.test(item[0]) ? 'ol' : 'ul') : 'task';
  return { type, lead, syntax: item[0] };
}

/**
 * Whether any character from `from` to `to` is older text: in no marker, and in no insertion,
 * deletion or substitution, which a decision can take away.
 */
function olderTextIn(parsed: Parsed, from: number, to: number): boolean {
  const away: Range[] = [];
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      away.push(segment.open);
      if (segment.carrier) away.push(segment.carrier);
      if (segment.close) away.push(segment.close);
      if (mark.kind === 'ins' || mark.kind === 'del' || mark.kind === 'sub')
        away.push(segment.content);
    }
  }
  for (let at = from; at < to; at++) {
    if (/\s/.test(parsed.text[at] ?? '')) continue;
    if (!away.some((range) => at >= range.from && at < range.to)) return true;
  }
  return false;
}

/** The block of `paragraph`, as the lines of a paragraph range it. */
function readBlock(
  reader: BlockReader,
  paragraph: Range,
  items = false,
  ownText = false,
  tracked = true,
): Block {
  const { text, parsed } = reader;
  let line = lineStart(text, paragraph.from);
  let container = containerAt(text, line, items);
  // A mark that starts the block: after its container syntax, or alone on the line before it, which
  // has the container's syntax then (format §3.3).
  let own: Block['own'];
  const texts: NonNullable<Block['ownText']> = [];
  let head = line + container.lead + container.syntax.length;
  /** Where the text starts after your own new text's markers, where there are any. */
  let textAt = head;
  /** With Track Changes off: where the text starts under the opener of a mark that starts it, and
   * the carriers of those marks. */
  let under: number | undefined;
  let leads: Range[] | undefined;
  // Read again while a mark is found: the marks are in the order of their ids' first markers, not
  // of where they start, and one may start where the one after it in the list ends.
  const read = new Set<Segment>();
  for (let found = true; found;) {
    found = false;
    for (const mark of parsed.marks) {
      for (const segment of mark.segments) {
        if (read.has(segment)) continue;
        const opener = segment.open.from;
        const after = segment.carrier?.to ?? segment.open.to;
        // With Track Changes off, read from the first line on: the opener of the next mark that
        // starts the text stands under the carrier of the one before (#1601).
        const below = under !== undefined && segment.carrier !== undefined && opener === under;
        // With Track Changes off, also an opener right in front of the one read last, on its line:
        // the openers of a task in a loose list stand one after the other on the line of the box.
        const chained = under !== undefined && !segment.carrier && segment.open.to === head;
        const starts =
          opener === head || (segment.carrier !== undefined && after === head) || below || chained;
        if (!starts) continue;
        read.add(segment);
        found = true;
        const ops = mark.kind === 'fmt' ? opsOf(mark, segment) : [];
        // An indent change of an item whose own indent change is pending, and whose text starts with
        // your new text (its opener alone on the line under the change's, format §3.3), moves that
        // text with the item's lines (#1444). The marks are read from the text back: the reading
        // goes on from the insertion's opener, and the text starts after its carrier.
        if (ownText && mark.kind === 'ins' && mark.entry.by === reader.owner) {
          texts.push({ mark, segment });
          if (opener < line) {
            line = lineStart(text, opener);
            container = containerAt(text, line, items);
            if (line + container.lead + container.syntax.length !== opener) {
              throw refused(AT_START_OWN);
            }
          }
          textAt = Math.max(textAt, after);
          head = opener;
          continue;
        }
        if (!ops.some((op) => op.name === 'was') || mark.entry.by !== reader.owner) {
          // With Track Changes off the type's syntax is written in front of a pending change or a
          // comment that starts the block's text, as typing it there writes it: the mark stays
          // where it starts the text, and nothing of it moves (#1601). The block is read from the
          // mark's opener, which stands alone after the container's syntax, on the line before.
          if (!tracked && !own && !ops.some((op) => op.name === 'was')) {
            leads ??= [];
            if (opener < line) {
              line = lineStart(text, opener);
              container = containerAt(text, line, items);
              leads.unshift({ from: segment.open.to, to: after });
              under ??= head;
              head = opener;
            } else if (segment.carrier !== undefined && (opener === head || below)) {
              // The block is read from its first line, the opener's (a selection from the start
              // of a list item): the text is under the carrier, as above.
              leads.push({ from: segment.open.to, to: after });
              under = after;
            } else if (chained) {
              leads.unshift({ from: segment.open.to, to: after });
              head = opener;
            }
            continue;
          }
          throw refused(
            mark.kind === 'ins' && mark.entry.by === reader.owner ? AT_START_OWN : AT_START,
          );
        }
        own = { mark, segment, ops };
        if (opener < line) {
          line = lineStart(text, opener);
          container = containerAt(text, line, items);
          if (line + container.lead + container.syntax.length !== opener) throw refused(AT_START);
        }
        head = after;
      }
    }
  }
  // Your own new text starts the block right after the item's syntax, or after your own pending
  // indent change there: anything else is decided first, as before.
  if (texts.length) {
    // Only where older text follows your insertion in the item's line: an item that is all your
    // own text would be left empty by rejecting it, a nested empty item, which reads as text or a
    // setext underline. Your own pending deletions and other insertions aren't older text.
    const last = texts.at(-1)!.segment;
    const from = last.close?.to ?? last.content.to;
    if (!olderTextIn(parsed, from, lineEnd(text, from))) throw refused(AT_START_OWN);
    const first = texts[0]!.segment.open.from;
    const after = own
      ? own.segment.open.from < first
      : first === line + container.lead + container.syntax.length;
    if (!after) throw refused(AT_START_OWN);
    // A bullet's item only: a numbered item's number and a task's box change how its text and
    // the markers' lines read (a number other than 1 under text, a box before a marker's line), so
    // those are decided first, and widened as before.
    if (!/^[-*+][ \t]+$/.test(container.syntax)) throw refused(AT_START_OWN);
    head = Math.max(head, textAt);
  }
  if ((!leads || own) && text.startsWith('<!--', head)) throw refused(AT_START);
  // The text under the opener is a paragraph's: a heading, an item or a quote that a pending
  // change holds whole is that change's block, which is decided first.
  if (under !== undefined && BLOCK_START.test(lineAt(text, under))) throw refused(AT_START);
  // The first of the openers stands right after the container's syntax.
  if (under !== undefined && !own && head !== line + container.lead + container.syntax.length) {
    throw refused(AT_START);
  }
  let { type, syntax } = container;
  const indent = line + container.lead;
  const prefix = indent + syntax.length;
  const top = line;
  let start = head;
  if (syntax === '') {
    const heading = HEADING.exec(text.slice(head, lineEnd(text, head)))?.[0];
    if (heading !== undefined) {
      type = `h${heading.trimEnd().length}` as BlockType;
      syntax = heading;
      start = head + heading.length;
    }
  }
  // An opener alone after a bullet ends a line of its own: the block goes on to the end of the
  // paragraph its text is in, which its own mark closes, and a quote to its last line of `> `.
  let end = Math.max(paragraph.to, paragraphRange(text, reader.hidden, under ?? head).to);
  // Under the lines of the marks that start an item's text, the text is read as a paragraph that
  // stands by itself, which takes a numbered line after it as more of its text (a number other
  // than 1 starts no list under text). In its list that line is the next item: the block ends
  // before it.
  if (under !== undefined && isList(container.type)) {
    for (
      let at = nextLine(reader, under);
      at !== undefined && at <= end;
      at = nextLine(reader, at)
    ) {
      const next = containerAt(text, at);
      if (isList(next.type) && next.lead <= container.lead) {
        end = lineEnd(text, lineStart(text, at - 1));
        break;
      }
    }
  }
  if (own) end = Math.max(end, lineEnd(text, own.segment.content.to));
  if (type === 'quote') {
    const goesOn = (at: number) => {
      const line = lineAt(text, at);
      return /^> ?\S/.test(line) && !BLOCK_START.test(line.replace(/^> ?/, ''));
    };
    for (let at = nextLine(reader, end); at !== undefined && goesOn(at);) {
      end = lineEnd(text, at);
      at = nextLine(reader, at);
    }
  }
  const lines: number[] = [];
  // Where your own new text starts the block, every line after the first is the block's, the lines
  // of the markers' carriers among them, which move with it.
  for (
    let at = nextLine(reader, texts.length ? line : (under ?? head));
    at !== undefined && at <= end;
  ) {
    lines.push(at);
    at = nextLine(reader, at);
  }
  const block: Block = {
    type,
    line,
    indent,
    prefix,
    head,
    start,
    first: under ?? start,
    end,
    lines,
    syntax,
    top,
  };
  if (own) block.own = own;
  if (texts.length) block.ownText = texts;
  if (leads) block.leads = leads;
  return block;
}

/**
 * Whether an item with no text, only its marker, changes to the list type `to` with Track Changes
 * off (#1601): its marker is all there is to change. A bulleted or numbered list only, since an empty
 * `- [ ]` is no task box (micromark reads it as the text `[ ]`); and only where Markdown reads it as
 * an item, both before and after: an empty item can't interrupt a paragraph as the first item of a
 * list (`Text⏎- ` is a setext heading, `- a⏎  - ` a heading in the item). So it stands at the start
 * of the body or after a blank line, or under an item with the same containers, past that item's
 * own lines (its text, its carriers, lazy lines and the items nested in it); one with another kind
 * of marker starts a list of its own, and is an item still. A line with a mark's marker on it keeps its refusal: the mark, and not
 * the marker, is what it holds.
 */
function emptyItemTypable(reader: BlockReader, block: Block, to: BlockType | undefined): boolean {
  const { text } = reader;
  if (to !== 'ul' && to !== 'ol' && to !== 'task') return false;
  if (!isList(block.type)) return false;
  const line = lineAt(text, block.line);
  const own = /^([ \t>]*)(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?$/.exec(line);
  if (line.includes('<!--') || !own) return false;
  const prefix = own[1] ?? '';
  if (block.line === 0 || isBodyStart(text, block.line)) return true;
  if (isBlank(text, lineStart(text, block.line - 1))) return true;
  /** Whether the line passed last, below the one read, stands indented in its containers. */
  let indented = true;
  for (let at = lineStart(text, block.line - 1); ; at = lineStart(text, at - 1)) {
    const above = lineAt(text, at);
    if (above.trim() === '') {
      // A blank line in the item: what follows it is the item's only where it is indented.
      if (!indented) return false;
    } else {
      const item = /^([ \t>]*)([-*+]|\d{1,9}[.)])(?:[ \t]|$)/.exec(above);
      if (item && (item[1] ?? '') === prefix) return true;
      // An item in fewer containers ends the list; one in more is nested in the item above.
      if (item && (item[1] ?? '').length < prefix.length) return false;
      if (!above.startsWith(prefix)) return false;
      indented = item !== null || /^[ \t]/.test(above.slice(prefix.length));
    }
    if (at === 0 || isBodyStart(text, at)) return false;
  }
}

/** Throws unless the block's type can be read and written back: the forms Markdown has other ways
 * of writing, which a change could not give back, are refused. */
function assertTypable(reader: BlockReader, block: Block, tracked: boolean, to?: BlockType): void {
  const { text } = reader;
  const lead = block.indent - block.line;
  const first = lineAt(text, block.first);
  if (first.replace(/<!--.*?-->/g, '').trim() === '' && block.lines.length === 0) {
    // With Track Changes off an item with no text changes its marker with the list (#1601).
    // Tracked, the marker has no text to hold the change: the list is replaced where a unit holds
    // it, and otherwise the editor asks to make it without tracking (`BLOCK_UNTRACKED_WHAT`).
    if (tracked || !emptyItemTypable(reader, block, to)) throw refused(NOT_A_TYPE);
  }
  // A heading's closing #s: with Track Changes off they go with its syntax (`closingOf`), where the
  // heading has text before them; a change can't give them back.
  if (isHeading(block.type) && /(?:^|[ \t])#+[ \t]*$/.test(first)) {
    if (
      tracked ||
      closingOf(text, block) === undefined ||
      marksNear(reader, block.top, block.end)
    ) {
      throw refused(NOT_A_TYPE);
    }
  }
  // A row of a table, with the rows next to it.
  const row = lineAt(text, block.line).includes('|');
  for (
    let at: number | undefined = row ? runStart(text, block.line) : undefined;
    at !== undefined;
    at = nextLine(reader, at)
  ) {
    const line = lineAt(text, at);
    if (line.trim() === '') break;
    if (line.includes('|') && DELIMITER_ROW.test(line)) throw refused(NOT_A_TYPE);
  }
  // A heading, a quote or a list in a list item or a quote is a block of its own in there.
  if (block.syntax !== '' && !isHeading(block.type)) {
    if (
      /^(?:>|#{1,6}(?:[ \t]|$)|(?:[-*+]|\d{1,9}[.)])[ \t])/.test(
        text.slice(block.first, lineEnd(text, block.first)),
      )
    ) {
      throw refused(INSIDE);
    }
  }
  if (block.type === 'quote') {
    // With Track Changes off, a `>` with no space after it goes as `> ` does (`quoteMarkOf`), where
    // no mark stands in the quote or the block after it, whose decisions could read the lines after
    // the new block otherwise; a change can't give the missing space back, nor a lazy line its `>`.
    const bare = !tracked && !marksNear(reader, block.top, block.end);
    const marked = (at: number) =>
      text.startsWith('> ', at) || (bare && quoteMarkOf(text, at) !== undefined);
    if (lead > 0 || !marked(block.line + lead)) throw refused(lead > 0 ? INSIDE : NOT_A_TYPE);
    for (const at of block.lines) if (!marked(at)) throw refused(NOT_A_TYPE);
    const next = nextLine(reader, block.end);
    if (next !== undefined && /^ {0,3}>/.test(lineAt(text, next))) {
      throw refused(/^ {0,3}>[ \t]*$/.test(lineAt(text, next)) ? QUOTE_PARAGRAPHS : QUOTE_BLOCKS);
    }
  }
}

/** The `>` that starts the line at `at`, with the space after it where there is one: undefined where
 * the line doesn't start with `>`, or has a tab after it. */
function quoteMarkOf(text: string, at: number): string | undefined {
  return /^>(?: |(?![ \t]))/.exec(lineAt(text, at))?.[0];
}

/** Whether a mark stands in the lines from `from` to `to`, or in the block after them, past the
 * blank lines: where none does, no decision can change what the lines around the change read as. */
function marksNear(reader: BlockReader, from: number, to: number): boolean {
  const { text, parsed } = reader;
  let end = to;
  let at = nextLine(reader, to);
  while (at !== undefined && isBlank(text, at)) at = nextLine(reader, at);
  while (at !== undefined && !isBlank(text, at)) {
    end = lineEnd(text, at);
    at = nextLine(reader, at);
  }
  return parsed.marks.some((mark) =>
    mark.segments.some(
      (segment) => segment.open.from <= end && (segment.close ?? segment.open).to >= from,
    ),
  );
}

/** The closing #s of a heading, with the white space before them, where text comes before them on
 * its line: what goes with Track Changes off, when the heading changes type. */
function closingOf(text: string, block: Block): Range | undefined {
  const end = lineEnd(text, block.start);
  const line = text.slice(block.start, end);
  const found = /[ \t]+#+[ \t]*$/.exec(line);
  if (!found || line.slice(0, found.index).trim() === '') return undefined;
  if (line.slice(0, found.index).includes('<!--')) return undefined;
  return { from: block.start + found.index, to: end };
}

/** Whether a line indented by `lead` is in a list item: the nearest line above it that is indented
 * less, in the body, is an item's. */
function inItem(reader: BlockReader, line: number, lead: number): boolean {
  const { text } = reader;
  for (let at = line; !isBodyStart(text, at);) {
    at = lineStart(text, at - 1);
    const above = lineAt(text, at);
    if (above.trim() === '') continue;
    const indent = /^[ \t]*/.exec(above)?.[0].length ?? 0;
    if (indent < lead) return ITEM.test(above.slice(indent));
  }
  return false;
}

/** Throws unless a marker can go at `position`: not where it would be read as text after a
 * backslash, between a hard break and the line end, or inside a link, a tag or other construct
 * (format §3.1). */
function assertPlace(reader: BlockReader, position: number): void {
  const { text, hidden } = reader;
  if (text[position - 1] === '\\') throw refused(PLACE);
  const place = inspectPlace(text, hidden, position);
  if (place.kind === 'refuse' || place.kind === 'construct' || place.kind === 'flank') {
    throw refused(PLACE);
  }
}

/** Whether a pending change, of anyone's, adds or takes away a line break between `from` and `to`,
 * as a view reads its text (`viewBreaks`), or with `starts` stands at the start of a line there
 * (`lineStartsTouched`). Before `top`, not one on a line of nothing but markers, as of the deletion
 * of a whole block in front of the block (`onlyMarkers`). */
function breaksPending(
  reader: BlockReader,
  from: number,
  to: number,
  top = from,
  starts = false,
): boolean {
  const { text, parsed, newest } = reader;
  if (!newest) return false;
  return parsed.marks.some(
    (mark) =>
      (mark.kind === 'ins' ||
        mark.kind === 'del' ||
        mark.kind === 'sub' ||
        mark.kind === 'split') &&
      [
        ...viewBreaks(text, mark, newest),
        ...(starts && mark.segments.some((s) => from <= s.open.from && s.open.from <= to)
          ? lineStartsTouched(text, parsed, mark, newest)
          : []),
      ].some((at) => from <= at && at <= to && (at >= top || !onlyMarkers(text, at))),
  );
}

/** Throws when a pending change, anyone's, adds or takes away a line break in the block, or at its
 * edges, between it and the blocks before and after it: what the block is would depend on it. Also,
 * for a numbered item that doesn't start at 1, a pending break in the lines right above it that
 * touch it, when in some decision of the changes there it does not go on with a numbered list
 * (`continuesList` in the newest and the original view, `listGoesOnEveryWay`): whether it is an
 * item or text would depend on it. */
function assertNoBreakPending(reader: BlockReader, block: Block, last: number): void {
  const { text, parsed, newest, original } = reader;
  const { from, to } = blockEdges(text, block.top, last);
  if (breaksPending(reader, from, to, block.top)) throw refused(BREAK_PENDING);
  const delimiter = numberedFromTwo(block.syntax);
  if (!newest || !delimiter) return;
  const above = linesAboveStart(text, parsed, block.top);
  if (above >= from || !breaksPending(reader, above, from - 1, above, true)) return;
  if (
    !original ||
    !listGoesOnEveryWay(text, parsed, newest, () => original, block.top, delimiter, '')
  ) {
    throw refused(BREAK_PENDING);
  }
}

/** The `was=` operation of the block as it stands. */
function wasOp(block: Block): string {
  const { type, syntax } = block;
  return syntax === SYNTAX[type] ? `was=${type}` : `was=${type}=${encodeValue(syntax)}`;
}

/** Zero-width changes at one place, and a change from there, written as one, in their order. */
function merged(changes: readonly TextChange[]): TextChange[] {
  const result: TextChange[] = [];
  for (const change of changes) {
    const last = result.at(-1);
    if (last && last.from === last.to && last.to === change.from) {
      result[result.length - 1] = { ...change, insert: last.insert + change.insert };
    } else result.push(change);
  }
  return result.filter((change) => change.from < change.to || change.insert !== '');
}

/** The width of the content column of a list item's syntax: its marker and the spaces after it. A
 * box is the text's, as continuationPrefix has it. */
const columnOf = (syntax: string) => ITEM.exec(syntax)?.[1]?.length ?? syntax.length;

/** What a block change comes to. `write` gives its changes with the markers given; with none, the
 * syntax alone, as Track Changes off types it. `edit` is a change of the author's own block change:
 * `kept` when the mark stays, written by `write`, or else taken away by `changes`. */
type BlockPlan =
  | {
      kind: 'mark';
      at: number;
      extent: Range;
      write: (open: string, close: string) => TextChange[];
      /**
       * With Track Changes off, of a block whose text a pending change or a comment starts: the
       * changes of its first line and of the marks' carriers, which are written as they are, and
       * not as typed text (`write` leaves them out); `end` is where the block ends. `onBoxLine`
       * is the same for a task that more marks than one start, with their openers one after the
       * other on the line of the box and the carrier after the last: in a loose list an item's
       * lines are paragraphs, and an opener on a line of its own under the box ends the box's
       * paragraph, so that the box is text of its own. Written where `changes` reads so.
       */
      direct?: { changes: TextChange[]; end: number; onBoxLine?: TextChange[] };
    }
  | { kind: 'edit'; at: number; extent: Range; id: string; kept: boolean; changes: TextChange[] };

/** The lines a list item takes, past its paragraph: those indented more than its bullet, and the
 * blank lines among them. Returns the end of the last. */
function subtreeEnd(reader: BlockReader, block: Block): number {
  const { text } = reader;
  const lead = block.indent - block.line - quoteLength(text, block.line);
  const depth = quoteDepth(text, block.line);
  let end = block.end;
  for (let at = nextLine(reader, block.end); at !== undefined; at = nextLine(reader, at)) {
    const line = unquoted(text, at);
    if (line.trim() === '') {
      // A blank line in the quote goes on; one out of it, or in less of it, ends the item.
      if (quoteDepth(text, at) < depth) break;
      continue;
    }
    const indent = /^[ \t]*/.exec(line)?.[0].length ?? 0;
    if (quoteDepth(text, at) !== depth || indent <= lead) break;
    end = lineEnd(text, at);
  }
  return end;
}

/** What can start a block of its own, after a line's indentation: a line that starts one is no lazy
 * line of the paragraph above it. A number other than 1 can't interrupt a paragraph. */
const STARTS_OWN =
  /^(?:[-*+](?:[ \t]|$)|0*1[.)](?:[ \t]|$)|>|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$|<[A-Za-z/!?]|\|)/;

/** A line's content past the markers of the quotes and list items it starts with, and their boxes. */
const innermost = (line: string) =>
  line.replace(
    /^(?:[ \t]*(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\](?:[ \t]+|$))?))*/,
    '',
  );

/**
 * The lines that move with the text of a list item whose marker gets wider, read as CommonMark
 * reads the item's extent: the lines of its own paragraph after the first; the lines under it that
 * stand at `column`, where its text starts, or further in; and a lazy line, short of `column`, that
 * goes on a paragraph of the item (its own or a child's), with the lines after it that stand at
 * `column` again. The item ends at a blank line followed by a line short of `column`, and at a line
 * short of it that starts a block or follows no paragraph. Undefined where one of them can't move by
 * the same columns and read as it did: a line indented with a tab (a tab goes to the next stop), a
 * lazy line that some reading takes as the underline of a heading (`===`, `---`), and a lazy line
 * that starts with a number, which the numbered item's list can take as its next item.
 */
function linesUnder(
  reader: BlockReader,
  block: Block,
  column: number,
): { lines: number[]; last: number } | undefined {
  const { text } = reader;
  const under: number[] = [];
  /** Whether a paragraph of the item is open, which a lazy line goes on. */
  let open = true;
  let blank = false;
  /** The run of a fence that a line of the item opened, until one closes it. */
  let fence: string | undefined;
  for (let at = nextLine(reader, block.end); at !== undefined; at = nextLine(reader, at)) {
    const raw = lineAt(text, at);
    if (raw.trim() === '') {
      blank = true;
      open = false;
      continue;
    }
    const content = innermost(raw).trimStart();
    if (columnsOf(raw) < column) {
      // A line short of the item's text is its own only as a lazy line of an open paragraph.
      if (blank || fence !== undefined || !open) break;
      if (/^(?:=+|-+)[ \t]*$/.test(raw.trim())) return undefined;
      // A number other than 1 goes on a paragraph of a bulleted item; under a numbered one it can
      // be the next item of its list.
      if (/^\d{1,9}[.)](?:[ \t]|$)/.test(raw.trimStart())) return undefined;
      if (STARTS_OWN.test(raw.trimStart())) break;
      under.push(at);
      continue;
    }
    under.push(at);
    blank = false;
    const run = /^(`{3,}|~{3,})/.exec(content)?.[1];
    if (fence !== undefined) {
      const closing = fence[0] === '~' ? /^~+[ \t]*$/ : /^`+[ \t]*$/;
      if (closing.test(content) && content.trim().length >= fence.length) fence = undefined;
      open = false;
    } else if (run !== undefined) {
      fence = run;
      open = false;
    } else {
      // Indented code, four columns past the item's text after a blank line, takes no lazy line.
      open = content.trim() !== '' && !STARTS_OWN.test(content) && !/^ {4}/.test(raw.slice(column));
    }
  }
  const lines = [...block.lines, ...under].filter((at) => !isBlank(text, at));
  if (lines.some((at) => /^ *\t/.test(lineAt(text, at)))) return undefined;
  const end = under.at(-1);
  return { lines, last: end === undefined ? block.end : lineEnd(text, end) };
}

/** Whether a numbered item that doesn't start at 1 is read as an item: at the start of the body;
 * where the nearest line above it at its indent or less, past blank lines and the lines under the
 * items before it, is an item of a numbered list with the same delimiter, which it goes on; or after
 * a blank line, when no line right above that could be code, which can take the blank line in. */
function numberedGoesOn(reader: BlockReader, block: Block, delimiter: string): boolean {
  const { text } = reader;
  const lead = block.indent - block.line;
  if (isBodyStart(text, block.line)) return true;
  const blankAbove = isBlank(text, lineStart(text, block.line - 1));
  let nearest: number | undefined;
  for (let at = block.line; !isBodyStart(text, at);) {
    at = lineStart(text, at - 1);
    const line = lineAt(text, at);
    if (line.trim() === '') continue;
    const indent = columnsOf(line);
    nearest ??= indent;
    if (indent > lead) continue;
    const item = /^(\d{1,9})([.)])(?:[ \t]|$)/.exec(line.slice(indent));
    if (indent === lead && item?.[2] === delimiter) return true;
    break;
  }
  return blankAbove && (nearest === undefined || nearest < lead + 4);
}

/** The starts of the lines that are not blank in `(from, to]`. */
function linesIn(reader: BlockReader, from: number, to: number): number[] {
  const starts: number[] = [];
  for (let at = nextLine(reader, from); at !== undefined && at <= to; at = nextLine(reader, at)) {
    if (unquoted(reader.text, at).trim() !== '') starts.push(at);
  }
  return starts;
}

/** The columns that the spaces and tabs at the start of `line` come to, tab stops at four. */
function columnsOf(line: string): number {
  let column = 0;
  for (const c of line) {
    if (c === ' ') column++;
    else if (c === '\t') column += 4 - (column % 4);
    else break;
  }
  return column;
}

/**
 * Whether a line under the item of `block` stands between the columns `from` and `to`, which a
 * change of its type moves its content column across: that line is read as part of the item in one
 * type and not in the other. Each line is read as written, at the column it starts at, quote
 * markers and all, so a quote, a fence and a line of HTML count as a list does. Not those that read
 * the same in both: a line of text right under a line of the item's own children, which goes on
 * their paragraph either way, and what a fence or a block of HTML of a child holds.
 */
function changesMembership(reader: BlockReader, block: Block, from: number, to: number): boolean {
  const { text } = reader;
  const lead = block.indent - block.line;
  // What can start a block of its own, after the indentation.
  const starts =
    /^(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$|=+[ \t]*$|<[A-Za-z/!?])/;
  // Whether a line starts a block: a number other than 1 can't interrupt the paragraph above it.
  const begins = (content: string, paragraph: boolean) =>
    starts.test(content) && !(paragraph && /^(?!0*1[.)])\d{1,9}[.)]/.test(content));
  // Where the text of the last child of the item starts: a line past it is the child's own.
  let inner = Infinity;
  let fence: string | undefined;
  let html = false;
  // The lines of the item's own paragraph count as the lines they are: a lazy line is text now, and
  // a block in the new item, where it stands at a column that the item's text reaches.
  const own = new Set(block.lines);
  // Past the lines of the marks that start its text, which are written with it (`leads`).
  const top = block.leads?.length ? lineStart(text, block.first) : block.line;
  let above: string | undefined = lineAt(text, top).trim();
  for (let at = nextLine(reader, top); at !== undefined; at = nextLine(reader, at)) {
    const raw = lineAt(text, at);
    if (raw.trim() === '') {
      above = undefined;
      html = false;
      continue;
    }
    const column = columnsOf(raw);
    if (column <= lead) {
      if (!own.has(at)) break;
      above = raw.trimStart();
      continue;
    }
    const content = raw.trimStart();
    if (column >= to) {
      // A child's own lines: a fence and a block of HTML keep what they hold.
      if (fence !== undefined) {
        if (
          new RegExp(`^${fence[0] === '~' ? '~' : '`'}{${fence.length},}[ \\t]*$`).test(content)
        ) {
          fence = undefined;
        }
        above = content;
        continue;
      }
      // A child of the item (not of a child) that stands four columns or more past the content
      // column of one type and less than four past the other's is a block in one and indented
      // code or more of the paragraph above in the other.
      if (column < inner) {
        if (
          column >= from + 4 &&
          column < to + 4 &&
          (begins(content, above !== undefined) || above === undefined)
        ) {
          return true;
        }
        const marker = /^(?:[-*+]|\d{1,9}[.)])( +)/.exec(content);
        if (marker)
          inner = column + marker[0].length - (marker[1]!.length > 4 ? marker[1]!.length - 1 : 0);
        else if (content.startsWith('>')) inner = column + (content[1] === ' ' ? 2 : 1);
      }
      const opens = /^(`{3,}|~{3,})/.exec(content)?.[1];
      if (opens !== undefined) fence = opens;
      html = !html && content.startsWith('<') && starts.test(content) ? true : html;
      above = content;
      continue;
    }
    if (fence !== undefined || html) continue;
    // Between the columns. Text under a line of a child's paragraph goes on it in both.
    const lazy =
      column >= from &&
      above !== undefined &&
      !begins(content, true) &&
      !ENDS_ITSELF.test(above) &&
      !/^(?:`{3,}|~{3,})/.test(above);
    if (column >= from && !lazy) return true;
    above = content;
  }
  return false;
}

/** The most pending changes after a block that `readingsAfter` decides in every order. */
const MOST_AFTER = 6;
/** The most lines after a block that `readingsAfter` reads for the changes in them. */
const MOST_AFTER_LINES = 40;

/**
 * The lines after the line that ends at `end` in every decision of the pending changes in them
 * (#1827): each the newest view of a file that has a line `x` in place of the block, without the
 * ledger. The lines read are those up to the first with text and no marker that `last` takes, which
 * no decision changes, and every change that reaches into them; each is decided one at a time in
 * every order, accepting or rejecting it. Empty where no change stands there, where one reaches back
 * into the block, or where there are more than `MOST_AFTER` of them.
 */
function readingsAfter(
  reader: BlockReader,
  end: number,
  last: (line: string) => boolean,
): string[] {
  const { text, parsed } = reader;
  const limit = parsed.ledgerRange?.from ?? text.length;
  let to = end;
  for (let at = nextLine(reader, end), n = 0; ; at = nextLine(reader, at), n++) {
    if (at === undefined) {
      to = limit;
      break;
    }
    if (n > MOST_AFTER_LINES) return [];
    to = lineEnd(text, at);
    const line = lineAt(text, at);
    if (line.trim() !== '' && !line.includes('<!--') && last(line)) break;
  }
  const extent = (mark: MarkRange) => {
    const first = mark.segments[0]!;
    const final = mark.segments.at(-1)!;
    return { from: first.open.from, to: final.close?.to ?? final.content.to };
  };
  const decidable = parsed.marks.filter((mark) => mark.kind !== 'cmt' && mark.kind !== 'hl');
  let near: MarkRange[] = [];
  // A change that reaches past the last line read takes its lines in too.
  for (let grown = true; grown;) {
    grown = false;
    near = decidable.filter((mark) => {
      const { from, to: until } = extent(mark);
      return from < to && until > end;
    });
    for (const mark of near) {
      const until = lineEnd(text, Math.min(extent(mark).to, limit));
      if (until > to) {
        to = until;
        grown = true;
      }
    }
  }
  if (near.length === 0 || near.length > MOST_AFTER) return [];
  if (near.some((mark) => extent(mark).from < end)) return [];
  const readings = new Set<string>();
  const seen = new Set<string>();
  const walk = (current: string) => {
    if (seen.has(current)) return;
    seen.add(current);
    const view = newestView(current).text;
    const ledger = view.lastIndexOf('<!-- redlines');
    readings.add((ledger === -1 ? view : view.slice(0, ledger)).replace(/\s+$/, ''));
    for (const { id, kind } of parse(current).marks) {
      if (kind === 'cmt' || kind === 'hl') continue;
      for (const decide of [accept, reject]) {
        let next: string;
        try {
          next = applyChanges(current, decide(current, id));
        } catch (error) {
          if (error instanceof EditError) continue;
          throw error;
        }
        walk(next);
      }
    }
  };
  // The lines after the block, under a line of text of their own, with the ledger.
  walk(`x${text.slice(end, to)}${text.slice(limit)}`);
  return [...readings];
}

/** The first line of `reading` after its first, past blank lines, and whether one stood between. */
function firstAfter(reading: string): { line: string; blank: boolean } | undefined {
  const lines = reading.split(/\r?\n/).slice(1);
  const first = lines.findIndex((line) => line.trim() !== '');
  return first === -1 ? undefined : { line: lines[first]!, blank: first > 0 };
}

/**
 * The plan of a change of a block's type, or undefined where the block has that type already.
 *
 * @throws EditError where the block can't change to it.
 */
/** Whether a narrower marker moves the lines under its item back (#2477); off only in the test that
 * compares with the writes before it. */
let narrowerMoves = true;

/** Whether a plan since `narrowerOrAsBefore` began moved lines back under a narrower marker. */
let narrowerPlanned = false;

/**
 * `run`, and where a write that moved lines back under a narrower marker is refused, `run` again as
 * the marker wrote before #2477 (the lines left where they stand): moving them back never adds a
 * refusal. `again` runs it the second time (with the ids the first drew).
 */
export function narrowerOrAsBefore<T>(run: () => T, again: () => T = run): T {
  // Inside another, the outer one decides: it holds the rungs that may still write the move (a
  // replacement of the unit, tracked).
  if (!narrowerMoves || narrowerDepth > 0) return run();
  narrowerPlanned = false;
  narrowerDepth++;
  try {
    return run();
  } catch (error) {
    if (!(error instanceof EditError) || !narrowerPlanned) throw error;
    // The retry is what the Epic wrote: nothing in it was planned by a move (#2480's review).
    narrowerPlanned = false;
    return withoutNarrowerMove(again);
  } finally {
    narrowerDepth--;
    narrowerPlanned = false;
  }
}

let narrowerDepth = 0;

/** Whether a write inside `narrowerOrAsBefore` planned a move of #2477's. */
export function narrowerMovePlanned(): boolean {
  return narrowerPlanned;
}

/** `run` as a narrower marker wrote before #2477: for the differential that holds it. */
export function withoutNarrowerMove<T>(run: () => T): T {
  const was = narrowerMoves;
  narrowerMoves = false;
  try {
    return run();
  } finally {
    narrowerMoves = was;
  }
}

/**
 * Whether rejecting a `was=column=N` wider than the item's marker is refused, as a Redlines from
 * before #2477 refuses it (format §2.6). `true` here is the switch to the coarser write: a narrower
 * marker's tracked change is then written as a replacement of the item (its fine form fails its own
 * check), which every Redlines can reject.
 */
let olderColumnUndo = false;

/** `run` as a Redlines from before #2477 reads a narrower marker's mark: for the test that holds it. */
export function asOlderReader<T>(run: () => T): T {
  const was = olderColumnUndo;
  olderColumnUndo = true;
  try {
    return run();
  } finally {
    olderColumnUndo = was;
  }
}

function planType(
  reader: BlockReader,
  block: Block,
  to: BlockType,
  tracked: boolean,
  range: Range,
): BlockPlan | undefined {
  const { text } = reader;
  const { own } = block;
  const lead = block.indent - block.line;
  let was = wasOp(block);
  /** The lines of a paragraph that a heading joins to the line above, with Track Changes off. */
  let joined: number[] = [];
  /** The syntax the block's container gets, and where the change ends. */
  let container = isContainer(to) ? SYNTAX[to] : '';
  let end = block.end;
  /** The lines that move with the text of an item that gets a wider marker, by `shift`. */
  let moved: number[] | undefined;
  let shift = 0;
  /** A paragraph's indentation goes with the change, with Track Changes off. */
  let outdented = false;
  /** An item taken out of its list to be a paragraph, with Track Changes off: the blank lines it
   * needs above and below it, where its neighbors have text (#2082). */
  let blankAbove = false;
  let blankBelow = false;
  if (own) {
    if (!tracked) throw refused(OWN_FIRST);
    const [old] = own.ops;
    const read = readWas(old?.value);
    // A change that moved the lines under the item with its text goes back whole, or is decided
    // first.
    const column = isColumnOps(own.ops);
    if (!read || (own.ops.length !== 1 && !column)) throw refused(OWN_FIRST);
    if (column && read.type !== to) throw refused(OWN_FIRST);
    if (read.type === to) {
      return {
        kind: 'edit',
        at: block.top,
        extent: { from: block.top, to: block.end },
        id: own.mark.id,
        kept: false,
        changes: blockUndo(reader, own.segment, own.ops),
      };
    }
    was = old?.source ?? was;
  }
  // A setext heading reads as a paragraph here, and is no type that can be written back.
  const under = nextLine(reader, block.end);
  if (block.type === 'p' && under !== undefined && UNDERLINE.test(lineAt(text, under))) {
    throw refused(NOT_A_TYPE);
  }
  if (to === block.type) return undefined;
  assertTypable(reader, block, tracked, to);
  // A line of the block that can start a block of its own would split off in a list item or a
  // quote, or go on in one, as a lazy line no longer does; and a heading's text as the first line
  // of a paragraph or an item can start one too, as `1. Intro` does.
  const inside = (line: string) => (block.type === 'quote' ? line.replace(/^> ?/, '') : line);
  if (block.lines.some((at) => BLOCK_START.test(inside(lineAt(text, at))))) {
    throw refused(STARTS_BLOCK);
  }
  // The same with every pending change rejected, which can bring a line back.
  const before = linesBefore(reader, block);
  if (before?.inside.some((line) => BLOCK_START.test(line))) throw refused(STARTS_BLOCK);
  // Past the markers that start it: one mark's opener, or one after another's (#1601).
  const firstText = text
    .slice(block.first, lineEnd(text, block.first))
    .replace(/^(?:<!--.*?-->)+/, '');
  if (!isHeading(to) && BLOCK_START.test(firstText)) throw refused(STARTS_BLOCK);
  // A box at the start of an item's text makes it a task.
  if ((to === 'ul' || to === 'ol') && /^\[[ xX]\](?:[ \t]|$)/.test(firstText)) {
    throw refused(STARTS_BLOCK);
  }
  assertNoBreakPending(reader, block, block.end);
  // A heading's closing #s go with Track Changes off (`closingOf`): the end they stood at takes no
  // marker. Anywhere else the end of the block is checked as before, also with Track Changes off,
  // which `trackedFormat`'s replacement of the block is written from: a closer on a line of its own
  // after a hard break's backslash would end the list the block is in (#1823 review).
  const closing = !tracked && isHeading(block.type) ? closingOf(text, block) : undefined;
  // An item with no text, with Track Changes off, changes its marker only: nothing goes at its end.
  const markerOnly =
    !tracked && block.lines.length === 0 && lineAt(text, block.first).trim() === '';
  if (!closing && !markerOnly) assertPlace(reader, block.end);
  if (isList(to) && !isList(block.type)) {
    // The block after the blank line, indented to the item's text or more, would be the item's.
    let next = nextLine(reader, block.end);
    while (next !== undefined && isBlank(text, next)) next = nextLine(reader, next);
    const width = to === 'ol' ? 3 : 2;
    // A tab is four columns, to the next multiple of four (#445).
    if (next !== undefined && columnsOf(lineAt(text, next)) >= width) throw refused(PULLS_IN);
    // The same in every decision of the pending changes after it: another person's change of the
    // next block's indentation, or of the blocks between (#1827). A line right under a paragraph's
    // text, with no blank line between, goes on with its text, in the item as before.
    for (const reading of readingsAfter(reader, block.end, () => true)) {
      const after = firstAfter(reading);
      if (!after || (!after.blank && block.type === 'p')) continue;
      if (columnsOf(after.line) >= width) throw refused(PULLS_IN);
    }
  }
  if (isList(block.type) && isList(to)) {
    // Between the types of list, an item changes where it stands.
    const children = subtreeEnd(reader, block) > block.end;
    const width = to === 'ol' ? 3 : 2;
    const old = columnOf(block.syntax);
    // A line under it that stands between the two content columns is read as part of the item in
    // one type and not in the other (a bullet two columns in is a list of its own under `1. `, and
    // an item of `- [ ] `; so is a quote, a fence or a line of HTML): the change would read a line it
    // does not write otherwise. Each line is read at the column it starts at, its quote markers
    // included (#263).
    const membership = (r: BlockReader) =>
      changesMembership(r, block, lead + Math.min(width, old), lead + Math.max(width, old));
    let between = width !== old && membership(reader);
    // The same in every decision of the pending changes under it (#1827): another person's change
    // can bring a line between the columns that the file doesn't show there. A narrower marker
    // keeps its text's column for it, as below; a wider one can't move a line that isn't there.
    if (width !== old && !between) {
      const parsed = { ...reader.parsed, ledgerRange: null };
      const moves = readingsAfter(reader, block.end, (line) => columnsOf(line) <= lead).some(
        (reading) =>
          membership({ ...reader, parsed, text: text.slice(0, block.end) + reading.slice(1) }),
      );
      if (moves && width > old) throw refused(UNDER_IT);
      between = moves;
    }
    // A line of `-` or `=` right under the item's text, at a column its text reaches, makes the text
    // a heading, which a box can't start and a move can read otherwise: refused as before.
    const below = nextLine(reader, block.end);
    const underline =
      below !== undefined &&
      /^[ \t]*(?:=+|-+)[ \t]*$/.test(lineAt(text, below)) &&
      columnsOf(lineAt(text, below)) >= lead + old;
    if (underline && ((width > old && children) || between))
      throw refused(width > old ? UNDER_IT : NARROWER);
    // A box in front of a mark that starts a heading's text would put the mark's carrier, a line
    // break, in the heading, which the newest view reads without it: with Track Changes off another
    // mark's, and with it on the change's own (#2027), where no pending change need be.
    if (underline && to === 'task' && block.leads) throw refused(AT_START);
    if (underline && to === 'task' && tracked) throw refused(BOX_IN_HEADING);
    if (width > old && (children || between)) {
      // A wider marker moves the item's text: the lines under it move with it, as one change, and
      // rejecting moves them back (`was=column=N`, format §2.6).
      const under = own ? undefined : linesUnder(reader, block, lead + old);
      if (!under) throw refused(UNDER_IT);
      ({ lines: moved, last: end } = under);
      shift = width - old;
      assertNoBreakPending(reader, block, end);
      // Only a tracked change has a closer to place at the end of the last line under the item;
      // where none can go (a closing fence), it is refused as before.
      if (tracked) {
        try {
          assertPlace(reader, end);
        } catch {
          throw refused(UNDER_IT);
        }
      }
    } else if (narrowerMoves && width > old && !own) {
      // A quote under the item, which `children` doesn't count (it reads the item's lines at its own
      // quote depth), moves in with the text too, as a sublist does, so that the narrower marker
      // that moves it back gives the file back (#2477). Where it can't, it stays, as before.
      const under = linesUnder(reader, block, lead + old);
      if (under && under.last > block.end) {
        ({ lines: moved, last: end } = under);
        shift = width - old;
        narrowerPlanned = true;
        assertNoBreakPending(reader, block, end);
        if (tracked) assertPlace(reader, end);
      }
    } else if (narrowerMoves && width < old && !between && !own) {
      // A narrower marker moves the lines under the item back with its text, as a wider one moves
      // them in, so that a change of type and its way back give the file back byte for byte (#2477):
      // `- a⏎  - b`, `1. a⏎   - b`, `- a⏎  - b`. Only where every line under it has the spaces to give
      // back (a lazy line a wider marker moved has them); else, or with a tab, they stay as they were.
      // Only where blocks stand under its paragraph, a quote among them (which `children` doesn't
      // count, a wider marker moving it as a line between the columns): the lines of the paragraph
      // alone a wider marker leaves where they are.
      const under = linesUnder(reader, block, lead + old);
      const back = old - width;
      if (
        under &&
        under.last > block.end &&
        under.lines.every((at) => text.startsWith(' '.repeat(back), at))
      ) {
        ({ lines: moved, last: end } = under);
        shift = -back;
        narrowerPlanned = true;
        assertNoBreakPending(reader, block, end);
        if (tracked) assertPlace(reader, end);
      }
    } else if (between) {
      // A narrower marker keeps the column its text starts at, with spaces after it, so that what
      // stands under the item is read as it was: `-  ` for `1. `.
      const spaces = old - SYNTAX[to].indexOf(' ');
      if (spaces > 4) throw refused(NARROWER);
      // A number other than 1 is an item only where it goes on a numbered list: above it, text or
      // code can read it as more of their own (`numberedGoesOn`), and a bullet would start a list.
      const delimiter = numberedFromTwo(block.syntax);
      if (delimiter && !numberedGoesOn(reader, block, delimiter)) throw refused(NARROWER);
      container = SYNTAX[to].replace(' ', ' '.repeat(spaces));
    }
    const after = nextLine(reader, block.end);
    if (after !== undefined) {
      const next = lineAt(text, after);
      const nextLead = /^[ \t]*/.exec(next)?.[0].length ?? 0;
      const sibling = ITEM.exec(next.slice(nextLead));
      // A numbered item after it that doesn't start at 1 is text of this one, a lazy line, until
      // this one is numbered too: then it would be the next item.
      const lazy = sibling && /^\d/.test(sibling[0]) && !/^0*1[.)]/.test(sibling[0]);
      if (lazy && to === 'ol' && block.type !== 'ol' && nextLead <= lead) {
        throw refused(STARTS_BLOCK);
      }
    }
    // The next item of its list, past the lines under it: numbered, and not from 1, it can't
    // start a list of its own right after text, so it would be read into the text above it. After
    // an item with no text it starts a list of its own (C3 of #1899's sweep).
    const textless = block.lines.length === 0 && lineAt(text, block.first).trim() === '';
    const following = textless ? undefined : nextLine(reader, subtreeEnd(reader, block));
    if (following !== undefined && to !== 'ol') {
      const next = lineAt(text, following);
      const nextLead = /^[ \t]*/.exec(next)?.[0].length ?? 0;
      const sibling = ITEM.exec(next.slice(nextLead));
      // With Track Changes off, the item after it changes with it when the range takes it too.
      const together = !tracked && following <= range.to;
      const numbered = sibling && /^\d/.test(sibling[0]) && !/^0*1[.)]/.test(sibling[0]);
      if (numbered && nextLead === lead && !together) throw refused(NEXT_ITEM);
    }
    // And with every pending change rejected, which can bring the next item back.
    const next = textless ? undefined : before?.next;
    if (next !== undefined && to !== 'ol') {
      const nextLead = /^[ \t]*/.exec(next)?.[0].length ?? 0;
      const sibling = ITEM.exec(next.slice(nextLead));
      const numbered = sibling && /^\d/.test(sibling[0]) && !/^0*1[.)]/.test(sibling[0]);
      if (numbered && nextLead === lead) throw refused(NEXT_ITEM);
    }
  } else {
    // With Track Changes off, a paragraph of one line indented by one to three spaces loses them
    // with the new syntax: they show nothing, and a change can't give them back.
    if (lead > 0) {
      if (inItem(reader, block.line, lead)) throw refused(INSIDE);
      if (
        tracked ||
        block.type !== 'p' ||
        // One line: the lines under it would be read against the new syntax's column.
        block.lines.length > 0 ||
        /\t/.test(text.slice(block.line, block.indent)) ||
        marksNear(reader, block.top, block.end)
      ) {
        throw refused(INDENTED);
      }
      outdented = true;
    }
    // A heading is one line: with Track Changes off its lines are joined, as the person would join
    // them. A tracked change can't give the line breaks back, and is a replacement of the block
    // (`trackedFormat`, format §3.12).
    if (isHeading(to) && block.lines.length > 0) {
      // A line that ends in a hard break's backslash reads otherwise once joined.
      const hard = block.lines.some((at) =>
        /(?:^|[^\\])(?:\\\\)*\\[ \t]*$/.test(
          text.slice(lineStart(text, at - 1), lineEnd(text, at - 1)),
        ),
      );
      if (tracked || hard) throw refused(ONE_LINE);
      joined = block.lines;
    }
    const after = nextLine(reader, block.end);
    if (isList(block.type) && subtreeEnd(reader, block) > block.end) throw refused(ON_ITS_OWN);
    // With Track Changes off, an item of a list at the left edge is taken out of its list to be a
    // heading, which starts a block of its own after any line (#1601), or a quote, after a blank
    // line (a quote line above would take it in): the items after it start a list again. Not a
    // number other than 1 after a quote, which would go on its text; nor a number other than 1 right
    // under a line that is no item, which is more of that line's text and no item at all.
    const above = isBodyStart(text, block.top) ? '' : lineAt(text, lineStart(text, block.top - 1));
    const outOfList =
      !tracked &&
      isList(block.type) &&
      // Nor where a line above it, with no blank line between, is indented as code is: after
      // indented code, a number other than 1 starts no list, and the items under it are more of
      // that text, which a heading among them would part (#1813 review).
      !indentedAbove(text, block.top) &&
      (isHeading(to) ||
        (to === 'p' && hasSibling(text, block)) ||
        (to === 'quote' && above.trim() === '')) &&
      !(
        numberedFromTwo(block.syntax) &&
        above.trim() !== '' &&
        !/^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(above)
      ) &&
      [after === undefined ? undefined : lineAt(text, after), before?.next].every(
        (line) =>
          line === undefined ||
          line.trim() === '' ||
          (/^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(line) &&
            !(to === 'quote' && /^ {0,3}(?!0*1[.)])\d{1,9}[.)]/.test(line))),
      );
    // A blank line, the start of the body, or a heading, a thematic break or a closing fence above
    // it, which take no lazy line (the same in every view).
    const stands = standsAfterBlank(text, block.top) || endsBlockAbove(text, block.top);
    // With Track Changes off, an item of a tight list taken out of it to be a paragraph (Body) gets
    // a blank line above it and one under it, where the line there has text: one apart from the item
    // above, which would read it as more of its text, and one from the item below, whose list starts
    // again. Each half of the list stays as tight as it was (#2082).
    if (outOfList && to === 'p') {
      blankAbove = above.trim() !== '';
      blankBelow = after !== undefined && !isBlank(text, after);
    }
    if (!outOfList) {
      if (!stands || (after !== undefined && !isBlank(text, after))) throw refused(ON_ITS_OWN);
      const blankOr = (line: string | undefined) => line === undefined || line.trim() === '';
      if (before && !((blankOr(before.previous) || before.ends) && blankOr(before.next))) {
        throw refused(ON_ITS_OWN);
      }
    }
  }
  const quoted = block.type === 'quote';
  const extent = { from: block.top, to: end };
  // With Track Changes off, a block whose text a pending change or a comment starts keeps the mark
  // where it is: the new syntax goes in front of its opener, and the carrier after the opener is
  // written as the new type has it (format §3.3): none in a heading, a blank line in a paragraph,
  // a line of `>` in a quote, and the column of the text in a list item.
  const led = block.leads?.length ? block.leads : undefined;
  const start = (onBoxLine = false): TextChange[] => {
    const [lead] = led ?? [];
    if (!led || !lead) return [];
    const eol = /\r?\n/.exec(text.slice(lead.from, lead.to))?.[0] ?? eolOf(text);
    const carrier = isHeading(to)
      ? ''
      : to === 'quote'
        ? `${eol}>${eol}> `
        : isList(to)
          ? eol + text.slice(block.line, block.indent) + ' '.repeat(columnOf(container))
          : eol + eol;
    return merged([
      {
        from: block.indent,
        to: block.prefix,
        insert: container + (isHeading(to) ? SYNTAX[to] : ''),
      },
      // On the box's line, the openers stand one after the other and the last has the carrier.
      ...led
        .map((range, i) => ({ ...range, insert: onBoxLine && i < led.length - 1 ? '' : carrier }))
        .filter(({ from, to, insert }) => text.slice(from, to) !== insert),
    ]);
  };
  const write = (open: string, close: string): TextChange[] => {
    const changes: TextChange[] = [];
    if (!led) {
      changes.push({
        from: outdented ? block.line : block.indent,
        to: block.prefix,
        insert: container,
      });
    }
    if (closing) changes.push({ ...closing, insert: '' });
    if (own) {
      changes.push({ from: own.segment.open.from, to: block.head, insert: '' });
    }
    if (!led) {
      changes.push({
        from: block.head,
        to: block.start,
        insert: open + (isHeading(to) ? SYNTAX[to] : ''),
      });
    }
    for (const at of block.lines) {
      if (joined.includes(at)) {
        // The line goes on the one above it after a space: the white space at the seam (a hard
        // break of two spaces among it) and a quote's `> ` go.
        const above = text.slice(lineStart(text, at - 1), lineEnd(text, at - 1));
        const kept = above.replace(/[ \t]+$/, '');
        const from = lineStart(text, at - 1) + kept.length;
        const lead = /^(?:> ?)?[ \t]*/.exec(text.slice(at, lineEnd(text, at)))?.[0].length ?? 0;
        changes.push({ from, to: at + lead, insert: ' ' });
        continue;
      }
      if (quoted && to !== 'quote') {
        changes.push({ from: at, to: at + (quoteMarkOf(text, at) ?? '> ').length, insert: '' });
      }
      if (!quoted && to === 'quote') changes.push({ from: at, to: at, insert: '> ' });
    }
    for (const at of moved ?? []) {
      changes.push(
        shift < 0
          ? { from: at, to: at - shift, insert: '' }
          : { from: at, to: at, insert: ' '.repeat(shift) },
      );
    }
    if (own?.segment.close) changes.push({ ...own.segment.close, insert: '' });
    const eol = eolOf(text);
    changes.push({ from: end, to: end, insert: close + (blankBelow ? eol : '') });
    if (blankAbove) changes.push({ from: block.line, to: block.line, insert: eol });
    return merged(changes.toSorted((a, b) => a.from - b.from || a.to - b.to));
  };
  if (own) {
    const { id } = own.mark;
    return {
      kind: 'edit',
      at: block.top,
      extent,
      id,
      kept: true,
      changes: write(`<!--fmt ${id} ${was}-->`, `<!--/${id}-->`),
    };
  }
  return {
    kind: 'mark',
    at: block.top,
    extent,
    write: (open, close) =>
      write(
        open.replace('{op}', moved ? `${was} was=column=${columnOf(block.syntax)}` : was),
        close,
      ),
    ...(block.leads
      ? {
          direct: {
            changes: start(),
            end,
            // A task under more openers than one (see `Step`).
            ...(to === 'task' && led && led.length > 1 ? { onBoxLine: start(true) } : {}),
          },
        }
      : {}),
  };
}

/**
 * Whether a list item has another item of its list right next to it: the nearest line above it, or
 * the line under its text, that starts an item at the left edge with the same marker (the bullet,
 * or the number's delimiter). An item alone in its list keeps the refusal for Body, as it was: a
 * paragraph right above a list item that can interrupt it needs no blank line, and a key that takes
 * a one-item list out writes it so (#2082).
 */
function hasSibling(text: string, block: Block): boolean {
  const kind = (line: string) => {
    const match = /^ {0,3}([-+*]|\d{1,9}([.)]))(?:[ \t]|$)/.exec(line);
    return match ? (match[2] ?? match[1]) : undefined;
  };
  const own = kind(lineAt(text, block.line));
  if (own === undefined) return false;
  // Above: past the lines of the item before, up to a blank line.
  for (let at = block.line; at > 0;) {
    const start = lineStart(text, at - 1);
    const line = lineAt(text, start);
    if (line.trim() === '') break;
    const above = kind(line);
    if (above !== undefined) {
      if (above === own) return true;
      break;
    }
    at = start;
  }
  // Below: the line after the item's last, past the whole of its line break (`\r\n` too).
  const next = text.indexOf('\n', lineEnd(text, block.end));
  return next !== -1 && kind(lineAt(text, next + 1)) === own;
}

/** The box of a task item on the line at `line`: where its mark goes is the character in it. */
function boxAt(text: string, line: number): number | undefined {
  // Past the quote markers: a box in a quote is the box of its item.
  const quoted = quoteLength(text, line);
  const match = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\]/.exec(
    lineAt(text, line).slice(quoted),
  );
  return match ? line + quoted + match[0].length - 2 : undefined;
}

function planCheck(
  reader: BlockReader,
  block: Block,
  checked: boolean,
  tracked: boolean,
): BlockPlan | undefined {
  const { text, parsed } = reader;
  if (block.type !== 'task') return undefined;
  const box = boxAt(text, block.line);
  if (box === undefined) return undefined;
  const now = text[box] ?? ' ';
  const end = lineEnd(text, block.line);
  const extent = { from: block.line, to: block.end };
  // The author's own box change goes when the box goes back.
  const mine = parsed.marks.find(
    (mark) =>
      mark.kind === 'fmt' &&
      mark.segments.some((segment) => segment.open.to === end && segment.close === undefined),
  );
  if (mine && tracked) {
    const [segment] = mine.segments;
    const ops = segment ? opsOf(mine, segment) : [];
    if (!segment || mine.entry.by !== reader.owner || !ops.every((op) => op.name === 'check')) {
      throw refused(OWN_FIRST);
    }
    if ((now === ' ') === !checked) return undefined;
    return {
      kind: 'edit',
      at: block.line,
      extent,
      id: mine.id,
      kept: false,
      changes: blockUndo(reader, segment, ops),
    };
  }
  if ((now === ' ') === !checked) return undefined;
  if (block.own) throw refused(OWN_FIRST);
  assertPlace(reader, end);
  // The first line ends in text: an opener there would lose its carrier.
  if (
    lineAt(text, block.line)
      .slice(box - block.line + 2)
      .replace(/<!--.*?-->/g, '')
      .trim() === ''
  ) {
    throw refused(AT_START);
  }
  const op = checked ? '+check' : now === 'X' ? '-check=X' : '-check';
  return {
    kind: 'mark',
    at: block.line,
    extent,
    write: (open) => [
      { from: box, to: box + 1, insert: checked ? 'x' : ' ' },
      ...(open === '' ? [] : [{ from: end, to: end, insert: open.replace('{op}', op) }]),
    ],
  };
}

/** Whether an item moved by `by` to the column `target` goes on a sublist of items numbered alike,
 * which it joins as one of its items, and not as text of an item above it: the nearest line above
 * it at or before that column is an item of the same delimiter at that column. */
function continuesSublist(
  reader: BlockReader,
  block: Block,
  by: 1 | -1,
  target: number,
  numbered: string,
): boolean {
  if (by !== 1) return false;
  const { text } = reader;
  for (let at = block.line; at > 0;) {
    at = lineStart(text, at - 1);
    const line = unquoted(text, at);
    if (line.trim() === '') continue;
    if (quoteDepth(text, at) !== quoteDepth(text, block.line)) return false;
    const indent = /^[ \t]*/.exec(line)?.[0].length ?? 0;
    if (indent > target) continue;
    const item = /^(\d{1,9})([.)])(?:[ \t]|$)/.exec(line.slice(indent));
    return indent === target && item?.[2] === numbered.slice(-1);
  }
  return false;
}

function planIndent(
  reader: BlockReader,
  block: Block,
  by: 1 | -1,
  tracked: boolean,
): BlockPlan | undefined {
  const { text } = reader;
  if (!isList(block.type)) throw refused(NOT_ITEM);
  // In a quote the indentation is what stands after the quote markers, line by line.
  const lead = block.indent - block.line - quoteLength(text, block.line);
  const depth = quoteDepth(text, block.line);
  const last = subtreeEnd(reader, block);
  const lines = [...block.lines, ...linesIn(reader, block.end, last)];
  const spaces = (at: number) => /^[ \t]*/.exec(unquoted(text, at))?.[0] ?? '';
  /** Where a line's own indentation starts, after its quote markers. */
  const inner = (at: number) => at + quoteLength(text, at);
  if ([block.line, ...lines].some((at) => spaces(at).includes('\t'))) throw refused(TABS);
  if (
    [block.line, ...lines].some((at) => {
      const quoted = quoteLength(text, at);
      return quoted > 0 && text[at + quoted - 1] === '>' && unquoted(text, at).trim() !== '';
    })
  ) {
    throw refused(QUOTE_TIGHT);
  }
  const { own } = block;
  // Your own new text starting an item in a quote is decided first: its markers' lines would need
  // the quote's markers too.
  if (block.ownText && depth > 0) throw refused(AT_START_OWN);
  if (own) {
    if (!tracked) throw refused(OWN_FIRST);
    if (!own.ops[0]?.value?.startsWith('indent=') || !isIndentOps(own.ops)) {
      throw refused(OWN_FIRST);
    }
  }
  // The item before it at its indentation, of the same list, or the item it is under.
  let target: number | undefined;
  let parentLine = block.line;
  const marker = (syntax: string) =>
    /^\d/.test(syntax) ? syntax.replace(/^\d+/, '').trim() : syntax.trim()[0];
  for (let at = block.line; at > 0;) {
    at = lineStart(text, at - 1);
    const line = unquoted(text, at);
    if (line.trim() === '') {
      if (quoteDepth(text, at) < depth) break;
      continue;
    }
    if (quoteDepth(text, at) !== depth) break;
    const indent = spaces(at).length;
    const item = ITEM.exec(line.slice(indent));
    if (by === 1) {
      if (indent > lead) continue;
      if (indent < lead || !item || marker(item[0]) !== marker(block.syntax)) break;
      target = indent + columnOf(item[0]);
      parentLine = at;
      break;
    }
    if (indent >= lead) continue;
    if (item) target = indent;
    break;
  }
  if (target === undefined) throw refused(by === 1 ? FIRST_ITEM : NO_PARENT);
  assertNoBreakPending(reader, block, last);
  // An ordered item that doesn't start at 1 can't interrupt a paragraph: right after the text of
  // the item it moves under or out of, it would be read as part of that text.
  const above = block.line > 0 ? lineStart(text, block.line - 1) : undefined;
  const numbered = /^\d+[.)]/.exec(block.syntax)?.[0];
  let renumber: string | undefined;
  if (
    numbered &&
    !/^0*1[.)]$/.test(numbered) &&
    above !== undefined &&
    unquoted(text, above).trim() !== ''
  ) {
    // Moving in under the item above, as the first of a new sublist, it is numbered 1 (rule 3); the
    // mark keeps the number it had. Outdenting, or with an item of the sublist above it, is
    // refused as before.
    const first =
      by === 1 &&
      !own &&
      !linesIn(reader, parentLine, block.line - 1).some((at) =>
        ITEM.test(unquoted(text, at).trimStart()),
      );
    if (first) renumber = /^\d{1,9}[.)] +/.exec(block.syntax)?.[0];
    else if (!continuesSublist(reader, block, by, target, numbered)) throw refused(NUMBERED_UNDER);
  }
  // Outdented, the item the lines under it end with, if none, is followed by its old sibling, which
  // is then its child: numbered otherwise than 1 right under the text, it would be read as text.
  if (by === -1) {
    const next = nextLine(reader, last);
    const after =
      next === undefined || quoteDepth(text, next) !== depth ? '' : unquoted(text, next);
    const sibling = /^(\d{1,9})[.)](?:[ \t]|$)/.exec(after.trimStart());
    if (
      sibling &&
      (/^[ \t]*/.exec(after)?.[0].length ?? 0) === lead &&
      !/^0*1$/.test(sibling[1]!) &&
      !lines.some((at) => {
        // An item of its own, not a numbered line right under text, which is text.
        const own = /^(\d{1,9})[.)](?:[ \t]|$)/.exec(unquoted(text, at).trimStart());
        if (!ITEM.test(unquoted(text, at).trimStart())) return false;
        if (!own || /^0*1$/.test(own[1]!)) return true;
        return at > 0 && unquoted(text, lineStart(text, at - 1)).trim() === '';
      })
    ) {
      throw refused(NUMBERED_CHILD);
    }
  }
  if (by === -1) {
    const next = nextLine(reader, last);
    if (next !== undefined && quoteDepth(text, next) === depth) {
      const after = unquoted(text, next);
      if ((/^[ \t]*/.exec(after)?.[0].length ?? 0) === lead && readsOtherwise(after)) {
        throw refused(EMPTIED_CHILD);
      }
    }
  }
  // Only a tracked change has a closer to place at the block's end. With Track Changes off the
  // indentation is all the edit writes, and a block whose last line Markdown reads otherwise with a
  // marker after it (a setext underline, `-` under the item's text) is indented as it is (#1566).
  if (tracked) assertPlace(reader, last);
  const delta = target - lead;
  if (delta < 0 && lines.some((at) => spaces(at).length < -delta)) throw refused(NO_ROOM);
  let n = lead;
  let id: string | undefined;
  /** What the mark says besides the indentation: the number that was. */
  const kept = own ? own.ops.slice(1).map((o) => o.source) : [];
  if (own) {
    n = Number(own.ops[0]?.value?.slice('indent='.length));
    id = own.mark.id;
    if (target === n && !block.ownText) {
      const changes = blockUndo(reader, own.segment, own.ops);
      return {
        kind: 'edit',
        at: block.line,
        extent: { from: block.top, to: last },
        id,
        kept: false,
        changes,
      };
    }
  }
  const write = (open: string, close: string): TextChange[] => {
    const changes: TextChange[] = [];
    // Back where it was, with your own new text starting it: the change's opener goes with its
    // carrier, and your text's opener stands after the item's syntax, its own carrier kept.
    const gone =
      own && block.ownText && open === ''
        ? { from: own.segment.open.from, to: own.segment.carrier?.to ?? own.segment.open.to }
        : undefined;
    for (const at of [block.line, ...lines]) {
      const from = inner(at);
      if (!gone || at <= gone.from || at > gone.to) {
        changes.push(
          delta > 0
            ? { from, to: from, insert: ' '.repeat(delta) }
            : { from, to: from - delta, insert: '' },
        );
      }
      if (at === block.line && gone) {
        changes.push({ ...gone, insert: '' });
      } else if (at === block.line && own && block.ownText) {
        // Your own new text stays where it starts, after the opener, which is written again in its
        // place, its carrier kept.
        changes.push({ from: own.segment.open.from, to: own.segment.open.to, insert: open });
      } else if (at === block.line) {
        if (own) changes.push({ from: own.segment.open.from, to: block.head, insert: '' });
        // In front of your own new text where it starts the item, as the change's opener stands
        // in front of it once your text is typed after the change (#1444).
        const first = block.ownText?.[0]?.segment;
        if (first && open !== '') {
          // On the item's line, alone, with your text's opener alone on the line under it at the
          // column of the item's text, as typing after the change writes them (format §3.3).
          const column = ' '.repeat(target + block.syntax.length);
          const eol = eolOf(text, reader.parsed.ledgerRange);
          changes.push({
            from: first.open.from,
            to: first.open.from,
            insert: `${open}${eol}${column}`,
          });
        } else changes.push({ from: block.head, to: block.head, insert: open });
        // The number of a first item of a sublist is 1.
        if (renumber !== undefined) {
          const digits = /^\d+/.exec(renumber)?.[0].length ?? 0;
          changes.push({ from: block.indent, to: block.indent + digits, insert: '1' });
        }
      }
    }
    if (own?.segment.close) changes.push({ ...own.segment.close, insert: '' });
    changes.push({ from: last, to: last, insert: close });
    return merged(changes.toSorted((a, b) => a.from - b.from || a.to - b.to));
  };
  const op = [
    `was=indent=${n}`,
    ...kept,
    ...(renumber === undefined ? [] : [`was=ol=${encodeValue(renumber)}`]),
  ].join(' ');
  const extent = { from: block.top, to: last };
  if (id !== undefined && target === n) {
    // Back where it was, with your own new text starting it: the change goes, the text stays.
    return { kind: 'edit', at: block.line, extent, id, kept: false, changes: write('', '') };
  }
  if (id !== undefined) {
    return {
      kind: 'edit',
      at: block.line,
      extent,
      id,
      kept: true,
      changes: write(`<!--fmt ${id} ${op}-->`, `<!--/${id}-->`),
    };
  }
  return {
    kind: 'mark',
    at: block.line,
    extent,
    write: (open, close) => write(open.replace('{op}', op), close),
  };
}

/** An alert, as a change of its type sees it. Positions are in the file. */
interface Alert {
  /** The start of its first line, the one with the type, and of the first line it takes, which is
   * the opener's of the author's own mark alone on the line before it. */
  line: number;
  top: number;
  /** The word between `[!` and `]`, as written, and where it is. */
  word: Range;
  written: string;
  /** What type it is. */
  type: string;
  /** The end of its last line, and the starts of its lines after the first. */
  end: number;
  lines: number[];
  /** The author's pending change of its type. */
  own?: { mark: MarkRange; segment: Segment; ops: ParsedFormatOp[]; was: CalloutWas };
}

/** Throws unless `type` is one that an alert can have. */
export function assertCalloutType(type: string): void {
  if (!CALLOUT_TYPE.test(type)) {
    throw new EditError(
      'An alert type can use lowercase letters, digits and hyphens.',
      'not-supported',
    );
  }
}

/**
 * The alert that the paragraph is in: the run of lines that start with `>` around it, whose first line
 * is a type in brackets (`[!NOTE]`, in any case), at the left edge. A quote in a list item or in
 * another quote, and a quote that starts with anything else, is no alert.
 *
 * @throws EditError where it is none.
 */
function alertAt(reader: BlockReader, paragraph: Range): Alert {
  const { text, parsed } = reader;
  const quoted = (at: number) => lineAt(text, at).startsWith('>');
  let line = lineStart(text, paragraph.from);
  if (!quoted(line)) throw refused(NOT_AN_ALERT);
  while (!isBodyStart(text, line)) {
    const above = lineStart(text, line - 1);
    if (!quoted(above)) break;
    line = above;
  }
  const lines: number[] = [];
  let last = line;
  for (let at = nextLine(reader, line); at !== undefined && quoted(at); at = nextLine(reader, at)) {
    lines.push(at);
    last = at;
  }
  const lead = /^>[ \t]?/.exec(lineAt(text, line))?.[0].length ?? 0;
  const found = ALERT_LINE.exec(lineAt(text, line).slice(lead));
  if (!found) throw refused(NOT_AN_ALERT);
  // `[!NOTE]more` is no alert to GitHub: the type ends at a space, or at the end of the line (the
  // markers of changes are no text).
  const after = lineAt(text, line)
    .slice(lead + found[0].length)
    .replace(/<!--.*?-->/g, '');
  if (after !== '' && !/^[+-]?(?:[ \t]|$)/.test(after)) throw refused(NOT_AN_ALERT);
  const written = found[1] ?? '';
  const from = line + lead + 2;
  const alert: Alert = {
    line,
    top: line,
    word: { from, to: from + written.length },
    written,
    type: typeOfWord(written),
    end: lineEnd(text, last),
    lines,
  };
  // A mark that starts the alert: the author's own change of its type, alone on the line before it,
  // and nobody else's.
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      if ((segment.carrier?.to ?? segment.open.to) !== line || segment.open.to > line) continue;
      const ops = mark.kind === 'fmt' ? opsOf(mark, segment) : [];
      const was =
        ops.length === 1 && ops[0]?.name === 'was' ? readCalloutWas(ops[0].value) : undefined;
      if (!was || mark.entry.by !== reader.owner) throw refused(AT_START);
      if (!segment.close || lineEnd(text, segment.content.to) !== alert.end)
        throw refused(OWN_FIRST);
      alert.top = lineStart(text, segment.open.from);
      alert.own = { mark, segment, ops, was };
    }
  }
  return alert;
}

/**
 * The plan of a change of an alert's type, or undefined where it has that type already. The mark is
 * the whole alert's: its opener alone on the line before it, with a blank line after, and its closer
 * at the end of the alert's last line, so that no line of the alert starts with a marker and the
 * alert reads as one in every renderer. Rejecting writes the old word back.
 *
 * @throws EditError where the block is no alert, or can't change type.
 */
function planCallout(
  reader: BlockReader,
  paragraph: Range,
  to: string,
  tracked: boolean,
): BlockPlan | undefined {
  const { text } = reader;
  const alert = alertAt(reader, paragraph);
  const { own } = alert;
  const extent = { from: alert.top, to: alert.end };
  if (own) {
    if (!tracked) throw refused(OWN_FIRST);
    if (own.was.type === to) {
      return {
        kind: 'edit',
        at: alert.top,
        extent,
        id: own.mark.id,
        kept: false,
        changes: calloutUndo(reader, own.segment, own.was),
      };
    }
  }
  if (to === alert.type) return undefined;
  const block: Block = {
    type: 'quote',
    line: alert.line,
    indent: alert.line,
    prefix: alert.line + 1,
    head: alert.line + 1,
    start: alert.line + 1,
    first: alert.line + 1,
    end: alert.end,
    lines: alert.lines,
    syntax: '> ',
    top: alert.top,
  };
  const after = nextLine(reader, alert.end);
  const stands = standsAfterBlank(text, alert.top) || endsBlockAbove(text, alert.top);
  if (!stands || (after !== undefined && !isBlank(text, after))) throw refused(ALERT_ON_ITS_OWN);
  // The same in the original text, with every pending change rejected.
  const before = linesBefore(reader, block);
  const blankOr = (line: string | undefined) => line === undefined || line.trim() === '';
  if (before && !((blankOr(before.previous) || before.ends) && blankOr(before.next))) {
    throw refused(ALERT_ON_ITS_OWN);
  }
  assertNoBreakPending(reader, block, alert.end);
  // Only a tracked change has a closer, which stands at the end of the alert's last line, where the
  // reasons are the line's, not the alert's: a fence, a rule, HTML or code. With Track Changes off
  // the word is all that changes (#1601, row `alert-end`).
  if (tracked) {
    try {
      assertPlace(reader, alert.end);
    } catch (error) {
      if (error instanceof EditError) throw refused(ALERT_END);
      throw error;
    }
  }
  const word = calloutWord(to);
  const replaced: TextChange = { ...alert.word, insert: word };
  if (own) {
    return {
      kind: 'edit',
      at: alert.top,
      extent,
      id: own.mark.id,
      kept: true,
      changes: [replaced],
    };
  }
  const was = calloutWas(alert.written, encodeValue);
  // The opener is alone on its line, with a blank line after it, in the file's line breaks.
  const eol = eolOf(text, reader.parsed.ledgerRange);
  return {
    kind: 'mark',
    at: alert.top,
    extent,
    write: (open, close) =>
      open === ''
        ? [replaced]
        : merged(
            [
              {
                from: alert.line,
                to: alert.line,
                insert: `${open.replace('{op}', was)}${eol}${eol}`,
              },
              replaced,
              { from: alert.end, to: alert.end, insert: close },
            ].toSorted((a, b) => a.from - b.from || a.to - b.to),
          ),
  };
}

/**
 * The changes that reject one segment of a change of an alert's type: its markers go, and the
 * type in the brackets is the word it was written with.
 *
 * @throws EditError when the alert no longer has a type in brackets on its first line.
 */
function calloutUndo(reader: FormatReader, segment: Segment, was: CalloutWas): TextChange[] {
  const { text } = reader;
  const head = segment.carrier?.to ?? segment.open.to;
  // The opener's line break, and its blank line, are the carrier; the alert starts there.
  if (!text.startsWith('>', head)) throw refused(ALERT_LOST);
  const lead = /^>[ \t]?/.exec(lineAt(text, head))?.[0].length ?? 0;
  const found = ALERT_LINE.exec(lineAt(text, head).slice(lead));
  if (!found) throw refused(ALERT_LOST);
  const from = head + lead + 2;
  const close = segment.close ?? { from: segment.content.to, to: segment.content.to };
  return merged(
    [
      { from: segment.open.from, to: head, insert: '' },
      { from, to: from + (found[1]?.length ?? 0), insert: was.word },
      { ...close, insert: '' },
    ].toSorted((a, b) => a.from - b.from || a.to - b.to),
  );
}

/** A callout of a pandoc file as a change of its type or its title sees it. */
interface FenceDiv {
  /** The start of the opening fence's line. */
  line: number;
  /** The attribute text, where it is in the file, and what it says. */
  attrs: Range;
  text: string;
  /** The end of the closing fence's line, and the start of the line after it. */
  end: number;
  after: number;
  /** The author's pending change of it. */
  own?: { mark: MarkRange; segment: Segment; was: string };
  /** The start of the first line it takes, with the opener of its own mark. */
  top: number;
}

/** The callout whose opening fence starts the paragraph, or undefined where the line is no fence. */
function fenceAt(reader: BlockReader, paragraph: Range, asked: Range): FenceDiv | undefined {
  const { text, parsed } = reader;
  // The line asked on, which is the fence's where text goes on from the line above it (no blank
  // line between them), and else the paragraph's first.
  let line = lineStart(text, asked.from);
  let found = readFenceLine(lineAt(text, line));
  if (!found || line < paragraph.from) {
    line = lineStart(text, paragraph.from);
    found = readFenceLine(lineAt(text, line));
  }
  if (!found) return undefined;
  const starts: number[] = [line];
  for (let at = nextLine(reader, line); at !== undefined; at = nextLine(reader, at))
    starts.push(at);
  const close = closeOfDiv(
    starts.map((at) => lineAt(text, at).replace(/\r$/, '')),
    0,
  );
  if (close === undefined) throw refused(NOT_AN_ALERT);
  const end = lineEnd(text, starts[close] ?? line);
  const lineBreak = text.indexOf('\n', end);
  const fence: FenceDiv = {
    line,
    top: line,
    attrs: { from: line + found.from, to: line + found.to },
    text: found.text,
    end,
    after: lineBreak === -1 ? text.length : lineBreak + 1,
  };
  // A mark that starts the callout: the author's own change of it, alone on the line before it.
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      if ((segment.carrier?.to ?? segment.open.to) !== line || segment.open.to > line) continue;
      const ops = mark.kind === 'fmt' ? opsOf(mark, segment) : [];
      const was =
        ops.length === 1 && ops[0]?.name === 'was' ? readFenceWas(ops[0].value) : undefined;
      if (was === undefined || mark.entry.by !== reader.owner) throw refused(AT_START);
      if (!segment.close || segment.close.from !== fence.after) throw refused(OWN_FIRST);
      fence.top = lineStart(text, segment.open.from);
      fence.own = { mark, segment, was };
    }
  }
  return fence;
}

/**
 * The plan of a change of a callout's type or title, or undefined where it has them already. The
 * mark is the whole div's: its opener alone on the line before the opening fence, with a blank line
 * after it, and its closer alone on the blank line after the closing fence, so that no marker is on a
 * `:::` line and every line of the div is as it was (§3.1, rule 9). The old attribute text is its
 * payload, and rejecting writes it back.
 *
 * @throws EditError where the callout can't stand on its own between blank lines.
 */
function planFence(
  reader: BlockReader,
  fence: FenceDiv,
  change: { type?: string; title?: string | null },
  tracked: boolean,
): BlockPlan | undefined {
  const { text } = reader;
  const { own } = fence;
  const next = rewriteFence(fence.text, change);
  const extent = { from: fence.top, to: fence.after };
  const replaced: TextChange = { ...fence.attrs, insert: next };
  if (own) {
    if (!tracked) throw refused(OWN_FIRST);
    if (next === own.was) {
      return {
        kind: 'edit',
        at: fence.top,
        extent,
        id: own.mark.id,
        kept: false,
        changes: fenceUndo(reader, own.segment, own.was),
      };
    }
    if (next === fence.text) return undefined;
    return {
      kind: 'edit',
      at: fence.top,
      extent,
      id: own.mark.id,
      kept: true,
      changes: [replaced],
    };
  }
  if (next === fence.text) return undefined;
  if (tracked) {
    const stands = standsAfterBlank(text, fence.top) || endsBlockAbove(text, fence.top);
    // The closer takes the blank line after the div, which must be there.
    if (!stands || fence.after <= fence.end || !isBlank(text, fence.after))
      throw refused(ALERT_ON_ITS_OWN);
    const block: Block = {
      type: 'p',
      line: fence.line,
      indent: fence.line,
      prefix: fence.line,
      head: fence.line,
      start: fence.line,
      first: fence.line,
      end: fence.end,
      lines: [],
      syntax: '',
      top: fence.top,
    };
    const before = linesBefore(reader, block);
    const blankOr = (line: string | undefined) => line === undefined || line.trim() === '';
    if (before && !(blankOr(before.previous) || before.ends)) throw refused(ALERT_ON_ITS_OWN);
  }
  const was = `was=fence=${encodeValue(fence.text)}`;
  const eol = eolOf(text, reader.parsed.ledgerRange);
  return {
    kind: 'mark',
    at: fence.top,
    extent,
    write: (open, close) =>
      open === ''
        ? [replaced]
        : [
            {
              from: fence.line,
              to: fence.line,
              insert: `${open.replace('{op}', was)}${eol}${eol}`,
            },
            replaced,
            { from: fence.after, to: fence.after, insert: close },
          ].toSorted((a, b) => a.from - b.from || a.to - b.to),
  };
}

/**
 * The changes that reject one segment of a change of a callout: its markers go, and the opening
 * fence has the attribute text it had.
 *
 * @throws EditError when the callout no longer has a fence with attributes on its first line.
 */
function fenceUndo(reader: FormatReader, segment: Segment, was: string): TextChange[] {
  const { text } = reader;
  const head = segment.carrier?.to ?? segment.open.to;
  const found = readFenceLine(lineAt(text, head));
  if (!found) throw refused(ALERT_LOST);
  const close = segment.close ?? { from: segment.content.to, to: segment.content.to };
  return merged(
    [
      { from: segment.open.from, to: head, insert: '' },
      { from: head + found.from, to: head + found.to, insert: was },
      { ...close, insert: '' },
    ].toSorted((a, b) => a.from - b.from || a.to - b.to),
  );
}

/** Whether an operation is one of a block format change. */
export const isBlockOp = (op: FormatOp): boolean =>
  op.kind === 'block' ||
  op.kind === 'callout' ||
  op.kind === 'callout-title' ||
  op.kind === 'check' ||
  op.kind === 'indent' ||
  op.kind === 'quote';

/**
 * What a block format change does to the block of `paragraph`: undefined where it has what is asked
 * already. An opener given to `write` has `{op}` where its operations go. `range` is the range of
 * the whole change.
 *
 * @throws EditError where the block can't be changed so.
 */
export function planBlock(
  reader: BlockReader,
  paragraph: Range,
  op: FormatOp,
  tracked: boolean,
  range: Range,
): BlockPlan | undefined {
  if (op.kind === 'callout' || op.kind === 'callout-title') {
    const fence = isPandoc() ? fenceAt(reader, paragraph, range) : undefined;
    if (fence) {
      const change = op.kind === 'callout' ? { type: op.type } : { title: op.title };
      return planFence(reader, fence, change, tracked);
    }
    if (op.kind === 'callout-title') throw refused(NOT_AN_ALERT);
    return planCallout(reader, paragraph, op.type, tracked);
  }
  let block: Block;
  try {
    block = readBlock(
      reader,
      paragraph,
      op.kind === 'indent' || op.kind === 'check',
      op.kind === 'indent' && tracked,
      tracked || op.kind !== 'block',
    );
  } catch (error) {
    // An item that is already of the type asked for changes in nothing, also where the marks that
    // start its text would keep its block from being read (#2026 review).
    const line = lineStart(reader.text, paragraph.from);
    if (op.kind === 'block' && isList(op.to) && containerAt(reader.text, line).type === op.to) {
      return undefined;
    }
    throw error;
  }
  switch (op.kind) {
    case 'block':
      return planType(reader, block, op.to, tracked, range);
    case 'check':
      return planCheck(reader, block, op.checked, tracked);
    case 'indent':
      return planIndent(reader, block, op.by, tracked);
    default:
      return undefined;
  }
}

/**
 * Whether rejecting this segment of a block format change takes away syntax that another opener
 * right after it (or after its carrier) takes its carrier from: that opener then starts the block's
 * line, unless the decision writes it alone on its line (§3.3).
 */
export function stackedUndo(
  text: string,
  segment: Segment,
  ops: readonly ParsedFormatOp[],
): boolean {
  const [op] = ops;
  if (!op || op.name === 'check' || op.value?.startsWith('indent=')) return false;
  return text.startsWith('<!--', segment.carrier?.to ?? segment.open.to);
}

/**
 * The changes that reject one segment of a block format change: its markers go, and the block gets
 * the syntax back that it had.
 *
 * @throws EditError when the block no longer has the syntax that rejecting takes away.
 */
export function blockUndo(
  reader: FormatReader,
  segment: Segment,
  ops: readonly ParsedFormatOp[],
  /** Another opener right after this one's is let be, for a decision that reads its result
   * (`stackedUndo`, #2563). */
  stacked = false,
): TextChange[] {
  const { text } = reader;
  const [op] = ops;
  if (!op) return [];
  const opener = segment.open;
  const line = lineStart(text, opener.from);
  if (op.name === 'check') {
    const box = boxAt(text, line);
    if (box === undefined) throw refused(LOST);
    const old = op.sign === '+' ? ' ' : (op.value ?? 'x');
    return [
      { from: box, to: box + 1, insert: old },
      { from: opener.from, to: opener.to, insert: '' },
    ];
  }
  const head = segment.carrier?.to ?? opener.to;
  // Another opener alone on its line after this one takes its carrier from the line's syntax, which
  // the old syntax would change: that change is decided first. An indentation taken back keeps the
  // syntax: the opener after it comes up to the item's line, its own carrier kept (#1444). A
  // decision lets it be where the file it writes has that opener alone on its line, before the
  // block, as a mark that starts a block is written (§3.3, #2563).
  if (!stacked && stackedUndo(text, segment, ops)) throw refused(STACKED);
  const end = segment.content.to;
  const close = segment.close ?? { from: end, to: end };
  // The lines of the block after the line its text starts on.
  const lines: number[] = [];
  for (let at = text.indexOf('\n', head); at !== -1 && at < end; at = text.indexOf('\n', at + 1)) {
    lines.push(at + 1);
  }
  const changes: TextChange[] = [];
  if (op.value?.startsWith('indent=')) {
    const n = Number(op.value.slice('indent='.length));
    const depth = quoteDepth(text, line);
    const spaces = (at: number) => /^ */.exec(unquoted(text, at))?.[0].length ?? 0;
    // Moved back, the item must still be an item: indented by four more than the text of the item
    // above it, or by four at the top level, it would be code.
    let room = 3;
    for (let at = line; at > 0;) {
      at = lineStart(text, at - 1);
      const above = unquoted(text, at);
      if (above.trim() === '') continue;
      if (quoteDepth(text, at) !== depth) break;
      const indent = spaces(at);
      if (indent >= n) continue;
      const item = ITEM.exec(above.slice(indent));
      if (item) room = indent + columnOf(item[0]) + 3;
      break;
    }
    if (n > room) throw refused(LOST);
    const lead = spaces(line);
    const delta = lead - n;
    for (const at of [line, ...lines]) {
      if (at !== line && unquoted(text, at).trim() === '') continue;
      const from = at + quoteLength(text, at);
      if (delta > 0 && !text.startsWith(' '.repeat(delta), from)) throw refused(LOST);
      changes.push(
        delta > 0
          ? { from, to: from + delta, insert: '' }
          : { from, to: from, insert: ' '.repeat(-delta) },
      );
    }
    // The number the item had, where indenting made it the first of a sublist (rule 3).
    const number = ops[1]?.value?.slice('ol='.length);
    if (number !== undefined) {
      const was = /^(\d{1,9})([.)] +)$/.exec(number);
      const marker = line + quoteLength(text, line) + lead;
      const now = /^(\d{1,9})([.)] +)/.exec(text.slice(marker, opener.from));
      if (!was || !now || now[2] !== was[2]) throw refused(LOST);
      changes.push({ from: marker, to: marker + now[1]!.length, insert: was[1]! });
    }
    changes.push({ from: opener.from, to: head, insert: '' }, { ...close, insert: '' });
    return merged(changes.toSorted((a, b) => a.from - b.from || a.to - b.to));
  }
  const alert = readCalloutWas(op.value);
  if (alert) return calloutUndo(reader, segment, alert);
  const fence = readFenceWas(op.value);
  if (fence !== undefined) return fenceUndo(reader, segment, fence);
  const read = readWas(op.value);
  if (!read) throw refused(LOST);
  const was = { type: read.type, syntax: read.syntax ?? SYNTAX[read.type] };
  const raw = text.slice(line, opener.from);
  // A block change stands where a mark that starts the block does, after the container's syntax.
  if (!CONTAINER_PREFIX.test(raw.replace(/<!--.*?-->/g, ''))) throw refused(LOST);
  const lead = /^[ \t]*/.exec(raw)?.[0].length ?? 0;
  const rest = raw.slice(lead);
  const container = /^>[ \t]?/.exec(rest)?.[0] ?? ITEM.exec(rest)?.[0] ?? '';
  const quoted = container.startsWith('>');
  const heading =
    container === '' ? (HEADING.exec(text.slice(head, lineEnd(text, head)))?.[0] ?? '') : '';
  changes.push({
    from: line + lead,
    to: line + lead + container.length,
    insert: isContainer(was.type) ? was.syntax : '',
  });
  changes.push({ from: opener.from, to: head, insert: '' });
  changes.push({
    from: head,
    to: head + heading.length,
    insert: isHeading(was.type) ? was.syntax : '',
  });
  for (const at of lines) {
    if (quoted) {
      if (!text.startsWith('> ', at)) throw refused(LOST);
      changes.push({ from: at, to: at + 2, insert: was.type === 'quote' ? '> ' : '' });
    } else if (was.type === 'quote') changes.push({ from: at, to: at, insert: '> ' });
  }
  // The lines that moved with the item's text move back, by as many columns as its marker had
  // fewer (`was=column=N`).
  if (isColumnOps(ops)) {
    const n = Number(ops[1]?.value?.slice('column='.length));
    const shift = columnOf(container) - n;
    if (!isList(was.type) || columnOf(was.syntax) !== n || (olderColumnUndo && shift < 0))
      throw refused(LOST);
    for (const at of lines) {
      if (isBlank(text, at)) continue;
      // A narrower marker moved them out: they move back in (#2477). A line short of the narrow
      // marker's text (typed after the change, at the item's end) never moved, and stays.
      if (shift < 0) {
        if (columnsOf(text.slice(at, lineEnd(text, at))) < columnOf(container)) continue;
        changes.push({ from: at, to: at, insert: ' '.repeat(-shift) });
        continue;
      }
      if (!text.startsWith(' '.repeat(shift), at)) throw refused(LOST);
      changes.push({ from: at, to: at + shift, insert: '' });
    }
  }
  changes.push({ ...close, insert: '' });
  return merged(changes.toSorted((a, b) => a.from - b.from || a.to - b.to));
}

/**
 * What a format change did, as what a person would ask for to make it again: the operations of all
 * its segments, each once, turned forward, as `+bold` is bold on and `was=p` is the type its block
 * has now. For views, which name a change by them. Operations it can't read are left out.
 */
export function formatChange(parsed: Parsed, mark: MarkRange): FormatOp[] {
  if (mark.kind !== 'fmt') return [];
  // An alignment change of a table is named by the columns it changed (format §3.7).
  const first = mark.segments[0];
  if (first && isAlignOps(opsOf(mark, first)))
    return [{ kind: 'align', columns: alignChange(parsed, mark) }];
  const seen = new Set<string>();
  const done: FormatOp[] = [];
  for (const segment of mark.segments) {
    for (const op of segmentChange(parsed.text, mark, segment)) {
      const key = JSON.stringify(op);
      if (seen.has(key)) continue;
      seen.add(key);
      done.push(op);
    }
  }
  return done;
}

/** What one segment of a format change did, as `formatChange` gives it. */
function segmentChange(text: string, mark: MarkRange, segment: Segment): FormatOp[] {
  const done: FormatOp[] = [];
  for (const op of opsOf(mark, segment)) {
    if (isInlineFormat(op.name) && op.sign !== '') {
      done.push({ kind: 'inline', format: op.name, on: op.sign === '+' });
    } else if (op.name === 'link') {
      done.push({ kind: 'link', url: op.sign === '-' ? null : '' });
    } else if (op.name === 'check' && op.sign !== '') {
      done.push({ kind: 'check', checked: op.sign === '+' });
    } else if (op.name === 'was' && op.value?.startsWith('indent=')) {
      const line = lineStart(text, segment.open.from);
      const lead = /^ */.exec(unquoted(text, line))?.[0].length ?? 0;
      const was = Number(op.value.slice('indent='.length));
      if (lead !== was) done.push({ kind: 'indent', by: lead > was ? 1 : -1 });
    } else if (op.name === 'was' && readFenceWas(op.value) !== undefined) {
      // What the fence has now, against what it had: the type, and the title.
      const old = readFenceLine(`::: ${readFenceWas(op.value)}`);
      const head = segment.carrier?.to ?? segment.open.to;
      const now = readFenceLine(lineAt(text, head));
      if (old && now) {
        if (old.type !== now.type) done.push({ kind: 'callout', type: now.type });
        if (titleOf(old.text) !== titleOf(now.text)) {
          done.push({ kind: 'callout-title', title: titleOf(now.text) });
        }
      }
    } else if (op.name === 'was' && readCalloutWas(op.value)) {
      // The type the alert has now, on the line the mark's carrier ends at.
      const head = segment.carrier?.to ?? segment.open.to;
      const lead = /^>[ \t]?/.exec(lineAt(text, head))?.[0].length ?? 0;
      const word = ALERT_LINE.exec(lineAt(text, head).slice(lead))?.[1];
      if (word !== undefined) done.push({ kind: 'callout', type: typeOfWord(word) });
    } else if (op.name === 'was' && readWas(op.value)) {
      // The number an indented item had says no change of type.
      if (isIndentOps(opsOf(mark, segment)) && op.value?.startsWith('ol=')) continue;
      done.push({ kind: 'block', to: typeAt(text, segment) });
    }
  }
  return done;
}

/** The type of the block that a block format change's segment starts, as it stands now. */
function typeAt(text: string, segment: Segment): BlockType {
  const line = lineStart(text, segment.open.from);
  const { type } = containerAt(text, line);
  if (type !== 'p') return type;
  const head = segment.carrier?.to ?? segment.open.to;
  const heading = HEADING.exec(text.slice(head, lineEnd(text, head)))?.[0];
  return heading === undefined ? 'p' : (`h${heading.trimEnd().length}` as BlockType);
}
