// What a refusal or a "Make edit?" question in the dev log says of where it happened (#1388): the
// source of the blocks around the selection, up to about 2,000 characters before and after it, with
// the marks in them and their ledger entries and threads, and enough besides (the selection,
// Track Changes, the view, the last keys and commands, the document's hash) to make the same edit
// again in a test. Dev and test builds only: a release build keeps no log (dev-log.ts).

import { parse, serializeLedger, type MarkEntry, type Thread } from '@redlines/format';

/** How far around the selection the text reaches, at most, in characters. */
export const AROUND_REACH = 2000;

/** The selection, as offsets into the source. */
interface Selection {
  anchor: number;
  head: number;
}

export interface TextAround {
  /** Where the text starts and ends, as offsets into the source. */
  from: number;
  to: number;
  text: string;
  /** The selection as offsets into `text`. */
  selection: Selection;
  /** The marks with a segment in the text, by id: their kind and their ledger entry. */
  marks: Record<string, { kind: string; entry: MarkEntry }>;
  /** The threads of those marks. */
  comments: Thread[];
  /**
   * The file's ledger cut to those marks and threads, with every person: what `text` needs, put
   * after it (`replayText`), to read as it did in the file.
   */
  ledger: string | null;
}

/**
 * The text of an entry as a file of its own: `text`, then its ledger after a blank line, which is
 * what a test opens to make the same edit again (dev-log-replay.test.ts).
 */
export function replayText(around: Pick<TextAround, 'text' | 'ledger'>): string {
  if (around.ledger === null) return around.text;
  const text = around.text.endsWith('\n') ? around.text : `${around.text}\n`;
  return `${text}\n${around.ledger}\n`;
}

/**
 * The start of the block that holds `at`: just after the last blank line between `least` and it,
 * or else the start of its line, never before `least`.
 */
function blockStart(source: string, at: number, least: number): number {
  const gap = source.lastIndexOf('\n\n', at - 1);
  if (gap >= least) return gap + 2;
  const line = source.lastIndexOf('\n', at - 1);
  return Math.max(least, line + 1);
}

/** The end of the block that holds `at`: the first blank line between it and `most`, or else
 * the end of its line, never after `most`. */
function blockEnd(source: string, at: number, most: number): number {
  const gap = source.indexOf('\n\n', at);
  if (gap !== -1 && gap <= most) return gap + 1;
  const line = source.indexOf('\n', at);
  return Math.min(most, line === -1 ? source.length : line + 1);
}

/**
 * The source around the selection: from the start of a block about `reach` characters before it to
 * the end of a block about `reach` after it (whole blocks, where they fit in the reach), never into
 * the ledger at the end of the file, with the marks in it and their entries.
 */
export function textAround(
  source: string,
  selection: Selection,
  reach: number = AROUND_REACH,
): TextAround {
  const parsed = parse(source);
  const end = parsed.ledgerRange?.from ?? source.length;
  const low = Math.min(selection.anchor, selection.head, end);
  const high = Math.min(Math.max(selection.anchor, selection.head), end);
  const least = Math.max(0, low - reach);
  const most = Math.min(end, high + reach);
  // The block that starts nearest past `least`, and the one that ends nearest before `most`: the
  // reach is kept to, with whole blocks wherever a blank line gives one.
  const gapAfter = source.indexOf('\n\n', least);
  const from =
    least === 0
      ? 0
      : gapAfter !== -1 && gapAfter + 2 <= low
        ? gapAfter + 2
        : blockStart(source, low, least);
  const gapBefore = source.lastIndexOf('\n\n', most - 1);
  const to = most === end ? end : gapBefore >= high ? gapBefore + 1 : blockEnd(source, high, most);
  const marks: TextAround['marks'] = {};
  for (const mark of parsed.marks) {
    const inside = mark.segments.some(
      (segment) => segment.open.from < to && (segment.close ?? segment.content).to > from,
    );
    if (inside) marks[mark.id] = { kind: mark.kind, entry: mark.entry };
  }
  const comments = parsed.ledger.comments.filter(
    (thread) => thread.id in marks || (thread.about !== undefined && thread.about in marks),
  );
  const ledger =
    parsed.ledgerRange === null
      ? null
      : serializeLedger({
          ...parsed.ledger,
          marks: Object.fromEntries(
            Object.entries(parsed.ledger.marks).filter(([id]) => id in marks),
          ),
          comments,
        });
  return {
    from,
    to,
    text: source.slice(from, to),
    selection: { anchor: selection.anchor - from, head: selection.head - from },
    marks,
    comments,
    ledger,
  };
}
