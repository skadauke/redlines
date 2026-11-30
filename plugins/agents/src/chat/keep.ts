// Keep in Document (#1592): a chat is private, in the app's data, until the person keeps part of it.
// A keep writes an ordinary comment thread (the person's message first, then each agent's reply by
// its handle), on the passage the chat was about or at the top of the document, so that it is read
// by everyone and every agent as any comment is. It needs no format of its own. A chat is never
// kept without the person's yes: the panel asks each time, and says plainly where a kept chat goes.

import type { Author, Editor } from '@redlines/editor';
import { frontMatterEnd } from '@redlines/format';
import { canAnchor, keepAsComment } from '../ask/actions.ts';
import { quoteFinder } from '../ask/answer.ts';
import type { AskTurn } from '../ask/session.ts';

/** The most messages a keep holds: the ledger is for merges, and a chat can be long. */
export const KEEP_TURNS = 20;
/** The most text a keep holds, in bytes, of the questions and answers together. */
export const KEEP_BYTES = 20 * 1024;

/** What is kept of a chat: one answer with its question, or the whole exchange of the conversation. */
export type KeepScope = 'answer' | 'exchange';

/** What a keep would hold. */
export interface KeepPlan {
  /** The turns the thread is made of, oldest first. */
  turns: AskTurn[];
  /** The passage they are about, as the chat recorded it, if any turn has one. */
  about?: string;
  /** How many answered turns the exchange has, of which `turns` are the newest that fit. */
  of: number;
}

const bytes = (text: string) => new TextEncoder().encode(text).length;
const size = (turn: AskTurn) => bytes(turn.question) + bytes(turn.answer);

/**
 * What keeping `turn` (its answer), or the whole exchange `all` of its conversation, would hold. An
 * exchange over the caps keeps the newest turns that fit: the last `KEEP_TURNS`, and as many of those
 * as come within `KEEP_BYTES`, and always at least the newest one. A turn that ended without an answer
 * (stopped, failed) is never kept.
 */
export function planKeep(turn: AskTurn, all: readonly AskTurn[], scope: KeepScope): KeepPlan {
  if (scope === 'answer') {
    return { turns: [turn], ...(turn.about === undefined ? {} : { about: turn.about }), of: 1 };
  }
  const answered = all.filter((each) => each.ended === undefined);
  const kept: AskTurn[] = [];
  let total = 0;
  for (const each of answered.slice(-KEEP_TURNS).reverse()) {
    total += size(each);
    if (total > KEEP_BYTES && kept.length > 0) break;
    kept.unshift(each);
  }
  const about = kept.find((each) => each.about !== undefined)?.about;
  return { turns: kept, ...(about === undefined ? {} : { about }), of: answered.length };
}

/** What the document does with a keep: where it would go now, and the keep itself. */
export interface ChatKeeper {
  /**
   * Where the thread would go now: on `about` when it is in the document, else at the top of the
   * body (its first line a comment can stand on), or nowhere when no line of the document can hold one.
   */
  placed(about: string | undefined): 'passage' | 'top' | 'none';
  /** Writes the thread; throws an EditError, whose message is the reason, when it can't. */
  keep(turns: readonly AskTurn[], about: string | undefined): void;
}

interface KeeperOptions {
  editor: () => Editor;
  author: Author;
  /** Shows the thread that was made, as the margin does. */
  showThread?: (thread: string) => boolean;
}

/** The lines at the top of the body a comment is tried on, before the end of the document. */
const TOP_LINES = 40;

/** The keeper of the document the editor shows. */
export function documentKeeper(options: KeeperOptions): ChatKeeper {
  const where = (about: string | undefined) => {
    const editor = options.editor();
    const text = editor.view.state.doc.toString();
    const found = about === undefined ? null : quoteFinder(text)(about);
    if (found && canAnchor(editor, found, options.author)) {
      return { range: found, place: 'passage' as const };
    }
    // The top of the body: after the front matter, on the first line a comment can stand on (a
    // code fence, a table, a rule or indented code can't hold one), and at the end as the last try.
    const front = frontMatterEnd(text);
    let at = front < 0 ? 0 : text.indexOf('\n', front) + 1 || text.length;
    for (let line = 0; line < TOP_LINES && at < text.length; line++) {
      if (canAnchor(editor, { from: at, to: at }, options.author)) {
        return { range: { from: at, to: at }, place: 'top' as const };
      }
      const next = text.indexOf('\n', at) + 1;
      if (next === 0) break;
      at = next;
    }
    const end = { from: text.length, to: text.length };
    return canAnchor(editor, end, options.author)
      ? { range: end, place: 'top' as const }
      : { range: end, place: 'none' as const };
  };
  return {
    placed: (about) => where(about).place,
    keep(turns, about) {
      const { range, place } = where(about);
      // The card offers nothing to keep when there is no place; a keep that asks anyway writes nothing.
      if (place === 'none') return;
      const thread = keepAsComment(options.editor(), {
        range,
        turns,
        author: options.author,
        whole: true,
      });
      options.showThread?.(thread);
    },
  };
}
