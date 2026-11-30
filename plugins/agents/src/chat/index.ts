// A document's chat (#1194, design §8.7): one continuous conversation with an agent, kept per
// document in the app's own data. The session is Ask's (the same agents, the same reach and first-run
// question, the same read-only tools), made long-lived: it starts from the history, and each answer
// is kept as it arrives. This file ties the session, the store and the panel together; the panel
// draws, and the host decides where it sits.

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
  parseRecord,
  readRecord,
  recordText,
  TURNS_KEPT,
  type ChatRecord,
  type ChatStore,
} from './history.ts';
import { createChatPanel, type ChatPanel } from './panel.ts';
import type { ChatPassages } from './sources.ts';

export { memoryStore } from './history.ts';
export type { ChatStore } from './history.ts';
export { documentPassages } from './passages.ts';

interface ChatOptions extends Omit<AskDeps, 'onTurn'> {
  store: ChatStore;
  /** Shows a one-line message that doesn't interrupt. */
  notice(message: string): void;
  showLog?: (path: string) => void;
  openPreferences?: () => void;
  /** Puts text on the clipboard. Default: the page's own. */
  copy?: (text: string) => Promise<void> | void;
  /** Opens a web address in the person's browser. */
  openLink?: (url: string) => void;
  /** What a click on a cited passage does (#1381): `documentPassages` for the editor's. */
  passages?: ChatPassages;
  /**
   * What became of the changes an Ask's agent suggested (#1593), for the cards of the history: the
   * chat draws them, and keeps what it learns of a decision in the history, since the marks are
   * gone from the text by then (`trackChanges`, for the editor).
   */
  changes?: ChangeTracker;
}

interface Chat {
  readonly el: HTMLElement;
  /**
   * The window shows the document at `path` (null for one with no file), `name` for its title, and
   * `generation` counts the documents that have taken the window's place: the same generation at
   * another path is the same document, renamed or saved, and its chat goes with it.
   */
  follow(path: string | null, generation: number, name: string): void;
  /**
   * Adds a turn that was answered outside the chat, an Ask's (#1194): it is kept in the document's
   * chat and the agent sees it with the next message. Before the chat has been read it waits.
   */
  addTurn(turn: AskTurn): void;
  /** Shows the newest message, where an Ask's answer was just kept. */
  reveal(): void;
  focus(): void;
  /**
   * Keeps a question that was typed elsewhere and not sent, an Ask's whose text went from the
   * document (#1378), in the composer, unsent.
   */
  keepDraft(text: string): void;
  destroy(): void;
}

