// A chat's history (#1194): what the app keeps of a document's conversation, as text, in the app's
// own data and never in the Markdown file (design §8.7). The page reads and writes it through a
// `ChatStore`, which the host fills (a folder of the app's, or memory in a plain browser tab).

import type { AskChange, AskTurn } from '../ask/session.ts';

/** The most turns a record keeps: the oldest go first, so that a record never grows without end. */
export const TURNS_KEPT = 500;

/** A chat whose document can't be found: its path holds no file (#1592). */
export interface MovedChat {
  /** The path its document had, which it is kept under. */
  key: string;
  text: string;
  /** When it was last written, in ms since 1970. */
  modified: number;
}

/** Where chats are kept, by the key of the document they are about (its path). */
export interface ChatStore {
  /**
   * What was kept for `key`, or null: by the path, else, in the app, by the identity of the file
   * that is at the path now, when its chat's own path holds no such file (a rename or a move in
   * Finder, #1592), in which case the chat has been moved to `key`.
   */
  read(key: string): Promise<string | null>;
  /** The document at `key` was opened or saved: what is kept of its file's identity is renewed. */
  touch(key: string): Promise<void>;
  /** The chats whose document can't be found, newest first. */
  moved(): Promise<MovedChat[]>;
  write(key: string, text: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** The document of `from` is now `to`: its chat goes with it. */
  move(from: string, to: string): Promise<void>;
}

/**
 * One conversation of a document (#1592): an Ask, with the follow-ups it was given, or a chat the
 * person started with New Chat. The list shows it by its title, the agent and the time.
 */
export interface Conversation {
  id: string;
  /** What the person called it; '' until they do, and then its first question names it. */
  title: string;
  /** The agent picked for this conversation, by id, if the person picked one. */
  agent?: string;
  /** The model picked for it, as the agent lists it. */
  model?: string;
  turns: AskTurn[];
  /** When it was made and when its newest turn was, in ms since 1970. */
  created: number;
  updated: number;
}

/** A document's chats as they are kept: its conversations, the newest first once listed. */
export interface ChatRecord {
  version: 2;
  conversations: Conversation[];
}

/** The most conversations a record keeps: the least recently used go first. */
export const CONVERSATIONS_KEPT = 200;

/** The longest a title is shown, in characters. */
const TITLE_LONGEST = 60;

/** A new conversation, with the turns it starts with. */
export function newConversation(now: number, turns: AskTurn[] = [], id = newId()): Conversation {
  const first = turns[0]?.at ?? now;
  const last = turns.at(-1)?.at ?? now;
  return { id, title: '', turns, created: first, updated: last };
}

let counter = 0;
/** An id for a conversation: unique in this page, and in others by the time. */
export function newId(): string {
  return `${Date.now().toString(36)}-${(counter++).toString(36)}`;
}

/** What the list calls a conversation: its name, else its first question, cut for a row. */
export function conversationTitle(conversation: Conversation): string {
  const named = conversation.title.replace(/\s+/g, ' ').trim();
  if (named !== '') return named;
  const first =
    conversation.turns.find((turn) => turn.ended === undefined) ?? conversation.turns[0];
  if (!first) return 'New chat';
  const asked = first.question.replace(/\s+/g, ' ').trim();
  // An empty first question means "explain this", and the passage it was about names it.
  const flat =
    asked !== ''
      ? asked
      : first.about !== undefined
        ? `Explain \u201c${first.about.replace(/\s+/g, ' ').trim()}\u201d`
        : 'Explain this';
  // Cut by code points, so that an emoji or another pair is never split in half.
  const points = Array.from(flat);
  return points.length > TITLE_LONGEST
    ? `${points
        .slice(0, TITLE_LONGEST - 1)
        .join('')
        .trimEnd()}\u2026`
    : flat;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * When a conversation was last at, for its row: "Today 9:41 PM", "Yesterday", "Fri, Nov 27" for the
 * days of the last week, "Nov 22" after that and, in another year, "Dec 31, 2025".
 */
export function whenOf(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const today = new Date(now);
  const days = Math.round(
    (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
      Date.UTC(at.getFullYear(), at.getMonth(), at.getDate())) /
      86_400_000,
  );
  if (days === 0) {
    return `Today ${at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  }
  if (days === 1) return 'Yesterday';
  const date = `${MONTHS[at.getMonth()]} ${at.getDate()}`;
  if (days > 1 && days < 7) return `${DAYS[at.getDay()]}, ${date}`;
  return at.getFullYear() === today.getFullYear() ? date : `${date}, ${at.getFullYear()}`;
}

const EMPTY_RECORD: ChatRecord = { version: 2, conversations: [] };

const isRecordOf = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A change of a turn (#1593), or null for what is none. */
function changeOf(value: unknown): AskChange | null {
  if (!isRecordOf(value)) return null;
  const { ids, kind, old, new: now, state } = value;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string')) {
    return null;
  }
  if (kind !== 'insert' && kind !== 'delete' && kind !== 'replace' && kind !== 'other') return null;
  if (typeof old !== 'string' || typeof now !== 'string') return null;
  return {
    ids,
    kind,
    old,
    new: now,
    ...(state === 'accepted' || state === 'rejected' ? { state } : {}),
  };
}

function turnOf(value: unknown): AskTurn | null {
  if (!isRecordOf(value)) return null;
  const { question, answer, agent, web, at, model, about, ended, next, id, changes, conversation } =
    value;
  if (typeof question !== 'string' || typeof answer !== 'string' || !isRecordOf(agent)) return null;
  if (typeof agent['id'] !== 'string' || typeof agent['name'] !== 'string') return null;
  return {
    question,
    answer,
    agent: { id: agent['id'], name: agent['name'] },
    ...(web === true ? { web: true as const } : {}),
    ...(typeof at === 'number' && Number.isFinite(at) ? { at } : {}),
    ...(typeof model === 'string' ? { model } : {}),
    ...(typeof about === 'string' ? { about } : {}),
    ...(ended === 'stopped' || ended === 'failed' ? { ended } : {}),
    ...(typeof next === 'string' ? { next } : {}),
    ...(typeof id === 'string' ? { id } : {}),
    ...(typeof conversation === 'string' ? { conversation } : {}),
    ...(Array.isArray(changes) && changes.length > 0 ? changesOfList(changes) : {}),
  };
}

/** The changes in `list` that are changes: a turn with none keeps none (an empty list is not kept). */
function changesOfList(list: unknown[]): { changes?: AskChange[] } {
  const found = list.map(changeOf).filter((change): change is AskChange => change !== null);
  return found.length > 0 ? { changes: found } : {};
}

/** A conversation in a version 2 record, or null for what is none. */
function conversationOf(value: unknown): Conversation | null {
  if (!isRecordOf(value)) return null;
  const { id, title, agent, model, turns, created, updated } = value;
  if (typeof id !== 'string' || id === '' || !Array.isArray(turns)) return null;
  const kept = (turns as unknown[])
    .map(turnOf)
    .filter((turn): turn is AskTurn => turn !== null)
    .slice(-TURNS_KEPT);
  const made = typeof created === 'number' && Number.isFinite(created) ? created : 0;
  return {
    id,
    title: typeof title === 'string' ? title : '',
    ...(typeof agent === 'string' ? { agent } : {}),
    ...(typeof model === 'string' ? { model } : {}),
    turns: kept,
    created: made,
    updated: typeof updated === 'number' && Number.isFinite(updated) ? updated : made,
  };
}

/** The record in `text`, or null for text that is not one. Version 1, one long chat, is read as one conversation. */
export function readRecord(text: string): ChatRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecordOf(parsed)) return null;
  if (parsed['version'] === 1 && Array.isArray(parsed['turns'])) {
    const turns = (parsed['turns'] as unknown[])
      .map(turnOf)
      .filter((turn): turn is AskTurn => turn !== null)
      .slice(-TURNS_KEPT);
    if (turns.length === 0) return { version: 2, conversations: [] };
    const { agent, model } = parsed;
    return {
      version: 2,
      conversations: [
        {
          ...newConversation(Date.now(), turns),
          ...(typeof agent === 'string' ? { agent } : {}),
          ...(typeof model === 'string' ? { model } : {}),
        },
      ],
    };
  }
  if (parsed['version'] !== 2 || !Array.isArray(parsed['conversations'])) return null;
  const conversations = (parsed['conversations'] as unknown[])
    .map(conversationOf)
    .filter((found): found is Conversation => found !== null)
    .slice(-CONVERSATIONS_KEPT);
  return { version: 2, conversations };
}

/** The record in `text`; an empty one for none or for text that is not one. */
export function parseRecord(text: string | null): ChatRecord {
  return (text === null ? null : readRecord(text)) ?? { ...EMPTY_RECORD, conversations: [] };
}

export function recordText(record: ChatRecord): string {
  return JSON.stringify({
    ...record,
    conversations: record.conversations.slice(-CONVERSATIONS_KEPT).map((conversation) => ({
      ...conversation,
      turns: conversation.turns.slice(-TURNS_KEPT),
    })),
  });
}

/** A store in memory, for a page with no app behind it, and for tests. */
export function memoryStore(): ChatStore & {
  readonly kept: ReadonlyMap<string, string>;
  /** The keys whose document can't be found, which `moved` lists: a page has no files to look at. */
  readonly gone: Set<string>;
} {
  const kept = new Map<string, string>();
  const gone = new Set<string>();
  return {
    kept,
    gone,
    read: (key) => Promise.resolve(kept.get(key) ?? null),
    touch: () => Promise.resolve(),
    moved: () =>
      Promise.resolve(
        [...gone]
          .filter((key) => kept.has(key))
          .map((key, at) => ({ key, text: kept.get(key) ?? '', modified: at })),
      ),
    write: (key, text) => {
      kept.set(key, text);
      return Promise.resolve();
    },
    remove: (key) => {
      kept.delete(key);
      return Promise.resolve();
    },
    move: (from, to) => {
      const text = kept.get(from);
      if (text !== undefined && !kept.has(to)) {
        kept.set(to, text);
        kept.delete(from);
      }
      return Promise.resolve();
    },
  };
}
