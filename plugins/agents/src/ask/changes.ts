// The changes an Ask's agent suggested (#1593): what its edit added to the document, as the bubble
// lists them and the chat keeps them. Each is a tracked change in the agent's name, by its mark's
// id, which Accept and Reject decide and Show goes to, with the words it takes out and the words
// that take their place, for a card to show.

import { parse } from '@redlines/format';

/** One suggested change of an Ask's agent. */
export interface AskChange {
  /** The id of its mark in the file. */
  id: string;
  /** Words put in, words taken out, or the one in place of the other. */
  kind: 'insert' | 'delete' | 'replace';
  /** The words it takes out, or ''. */
  old: string;
  /** The words it puts in, or ''. */
  new: string;
}

/**
 * The changes `after` has that `before` has not, by `handle`: what an edit of the agent added.
 * Both are the text of the file, `before` as the agent's tool read it and `after` as it worked it
 * out. A mark that was there, another author's, and a mark that is no change of words (a
 * comment, a highlight, a format) are left out.
 */
export function addedChanges(before: string, after: string, handle: string): AskChange[] {
  const had = new Set(parse(before).marks.map((mark) => mark.id));
  const parsed = parse(after);
  return parsed.marks.flatMap((mark): AskChange[] => {
    if (had.has(mark.id) || mark.entry.by !== handle) return [];
    const now = mark.segments
      .map(({ content }) => parsed.text.slice(content.from, content.to))
      .join('');
    if (mark.kind === 'ins') return [{ id: mark.id, kind: 'insert', old: '', new: now }];
    if (mark.kind === 'del')
      return [{ id: mark.id, kind: 'delete', old: mark.payload ?? '', new: '' }];
    if (mark.kind === 'sub') {
      return [{ id: mark.id, kind: 'replace', old: mark.payload ?? '', new: now }];
    }
    return [];
  });
}