export function createChat(options: ChatOptions): Chat {
  /** The chat shown now. */
  let current: {
    path: string | null;
    generation: number;
    name: string;
    record: ChatRecord;
    session: AskSession | null;
    /** The message being answered, until it is answered, stopped or failed. */
    inflight: string | null;
    unsubscribe: () => void;
  } | null = null;
  /** Counts the documents followed, so that a read that finishes late is dropped. */
  let epoch = 0;
  /** Turns that came before the chat was read, kept for when it is. */
  const waiting: AskTurn[] = [];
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

  const panel: ChatPanel = createChatPanel({
    send: (text) => {
      const open = current;
      if (!open?.session) return;
      open.inflight = text;
      open.session.ask(text);
    },
    stop: () => current?.session?.stop(),
    pick: (agent, model) => {
      const open = current;
      if (!open?.session) return;
      open.session.setAgent(agent);
      open.session.setModel(model);
      open.record = {
        ...open.record,
        agent,
        ...(typeof model === 'string' ? { model } : {}),
      };
      // Default and Preferences' model are both kept as none: the chat opens at Preferences' model.
      if (typeof model !== 'string') delete open.record.model;
      save(open);
    },
    consent: (answer) => current?.session?.answerConsent(answer),
    dismiss: () => current?.session?.dismiss(),
    ...(options.showLog ? { showLog: options.showLog } : {}),
    ...(options.openPreferences ? { openPreferences: options.openPreferences } : {}),
    ...(options.openLink ? { openLink: options.openLink } : {}),
    ...(options.passages ? { passages: options.passages } : {}),
    ...(options.changes ? { changes: options.changes } : {}),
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
    const turns = open.record.turns.map((turn) => {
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
      changed = true;
      return { ...turn, changes };
    });
    if (!changed) return;
    open.record = { ...open.record, turns };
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

  function draw(state: AskState = current?.session?.state ?? EMPTY): void {
    if (destroyed) return;
    panel.render({
      title: current?.name ?? '',
      turns: state.turns,
      pending: state.pending,
      line: state.line,
      choice: state.choice,
      agents,
      defaultAgent: options.defaultAgent?.(),
      unavailable: options.agents.unavailable,
    });
  }

  function save(open: NonNullable<typeof current>): void {
    // A document with no file keeps its chat in this window until it has one.
    if (open.path === null) return;
    const path = open.path;
    void options.store.write(path, recordText(open.record)).catch((error: unknown) => {
      console.error('Could not keep the chat', error);
      options.notice('Couldn’t keep the chat’s history.');
    });
  }

  function start(
    path: string | null,
    generation: number,
    name: string,
    record: ChatRecord,
  ): NonNullable<typeof current> {
    const open: NonNullable<typeof current> = {
      path,
      generation,
      name,
      record,
      session: null,
      inflight: null,
      unsubscribe: () => {},
    };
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
          open.record = { ...open.record, turns: [...open.record.turns, turn].slice(-TURNS_KEPT) };
          save(open);
        },
      },
      { quote: '', chat: true, turns: record.turns },
    );
    if (record.agent !== undefined) session.setAgent(record.agent);
    if (record.model !== undefined) session.setModel(record.model);
    open.session = session;
    for (const turn of waiting.splice(0)) keep(open, turn);
    open.unsubscribe = session.subscribe((state) => {
      if (current !== open) return;
      // A message that is over and was not answered stays in the history, as stopped or failed.
      if (state.pending === null && open.inflight !== null) {
        const question = open.inflight;
        open.inflight = null;
        const line = state.line;
        const failed = line?.kind === 'failed' ? line : null;
        keep(open, {
          question,
          answer: failed ? failed.message : 'Stopped.',
          agent: state.choice?.agent ?? { id: '', name: failed?.agentName ?? 'Agent' },
          ended: failed ? 'failed' : 'stopped',
          at: Date.now(),
        });
      }
      draw(session.state);
    });
    return open;
  }

  /**
   * Puts a turn that was answered elsewhere into the chat. A turn told again (an Ask's, with the
   * changes the person allowed since, #1593) takes the place of its first telling, which keeps its
   * time and what became of its changes.
   */
  function keep(open: NonNullable<typeof current>, turn: AskTurn): void {
    const same =
      turn.id === undefined ? -1 : open.record.turns.findIndex(({ id }) => id === turn.id);
    const had = same < 0 ? undefined : open.record.turns[same];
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
    open.session?.addTurn(merged);
    open.record = {
      ...open.record,
      turns:
        same < 0
          ? [...open.record.turns, merged].slice(-TURNS_KEPT)
          : open.record.turns.map((have, at) => (at === same ? merged : have)),
    };
    save(open);
  }

  function end(open: NonNullable<typeof current>): void {
    open.unsubscribe();
    open.session?.close();
  }

  void lookForAgents();
  draw();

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
        draw();
        return;
      }
      const mine = ++epoch;
      if (was) end(was);
      current = null;
      draw(EMPTY);
      const open = (record: ChatRecord) => {
        if (mine !== epoch || destroyed) return;
        current = start(path, generation, name, record);
        draw();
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
      if (current?.session) return keep(current, stamped);
      // Before the chat is read: a turn told again takes the place of its first telling here too.
      const same = stamped.id === undefined ? -1 : waiting.findIndex(({ id }) => id === stamped.id);
      if (same < 0) waiting.push(stamped);
      else waiting[same] = stamped;
    },
    reveal: () => panel.reveal(),
    focus: () => panel.focusComposer(),
    keepDraft: (text) => panel.addDraft(text),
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
