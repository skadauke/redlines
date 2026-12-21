// A document's chats (#1194, #1592, design §8.7): the conversations with an agent that a document
// has, each an Ask with its follow-ups or a chat the person began, kept per document in the app's
// own data. The Chat tab lists them, with a title, the agent and when; one conversation is open at a
// time, and its session is Ask's (the same agents, the same reach and first-run question, the same
// read-only tools), made long-lived: it starts from the conversation's turns, and each answer is
// kept as it arrives. This file ties the sessions, the store and the panel together; the panel
// draws, and the host decides where it sits.

import { EditError } from '@redlines/format';
import type { AgentInfo } from '@redlines/plugin-api';
import { copyText } from '../ask/actions.ts';
import type { ChangeTracker } from '../ask/decisions.ts';
import {
  createAskSession,
  type AskDeps,
  type AskSession,
  type AskState,
  type AskTurn,
} from '../ask/session.ts';
import {
  type ChatRecord,
  type ChatStore,
  CONVERSATIONS_KEPT,
  type MovedChat,
  type Conversation,
  conversationTitle,
  newConversation,
  newId,
  parseRecord,
  readRecord,
  recordText,
  TURNS_KEPT,
  whenOf,
} from './history.ts';
import { type ChatKeeper, planKeep } from './keep.ts';
import { type ChatRow, createChatPanel, type ChatPanel } from './panel.ts';
import type { ChatPassages } from './sources.ts';
import type { PreferencesPlace } from '../failure.ts';
import type { LinkDeps } from '../links.ts';

export { memoryStore } from './history.ts';
export type { ChatStore, MovedChat } from './history.ts';
export { documentPassages } from './passages.ts';

interface ChatOptions extends Omit<AskDeps, 'onTurn'> {
  store: ChatStore;
  /** Shows a one-line message that doesn't interrupt. */
  notice(message: string): void;
  showLog?: (path: string) => void;
  openPreferences?: (place?: PreferencesPlace) => void;
  /** Puts text on the clipboard. Default: the page's own. */
  copy?: (text: string) => Promise<void> | void;
  /** Opens a web address in the person's browser. */
  openLink?: (url: string) => void;
  /** Finds the file an answer's link names, in the document's project, to open it (#1881). */
  findFile?: LinkDeps['findFile'];
  /** What a click on a cited passage does (#1381): `documentPassages` for the editor's. */
  passages?: ChatPassages;
  /**
   * What became of the changes an Ask's agent suggested (#1593), for the cards of the history: the
   * chat draws them, and keeps what it learns of a decision in the history, since the marks are
   * gone from the text by then (`trackChanges`, for the editor).
   */
  changes?: ChangeTracker;
  /**
   * Keep in Document (#1592): writes an answer or an exchange as a comment thread (`documentKeeper`,
   * for the editor). Without it a chat keeps nothing in the document.
   */
  keeper?: ChatKeeper;
}

interface Chat {
  readonly el: HTMLElement;
  /**
   * The window shows the document at `path` (null for one with no file), `name` for its title, and
   * `generation` counts the documents that have taken the window's place: the same generation at
   * another path is the same document, renamed or saved, and its chats go with it.
   */
  follow(path: string | null, generation: number, name: string): void;
  /**
   * Adds a turn that was answered outside the chat, an Ask's (#1194): it is kept in the document's
   * chats, in the conversation named by its `conversation` (an Ask's turns are one conversation,
   * #1592), and the agent sees it with the next message of that conversation. Before the chats have
   * been read it waits.
   */
  addTurn(turn: AskTurn): void;
  /**
   * The agent picked in the chat shown, by id, when the person picked one (#1595): it overrides the
   * default agent for the document, and the document's Asks follow it.
   */
  pickedAgent(): string | undefined;
  /** Opens the conversation `id`, an Ask's: where Open in Chat goes. Without one, the list. */
  show(id?: string): void;
  /** Shows the newest message, where an Ask's answer was just kept. */
  reveal(): void;
  focus(): void;
  /**
   * Keeps a question that was typed elsewhere and not sent, an Ask's whose text went from the
   * document (#1378), in the composer of a new chat, unsent.
   */
  keepDraft(text: string): void;
  destroy(): void;
}

/** The chats kept for a document that moved, read: what the list offers to attach (#1592). */
interface MovedSet {
  key: string;
  /** The file's name, as it was. */
  name: string;
  record: ChatRecord;
  /** When its newest conversation was last at. */
  updated: number;
}

