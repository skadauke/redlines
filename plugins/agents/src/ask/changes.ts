// The changes an Ask's agent suggested (#1593): what its edit added to the document, as the bubble lists
// them and the chat keeps them. Each is a suggestion in the agent's name, which Accept and Reject
// decide and Show goes to, by its marks' ids, with the words it takes out and the words that take
// their place, for a card to show. An edit that is several marks (a replacement across a paragraph
// break is a mark for each part and the break) is one change, as it is one suggestion in the file
// (format §6): a person reads and decides its marks as one.

import { parse, plainPayload, suggestions } from '@redlines/format';

/** One suggested change of an Ask's agent. */
export interface AskChange {
  /** The ids of its marks in the file, in the order of the text: the suggestion, decided as one. */
  ids: readonly string[];
  /**
   * Words put in, words taken out, or the one in place of the other; `other` is a change with no
   * words of its own, such as the break between two paragraphs.
   */
  kind: 'insert' | 'delete' | 'replace' | 'other';
  /** The words it takes out, or ''. */
  old: string;
  /** The words it puts in, or ''. */
  new: string;
  /**
   * What the person did with it, once the chat has seen it decided: the chat keeps it, since the
   * marks are gone from the text by then.
   */
  state?: 'accepted' | 'rejected';
}

/** The most characters of words a change keeps, which a card shows cut, and the chat saves. */
const WORDS_KEPT = 1000;

const cut = (words: string): string =>
  words.length > WORDS_KEPT ? `${words.slice(0, WORDS_KEPT - 1).trimEnd()}…` : words;

/**
 * The changes `after` has that `before` has not, by `handle`: what an edit of the agent added.
 * Both are the text of the file, `before` as the agent's tool read it and `after` as it worked it
 * out. A mark that was there, another author's, and a mark that is no change (a comment, a
 * highlight) are left out.
 */
export function addedChanges(before: string, after: string, handle: string): AskChange[] {
  const had = new Set(parse(before).marks.map((mark) => mark.id));
  const parsed = parse(after);
  const added = parsed.marks.filter(
    (mark) =>
      !had.has(mark.id) && mark.entry.by === handle && mark.kind !== 'cmt' && mark.kind !== 'hl',
  );
  return suggestions(added).map((marks): AskChange => {
    let old = '';
    let now = '';
    for (const mark of marks) {
      const words = mark.segments
        .map(({ content }) => parsed.text.slice(content.from, content.to))
        .join('');
      if (mark.kind === 'ins') now += words;
      else if (mark.kind === 'del') old += plainPayload(mark.payload ?? '');
      else if (mark.kind === 'sub') {
        old += plainPayload(mark.payload ?? '');
        now += words;
      }
    }
    const kind = old && now ? 'replace' : now ? 'insert' : old ? 'delete' : 'other';
    return { ids: marks.map(({ id }) => id), kind, old: cut(old), new: cut(now) };
  });
}
