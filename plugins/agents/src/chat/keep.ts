// Keep in Document (#1592): a chat is private, in the app's data, until the person keeps part of it.
// A keep writes an ordinary comment thread (the person's message first, then each agent's reply by
// its handle), on the passage the chat was about or at the top of the document, so that it is read
// by everyone and every agent as any comment is. It needs no format of its own. A chat is never
// kept without the person's yes: the panel asks each time, and says plainly where a kept chat goes.

import type { Author, Editor } from '@redlines/editor';
import { frontMatterEnd } from '@redlines/format';
import { keepAsComment } from '../ask/actions.ts';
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
  /** Whether `about` is in the document now (the thread goes there), else at the top. */
  placed(about: string | undefined): 'passage' | 'top';
  /** Writes the thread; throws an EditError, whose message is the reason, when it can't. */
  keep(turns: readonly AskTurn[], about: string | undefined): void;
}

interface KeeperOptions {
  editor: () => Editor;
  author: Author;
  /** Shows the thread that was made, as the margin does. */
  showThread?: (thread: string) => boolean;
}

/** The keeper of the document the editor shows. */
export function documentKeeper(options: KeeperOptions): ChatKeeper {
  const where = (about: string | undefined) => {
    const text = options.editor().view.state.doc.toString();
    const found = about === undefined ? null : quoteFinder(text)(about);
    if (found) return { range: found, place: 'passage' as const };
    // At the top of the body, after the front matter, where a comment can stand.
    const front = frontMatterEnd(text);
    const next = front < 0 ? 0 : text.indexOf('\n', front) + 1;
    const at = front < 0 ? 0 : next === 0 ? text.length : next;
    return { range: { from: at, to: at }, place: 'top' as const };
  };
  return {
    placed: (about) => where(about).place,
    keep(turns, about) {
      const { range } = where(about);
      const thread = keepAsComment(options.editor(), { range, turns, author: options.author });
      options.showThread?.(thread);
    },
  };
}