/** What is shown and kept for the document the window shows. */
interface Open {
  path: string | null;
  generation: number;
  name: string;
  record: ChatRecord;
  /** The chats of documents that can't be found, which can be attached to this one. */
  moved: MovedSet[];
  /** The list of conversations, or one of them. */
  mode: 'list' | 'chat';
  /** The conversation shown in a chat, or null for a new one, made at its first message. */
  openId: string | null;
  /** What the search field holds. */
  query: string;
  /** What was picked in a new chat before it was made. */
  pick: { agent?: string; model?: string };
  /** The shown conversation's session. */
  session: AskSession | null;
  /** The message being answered, until it is answered, stopped or failed. */
  inflight: string | null;
  unsubscribe: () => void;
}

/** The file's name in a path, either kind of separator. */
const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** The chats of documents that can't be found, read; those that hold nothing, and `path`'s own, are left out. */
function setsOf(found: readonly MovedChat[], path: string): MovedSet[] {
  const sets: MovedSet[] = [];
  for (const chat of found) {
    if (chat.key === path) continue;
    const record = readRecord(chat.text);
    if (record === null || record.conversations.length === 0) continue;
    sets.push({
      key: chat.key,
      name: nameOf(chat.key),
      record,
      updated: Math.max(...record.conversations.map(({ updated }) => updated)),
    });
  }
  return sets;
}

export function createChat(options: ChatOptions): Chat {
  /** The chats shown now. */
  let current: Open | null = null;
  /** Counts the documents followed, so that a read that finishes late is dropped. */
  let epoch = 0;
  /** Turns that came before the chats were read, kept for when they are. */
  const waiting: AskTurn[] = [];
  /** The conversation to open once the chats are read, which Open in Chat asked for early. */
  let waitingShow: string | null | undefined;
  let agents: readonly AgentInfo[] = [];
  let destroyed = false;

  const lookForAgents = () =>
    options.agents.list().then(
      (found) => {
        agents = found;
        draw();
      },
      () => {},
    );

  const conversationOf = (open: Open, id: string | null): Conversation | undefined =>
    id === null ? undefined : open.record.conversations.find((found) => found.id === id);

  /** Changes the conversation `id`, and keeps the record. */
  function update(open: Open, id: string, change: (was: Conversation) => Conversation): void {
    open.record = {
      ...open.record,
      conversations: open.record.conversations.map((found) =>
        found.id === id ? change(found) : found,
      ),
    };
    save(open);
  }

  /** The conversation a new chat becomes at its first message. */
  function begin(open: Open): Conversation {
    const made: Conversation = {
      ...newConversation(Date.now()),
      ...(open.pick.agent === undefined ? {} : { agent: open.pick.agent }),
      ...(open.pick.model === undefined ? {} : { model: open.pick.model }),
    };
    open.record = { ...open.record, conversations: [...open.record.conversations, made] };
    open.openId = made.id;
    save(open);
    return made;
  }

  /** What each card said a keep would hold, which pressing its button keeps. */
  const plans = new WeakMap<object, ReturnType<typeof planKeep>>();
  /** The turns the conversation shown has, as they are drawn. */
  const shownTurns = (): readonly AskTurn[] => current?.session?.state.turns ?? [];

  const panel: ChatPanel = createChatPanel({
    open: (id) => current && openConversation(current, id),
    back: () => current && showList(current),
    newChat: () => current && openConversation(current, null),
    rename: (id, title) => {
      const open = current;
      if (!open) return;
      update(open, id, (was) => ({ ...was, title: title.replace(/\s+/g, ' ').trim() }));
      draw();
    },
    remove: (id) => {
      const open = current;
      if (!open) return;
      open.record = {
        ...open.record,
        conversations: open.record.conversations.filter((found) => found.id !== id),
      };
      save(open);
      // The one that was open goes back to the list, which with none left is a new chat.
      if (open.openId === id) showList(open);
      else draw();
    },
    search: (query) => {
      if (!current) return;
      current.query = query;
      draw();
    },
    attach: (key) => {
      const open = current;
      const set = open?.moved.find((found) => found.key === key);
      if (!open || !set || open.path === null) return;
      // The conversations are added to this document's, each under an id of its own where one is
      // taken; the other document's chats are deleted only once these are kept.
      const taken = new Set(open.record.conversations.map(({ id }) => id));
      const added = set.record.conversations.map((conversation) => {
        const id = taken.has(conversation.id) ? newId() : conversation.id;
        taken.add(id);
        return { ...conversation, id };
      });
      open.record = {
        ...open.record,
        conversations: [...open.record.conversations, ...added].slice(-CONVERSATIONS_KEPT),
      };
      open.moved = open.moved.filter((found) => found.key !== key);
      const path = open.path;
      void options.store
        .write(path, recordText(open.record))
        .then(() => options.store.remove(key))
        .catch((error: unknown) => {
          console.error('Could not attach the chats', error);
          options.notice('Couldn’t attach the chats.');
        });
      options.notice(
        added.length === 1
          ? `Attached 1 chat from ${set.name}.`
          : `Attached ${added.length} chats from ${set.name}.`,
      );
      draw();
    },
    forget: (key) => {
      const open = current;
      if (!open) return;
      open.moved = open.moved.filter((found) => found.key !== key);
      void options.store.remove(key).catch(() => options.notice('Couldn’t delete the chats.'));
      draw();
    },
    send: (text) => {
      const open = current;
      if (!open?.session) return;
      if (open.openId === null) begin(open);
      open.inflight = text;
      open.session.ask(text);
    },
    stop: () => current?.session?.stop(),
    pick: (agent, model) => {
      const open = current;
      if (!open?.session) return;
      open.session.setAgent(agent);
      open.session.setModel(model);
      const picked = {
        agent,
        ...(typeof model === 'string' ? { model } : {}),
      };
      // Default and Preferences' model are both kept as none: the chat opens at Preferences' model.
      if (open.openId === null) {
        open.pick = picked;
        return;
      }
      update(open, open.openId, ({ id, title, turns, created, updated }) => ({
        id,
        title,
        turns,
        created,
        updated,
        ...picked,
      }));
    },
    consent: (answer) => current?.session?.answerConsent(answer),
    dismiss: () => current?.session?.dismiss(),
    // The agent that failed is never answered for: the failure offers the built-in agent, and the
    // message is asked again of it only when the person presses (#1595). The message is in flight
    // again, to be kept in the history if this one fails too.
    askInstead: (agent) => {
      const open = current;
      if (!open?.session) return;
      const question = open.session.askInstead(agent);
      if (question !== null) open.inflight = question;
    },
    // A failure's Try Again (#1878): the same message, in flight again as above.
    askAgain: () => {
      const open = current;
      if (!open?.session) return;
      const question = open.session.askAgain();
      if (question !== null) open.inflight = question;
    },
    ...(options.showLog ? { showLog: options.showLog } : {}),
    ...(options.openPreferences ? { openPreferences: options.openPreferences } : {}),
    ...(options.openLink ? { openLink: options.openLink } : {}),
    ...(options.findFile ? { findFile: options.findFile } : {}),
    ...(options.passages ? { passages: options.passages } : {}),
    ...(options.changes ? { changes: options.changes } : {}),
    ...(options.keeper
      ? {
          keep: {
            plan: (turn, scope) => {
              const plan = planKeep(turn, shownTurns(), scope);
              const summary = {
                messages: plan.turns.length,
                of: plan.of,
                place: options.keeper?.placed(plan.about) ?? 'top',
                ...(plan.about === undefined ? {} : { passage: plan.about }),
              } as const;
              plans.set(summary, plan);
              return summary;
            },
            // What the card showed is what is kept, even if an answer came since.
            run: (turn, scope, summary) => {
              const plan = plans.get(summary) ?? planKeep(turn, shownTurns(), scope);
              try {
                options.keeper?.keep(plan.turns, plan.about);
                const said =
                  plan.turns.length > 1
                    ? 'Kept the exchange in the document as a comment.'
                    : 'Kept the answer in the document as a comment.';
                options.notice(said);
              } catch (error) {
                if (!(error instanceof EditError)) throw error;
                options.notice(error.message);
              }
            },
          },
        }
      : {}),
    copy: (text) => {
      void new Promise<void>((resolve) => resolve((options.copy ?? copyText)(text))).then(
        () => options.notice('Copied the answer.'),
        () => options.notice('Couldn’t copy the answer.'),
      );
    },
    refreshAgents: () => {
      options.agents.forget?.();
      void lookForAgents();
    },
  });

  /**
   * Keeps in the history what became of each change that was accepted or rejected, and takes it out
   * when Undo makes the change pending again: the cards still say it when the chat is read again.
   */
  function keepDecisions(): void {
    const open = current;
    const tracker = options.changes;
    if (!open || !tracker) return;
    let changed = false;
    const conversations = open.record.conversations.map((conversation) => {
      let conversationChanged = false;
      const turns = conversation.turns.map((turn) => {
        if (turn.changes === undefined) return turn;
        let turnChanged = false;
        const changes = turn.changes.map((change) => {
          const { state } = tracker.stateOf(change);
          const wanted =
            state === 'accepted' || state === 'rejected'
              ? state
              : state === 'pending'
                ? undefined
                : change.state;
          if (wanted === change.state) return change;
          turnChanged = true;
          const { ids, kind, old, new: now } = change;
          return { ids, kind, old, new: now, ...(wanted === undefined ? {} : { state: wanted }) };
        });
        if (!turnChanged) return turn;
        conversationChanged = true;
        return { ...turn, changes };
      });
      if (!conversationChanged) return conversation;
      changed = true;
      return { ...conversation, turns };
    });
    if (!changed) return;
    open.record = { ...open.record, conversations };
    save(open);
  }
  const unsubscribeChanges = options.changes?.subscribe(() => {
    panel.refreshChanges();
    keepDecisions();
  });

  const EMPTY: AskState = {
    turns: [],
    pending: null,
    line: null,
    choice: null,
    reach: null,
    changes: [],
  };

  /** What the agent of a conversation is called, for its row. */
  const agentNameOf = (conversation: Conversation): string =>
    conversation.turns.findLast((turn) => turn.ended === undefined)?.agent.name ??
    agents.find((agent) => agent.id === conversation.agent)?.name ??
    'Agent';

  const rowOf = (conversation: Conversation): ChatRow => ({
    id: conversation.id,
    title: conversationTitle(conversation),
    meta: `${agentNameOf(conversation)} · ${whenOf(conversation.updated)}`,
  });

  const movedRowOf = (set: MovedSet) => ({
    key: set.key,
    name: set.name,
    meta: `${set.record.conversations.length === 1 ? '1 chat' : `${set.record.conversations.length} chats`} · ${whenOf(set.updated)}${overflowNote(set)}`,
  });

  /** What a card says when attaching would pass the most chats a document keeps: the oldest go. */
  const overflowNote = (set: MovedSet): string => {
    const over =
      (current?.record.conversations.length ?? 0) +
      set.record.conversations.length -
      CONVERSATIONS_KEPT;
    return over > 0 ? ` · the ${over} oldest chats of the two won’t be kept` : '';
  };

  /** Whether a conversation has `words` in its name or any of its turns. */
  const matches = (conversation: Conversation, words: string): boolean => {
    const wanted = words.trim().toLowerCase();
    if (wanted === '') return true;
    return (
      conversationTitle(conversation).toLowerCase().includes(wanted) ||
      conversation.turns.some(
        (turn) =>
          turn.question.toLowerCase().includes(wanted) ||
          (turn.ended === undefined && turn.answer.toLowerCase().includes(wanted)),
      )
    );
  };

  function draw(state: AskState = current?.session?.state ?? EMPTY): void {
    if (destroyed) return;
    const open = current;
    const shown = conversationOf(
      open ?? ({ record: { conversations: [] } } as unknown as Open),
      open?.openId ?? null,
    );
    const rows = open
      ? open.record.conversations
          .filter((conversation) => matches(conversation, open.query))
          .sort((a, b) => b.updated - a.updated)
          .map(rowOf)
      : [];
    panel.render({
      mode: open?.mode ?? 'chat',
      rows,
      query: open?.query ?? '',
      canList: (open?.record.conversations.length ?? 0) > 0 || (open?.moved.length ?? 0) > 0,
      moved: (open?.moved ?? []).map(movedRowOf),
      canAttach: open?.path != null,
      head: shown ? rowOf(shown) : null,
      turns: state.turns,
      pending: state.pending,
      line: state.line,
      choice: state.choice,
      agents,
      defaultAgent: options.defaultAgent?.(),
      unavailable: options.agents.unavailable,
    });
  }

  function save(open: Open): void {
    // A document with no file keeps its chats in this window until it has one.
    if (open.path === null) return;
    const path = open.path;
    void options.store.write(path, recordText(open.record)).catch((error: unknown) => {
      console.error('Could not keep the chat', error);
      options.notice('Couldn’t keep the chat’s history.');
    });
  }

  /** Ends the session of the conversation that is shown. */
  function endSession(open: Open): void {
    open.unsubscribe();
    open.unsubscribe = () => {};
    open.session?.close();
    open.session = null;
    open.inflight = null;
  }

  /** Opens the conversation `id`, or a new chat (null), with a session that starts from its turns. */
  function openConversation(open: Open, id: string | null): void {
    endSession(open);
    const conversation = conversationOf(open, id);
    open.mode = 'chat';
    open.openId = conversation?.id ?? null;
    open.pick = {};
    const session = createAskSession(
      {
        ...options,
        document: {
          ...options.document,
          // The chat's own path: what it was started for, until the window follows another.
          path: () => open.path,
        },
        defaultAgent: options.defaultAgent ?? (() => undefined),
        onTurn: (turn) => {
          open.inflight = null;
          const own = open.openId ?? begin(open).id;
          appendTurn(open, own, turn);
        },
      },
      { quote: '', chat: true, turns: conversation?.turns ?? [] },
    );
    if (conversation?.agent !== undefined) session.setAgent(conversation.agent);
    if (conversation?.model !== undefined) session.setModel(conversation.model);
    open.session = session;
    open.unsubscribe = session.subscribe((state) => {
      if (current !== open || open.session !== session) return;
      // A message that is over and was not answered stays in the history, as stopped or failed.
      if (state.pending === null && open.inflight !== null) {
        const question = open.inflight;
        open.inflight = null;
        const line = state.line;
        const failed = line?.kind === 'failed' ? line : null;
        const ended: AskTurn = {
          question,
          answer: failed ? failed.message : 'Stopped.',
          agent: state.choice?.agent ?? { id: '', name: failed?.agentName ?? 'Agent' },
          ended: failed ? 'failed' : 'stopped',
          at: Date.now(),
        };
        // The session did not make this turn: it is added to it, to be drawn.
        session.addTurn(ended);
        appendTurn(open, open.openId ?? begin(open).id, ended);
      }
      draw(session.state);
    });
    draw(session.state);
  }

  /** Shows the list of conversations; a document with none has a new chat instead. */
  function showList(open: Open): void {
    endSession(open);
    if (open.record.conversations.length === 0 && open.moved.length === 0) {
      openConversation(open, null);
      return;
    }
    open.mode = 'list';
    open.openId = null;
    draw(EMPTY);
  }

  /** Adds a turn the session of the open conversation made, to the conversation, and keeps it. */
  function appendTurn(open: Open, id: string, turn: AskTurn): void {
    update(open, id, (was) => ({
      ...was,
      turns: [...was.turns, turn].slice(-TURNS_KEPT),
      updated: turn.at ?? Date.now(),
    }));
  }

  /**
   * Puts a turn that was answered elsewhere into the chats. A turn told again (an Ask's, with the
   * changes the person allowed since, #1593) takes the place of its first telling, which keeps its
   * time and what became of its changes.
   */
  function keep(open: Open, turn: AskTurn): void {
    const id = turn.conversation ?? turn.id ?? newId();
    let conversation = conversationOf(open, id);
    const made = !conversation;
    if (!conversation) {
      conversation = {
        ...newConversation(turn.at ?? Date.now(), [], id),
        agent: turn.agent.id,
      };
      open.record = { ...open.record, conversations: [...open.record.conversations, conversation] };
    }
    const same =
      turn.id === undefined ? -1 : conversation.turns.findIndex(({ id: had }) => had === turn.id);
    const had = same < 0 ? undefined : conversation.turns[same];
    const merged: AskTurn =
      had === undefined
        ? turn
        : {
            ...turn,
            ...(had.at === undefined ? {} : { at: had.at }),
            ...(turn.changes === undefined
              ? {}
              : {
                  changes: turn.changes.map((change) => {
                    const before = had.changes?.find(({ ids }) => ids[0] === change.ids[0]);
                    return before?.state !== undefined && change.state === undefined
                      ? { ...change, state: before.state }
                      : change;
                  }),
                }),
          };
    if (open.mode === 'chat' && open.openId === id) open.session?.addTurn(merged);
    update(open, id, (was) => ({
      ...was,
      turns:
        same < 0
          ? [...was.turns, merged].slice(-TURNS_KEPT)
          : was.turns.map((have, at) => (at === same ? merged : have)),
      updated: Math.max(was.updated, merged.at ?? 0),
    }));
    // A new chat that no one has begun gives way to the list, which has the Ask in it now; one
    // with words in its field is the person's, and stays.
    if (
      made &&
      open.mode === 'chat' &&
      open.openId === null &&
      open.inflight === null &&
      panel.draft.trim() === ''
    ) {
      return showList(open);
    }
    draw(open.session?.state ?? EMPTY);
  }

  /**
   * Shows the chats of documents that can't be found. A document with no chats of its own was opened
   * at a new chat; with something to attach it is the list that shows, unless the person has begun
   * a message.
   */
  function offer(open: Open, sets: MovedSet[]): void {
    if (current !== open || destroyed) return;
    open.moved = sets;
    if (
      sets.length > 0 &&
      open.record.conversations.length === 0 &&
      open.mode === 'chat' &&
      open.openId === null &&
      open.inflight === null &&
      panel.draft.trim() === ''
    ) {
      return showList(open);
    }
    draw(open.session?.state ?? EMPTY);
  }

  function start(
    path: string | null,
    generation: number,
    name: string,
    record: ChatRecord,
    moved: MovedSet[],
  ): Open {
    const open: Open = {
      path,
      generation,
      name,
      record,
      moved,
      mode: 'list',
      openId: null,
      query: '',
      pick: {},
      session: null,
      inflight: null,
      unsubscribe: () => {},
    };
    for (const turn of waiting.splice(0)) keep(open, turn);
    return open;
  }

  function end(open: Open): void {
    endSession(open);
  }

  void lookForAgents();
  draw();

  /** Shows what was asked for before the chats were read, or the list of a document that has some. */
  function settle(open: Open): void {
    const wanted = waitingShow;
    waitingShow = undefined;
    if (wanted !== undefined && (wanted === null || conversationOf(open, wanted))) {
      if (wanted === null) showList(open);
      else openConversation(open, wanted);
      return;
    }
    showList(open);
  }

  return {
    el: panel.el,
    follow(path, generation, name) {
      if (destroyed) return;
      const was = current;
      if (was && was.generation === generation) {
        // The same document: renamed, or saved for the first time.
        const from = was.path;
        was.name = name;
        if (from !== path) {
          was.path = path;
          if (path !== null) {
            if (from === null) save(was);
            else void options.store.move(from, path).catch(() => {});
          }
        }
        draw(was.session?.state ?? EMPTY);
        return;
      }
      const mine = ++epoch;
      if (was) end(was);
      current = null;
      draw(EMPTY);
      const open = (record: ChatRecord) => {
        if (mine !== epoch || destroyed) return;
        current = start(path, generation, name, record, []);
        settle(current);
        // The chats of documents that can't be found are looked for after, so that the chat opens
        // at once: the list offers them when they are found. A document with no file has nothing
        // to attach them to.
        const found = current;
        if (path !== null) {
          options.store.moved().then(
            (chats) => offer(found, setsOf(chats, path)),
            () => {},
          );
        }
      };
      if (path === null) return open(parseRecord(null));
      options.store.read(path).then(
        (text) => {
          const record = text === null ? parseRecord(null) : readRecord(text);
          if (record === null && text !== null) {
            // A history that can't be read is kept aside, never written over.
            void options.store.write(`${path}#unreadable`, text).catch(() => {});
            options.notice('This chat’s history couldn’t be read, so the chat starts anew.');
            return open(parseRecord(null));
          }
          open(record ?? parseRecord(null));
        },
        (error: unknown) => {
          console.error('Could not read the chat', error);
          open(parseRecord(null));
        },
      );
    },
    addTurn(turn) {
      if (destroyed) return;
      const stamped = turn.at === undefined ? { ...turn, at: Date.now() } : turn;
      if (current) return keep(current, stamped);
      // Before the chats are read: a turn told again takes the place of its first telling here too.
      const same = stamped.id === undefined ? -1 : waiting.findIndex(({ id }) => id === stamped.id);
      if (same < 0) waiting.push(stamped);
      else waiting[same] = stamped;
    },
    show(id) {
      if (destroyed) return;
      const open = current;
      if (!open) {
        waitingShow = id ?? null;
        return;
      }
      if (id !== undefined && conversationOf(open, id)) openConversation(open, id);
      else showList(open);
    },
    pickedAgent: () => {
      const open = current;
      if (!open) return undefined;
      // The conversation shown has its own agent; a new chat has what was picked in it so far.
      return conversationOf(open, open.openId)?.agent ?? open.pick.agent;
    },
    reveal: () => panel.reveal(),
    focus: () => panel.focusComposer(),
    keepDraft: (text) => {
      const open = current;
      if (open && open.mode === 'list') openConversation(open, null);
      panel.addDraft(text);
    },
    destroy() {
      destroyed = true;
      unsubscribeChanges?.();
      epoch++;
      if (current) end(current);
      current = null;
      panel.destroy();
    },
  };
}
