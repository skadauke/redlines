// Ask (issue #324): select text, choose Ask, and type a question in a small box at the selection. The
// default agent answers in a bubble beside the selection, citing the passages it used; the @ picks
// another agent, as in a comment. Nothing is written to the file or its ledger for a question: the
// agent is given tools that read, and the document it reads refuses a write (session.ts), unless the
// host writes its edits (#1593): then the agent may suggest changes, tracked in its name, in the
// selection, and the bubble lists them to accept, reject or show; a change past the selection asks
// first, with the passages marked in the text. The bubble stays until Esc or its close button
// (#1378), and what the person keeps of an answer, as a comment, a document or text, is kept only
// when they ask (actions.ts).

import { EditorSelection, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { colorsOf, type Editor, pastHidden, viewModeField } from '@redlines/editor';
import { EditError, newestView } from '@redlines/format';
import type { AgentInfo } from '@redlines/plugin-api';
import { type PinnedElement, visibleSpace } from '@redlines/review';
import type { PreferencesPlace } from '../failure.ts';
import type { LinkDeps } from '../links.ts';
import { copyText, exchangeAsMarkdown, keepAsComment } from './actions.ts';
import { quoteFinder, selectionText } from './answer.ts';
import { type AskChangesView, type Bubble, type BubbleSize, createBubble } from './bubble.ts';
import { agentHandle } from '../runs.ts';
import { placeCaret } from './decisions.ts';
import { askHeld, setHeld } from './held.ts';
import { EDGE, GRIP_REACH, holdToMargin, placeBubble } from './place.ts';
import {
  type AskChange,
  type AskDeps,
  type AskSession,
  type AskTurn,
  createAskSession,
} from './session.ts';
import { askTheme, RAILED } from './styles.ts';
import { askTarget, setTarget, targetOf } from './target.ts';

export { findQuote } from './answer.ts';
export type { BubbleSize } from './bubble.ts';

export interface AskOptions extends AskDeps, LinkDeps {
  /** Shows a one-line message that doesn't interrupt, for what can't be done. */
  notice(message: string): void;
  /**
   * Has the comment rail lay the bubble out among its notes, level with the start of the text asked
   * about (`anchor`, a position that follows the text), as it does a new comment's box: the notes
   * around the bubble go up or down to clear it, so that none is hidden. The bubble stays Ask's own
   * element, in the editor's scroller, made, filled and removed by Ask; the rail sets only its
   * `left` and `top`. Returns null where the rail shows no notes in full (a narrow window, Clean,
   * a document with no comments): Ask places the bubble itself then, beside the column or under the
   * selection, over the page. `lost` is called, once, when a rail that held the bubble stops (the
   * window turned narrow): Ask places the bubble itself again at once, asking the rail first, and
   * asks it each time it places the bubble after that (when the text, the layout or the window
   * changes), which is when a rail that is whole again takes the bubble back. Without it, Ask
   * always places the bubble itself. What the rail returns is the review interface's
   * `PinnedElement`.
   */
  pinToRail?: (el: HTMLElement, anchor: () => number, lost: () => void) => PinnedElement | null;
  /** Gives the question's field the @ picker, as a comment's box has. */
  attachToField?: (field: HTMLTextAreaElement) => () => void;
  /** Shows a comment thread's note, once Make Comment has made one. */
  showThread?: (thread: string) => boolean;
  /**
   * Opens `text`, Markdown, as an Untitled document in a new window. Without it, Open in New Window
   * is not offered. The bubble goes once the window is open; if this rejects, it stays, and says
   * so in a notice.
   */
  openInNewWindow?: (text: string) => void | Promise<void>;
  /** Puts text on the clipboard. Default: the page's own. */
  copy?: (text: string) => Promise<void> | void;
  /**
   * Opens the sidebar at the document's chat, where every Ask's turn is kept (#1194), at this
   * Ask's own conversation, which `conversation` names (#1592). Without it, Open in Chat is not
   * offered. The bubble goes once it is called.
   */
  openInChat?: (conversation: string) => void;
  /** Shows a failed run's log. */
  showLog?: (path: string) => void;
  /**
   * Opens Preferences › Agents, where an agent is updated or signed in: what a failed line offers
   * when Preferences can put the failure right, at `place` in it. Without it, such a failure offers
   * no way there.
   */
  openPreferences?: (place?: PreferencesPlace) => void;
  /**
   * Where the size the person gives the bubble by its edges is kept, for the next bubble and the
   * next launch (#1378). Without it, the size is kept for as long as Ask is.
   */
  bubbleSize?: { load(): BubbleSize | null; save(size: BubbleSize): void };
  /**
   * Keeps a question typed in a bubble and not sent, whose text went from the document, in the
   * document's chat, unsent (#1378). Without it, the question is kept for an Ask on that text.
   */
  keepInChat?: (text: string) => void;
  /**
   * The person closed a bubble, by Esc or its close button; `kept` says whether it had an answer,
   * which is in the document's chat. The host may say once that every ask is kept there (#1378).
   */
  closed?: (info: { kept: boolean }) => void;
}

export interface Ask {
  /**
   * Opens the box for a question about the selection, or the word under the caret, and puts the
   * keyboard in it. Returns false when it can't: nothing to ask about, or Plain, which shows markers
   * that no answer could be about; the editor's `onNotice`-style message says why.
   */
  start(): boolean;
  /** Puts the bubble away. */
  close(): void;
  isOpen(): boolean;
  /** Takes the command and the bubble out of the editor. */
  destroy(): void;
}

/** Why Ask is grayed in Plain, which shows markers that no answer could be about (#1601). */
const RAW = 'Ask works in Clean or Redlines.';
/** Why Ask is grayed with no text selected and no word at the caret (#1601). */
const NOTHING = 'Select some text to ask about.';

/**
 * What Ask is about in `state`: the selection, or the word under the caret. On screen, a caret
 * beside a hidden marker is at the end of the word past it (as the rail's Add Comment reads it).
 * Only a marker counts: hidden line breaks between paragraphs don't make a blank line the word
 * before it.
 */
function askRange(state: EditorState): { from: number; to: number } | null {
  const { main } = state.selection;
  if (!main.empty) return { from: main.from, to: main.to };
  const past = (forward: boolean): number => {
    const at = pastHidden(state, main.head, forward);
    const skipped = state.sliceDoc(Math.min(at, main.head), Math.max(at, main.head));
    return skipped.trim() === '' ? main.head : at;
  };
  const word = state.wordAt(main.head) ?? state.wordAt(past(true)) ?? state.wordAt(past(false));
  return word ? { from: word.from, to: word.to } : null;
}

/** Why Ask can't be chosen in `state`, as the grayed command's hint, or undefined when it can. */
function askReason(state: EditorState): string | undefined {
  if (state.field(viewModeField, false) === 'raw') return RAW;
  const range = askRange(state);
  // Only markers selected (the text read without them is what is asked about) is nothing.
  if (
    !range ||
    state
      .sliceDoc(range.from, range.to)
      .replace(/<!--[^]*?-->/g, '')
      .trim() === ''
  ) {
    return NOTHING;
  }
  return undefined;
}

/** The most characters of the selected text the agent is told; it can read the document for the rest. */
const QUOTE_LIMIT = 2000;

/** `quote` cut for the prompt, at a word, with an ellipsis. */
function capped(quote: string): string {
  if (quote.length <= QUOTE_LIMIT) return quote;
  const cut = quote.slice(0, QUOTE_LIMIT);
  const space = cut.lastIndexOf(' ');
  return `${(space > QUOTE_LIMIT / 2 ? cut.slice(0, space) : cut).trimEnd()} …`;
}

/** Counts the bubbles opened, for the ids of their conversations. */
let asks = 0;

/** One open question. */
interface Open {
  session: AskSession;
  bubble: Bubble;
  quote: string;
  generation: number;
  /**
   * What was typed last, and how many answers the session had then: it comes back into the field
   * after a stop or a failure, and not after an answer.
   */
  lastQuestion: { text: string; answers: number };
  /** Whether a new window is being opened for it, so that a second press waits for that. */
  opening: boolean;
  /** The rail's hold on the bubble, while the rail lays it out among its notes. */
  pin: PinnedElement | null;
  /**
   * Where the person put the bubble by its top edge (#1590), in the editor's scroller: it stays
   * there while it is open, whatever the text, the window or the rail does. The next bubble is
   * placed by its text again.
   */
  moved: { left: number; top: number } | null;
  /** Where the text it is about starts, following the edits: what a question kept is found by. */
  at: number;
  /** The conversation this Ask is in the chat (#1592): its turns carry it. */
  id: string;
  /** What the person did with the changes the bubble lists, until they are decided again. */
  decided: 'accepted' | 'rejected' | null;
  /** The change Show went to last, so that the next press goes on to the one after it. */
  shown: number;
  /** The passages marked in the text as held, to mark them again only when they change. */
  heldKey: string;
  unsubscribe: () => void;
}

/**
 * Adds Ask to an editor: the command Ask… (⌥⌘K, in the Format menu beside Add Comment) and the
 * bubble it opens. Register it where the Format menu lists it, after the review interface, and
 * before the menus are drawn.
 */
export function createAsk(editor: Editor, options: AskOptions): Ask {
  const { view } = editor;
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView ?? window;
  let open: Open | null = null;
  /**
   * The questions typed and not sent, by the text they were about and where it starts (#1378): a
   * bubble that goes, by Esc, its close button or another question, keeps its field's text, and
   * the next Ask on the same text, at the same place, starts with it. The places follow the edits,
   * and two passages of the same words ("TODO" twice) keep a question each. They are kept in
   * memory, for this document, and not past a reload.
   */
  const drafts: { quote: string; at: number; text: string }[] = [];
  const draftAt = (quote: string, at: number) =>
    drafts.findIndex((draft) => draft.quote === quote && draft.at === at);
  const forget = (quote: string, at: number) => {
    const found = draftAt(quote, at);
    if (found >= 0) drafts.splice(found, 1);
  };
  /** The size the person gave the bubble, when no host keeps it. */
  let sizeHere: BubbleSize | null = null;
  const loadSize = (): BubbleSize | null => {
    if (!options.bubbleSize) return sizeHere;
    try {
      return options.bubbleSize.load();
    } catch {
      return sizeHere;
    }
  };
  const saveSize = (size: BubbleSize) => {
    sizeHere = size;
    try {
      options.bubbleSize?.save(size);
    } catch {
      // Kept for as long as Ask is, then.
    }
  };

  /** The finder of the passages in the document as it is now, made once for each text. */
  let finder: { doc: typeof view.state.doc; find: ReturnType<typeof quoteFinder> } | null = null;
  /** Where `quote` is: of several places, the one nearest the text the question is about. */
  const find = (quote: string) => {
    if (!finder || finder.doc !== view.state.doc) {
      finder = { doc: view.state.doc, find: quoteFinder(view.state.doc.toString()) };
    }
    return finder.find(quote, targetOf(view.state)?.from);
  };

  const rangeOf = () => askRange(view.state);

  /** The agents the bubble's menu lists, as last listed. */
  let listed: readonly AgentInfo[] = [];
  const listAgents = () => {
    void options.agents.list().then(
      (agents) => {
        listed = agents;
        render();
      },
      () => {},
    );
  };

  /**
   * The changes the bubble lists whose marks are in the text still, which no one has decided: an
   * accepted or rejected mark leaves the text, and so does one that Undo took back.
   */
  const pendingChanges = (mine: Open): AskChange[] => {
    const standing = new Set(editor.getParsed().marks.map(({ id }) => id));
    return mine.session.state.changes.filter(({ ids }) => ids.some((id) => standing.has(id)));
  };

  /** The turn whose agent the changes are the work of: the newest that made some, else the newest. */
  const changesBy = (mine: Open) => {
    const { turns } = mine.session.state;
    return turns.findLast((turn) => (turn.changes?.length ?? 0) > 0) ?? turns.at(-1);
  };

  /** What the bubble says of the changes: how many are undecided, or what was done with them. */
  const changesOf = (mine: Open): AskChangesView | null => {
    const { state } = mine.session;
    if (state.changes.length === 0) return null;
    const pending = pendingChanges(mine).length;
    return {
      agentName: changesBy(mine)?.agent.name ?? state.choice?.agent.name ?? 'The agent',
      pending,
      decided: pending === 0 ? mine.decided : null,
    };
  };

  /** The author color the document gives the agent of the changes: its marks have it, else gray. */
  const colorOfChanges = (mine: Open): number => {
    const { reach } = mine.session.state;
    const by = changesBy(mine);
    const handle = reach?.handle ?? (by ? agentHandle(by.agent.id, options.author.handle) : null);
    return (handle && colorsOf(view.state).get(handle)) || 0;
  };

  /** Marks in the text the passages the agent wants to change past the selection, or none. */
  const markHeld = (mine: Open) => {
    const reach = mine.session.state.reach;
    const key = reach === null ? '' : JSON.stringify([reach.handle, reach.quotes]);
    if (key === mine.heldKey) return;
    mine.heldKey = key;
    if (reach === null) {
      if (view.state.field(askHeld, false)) view.dispatch({ effects: setHeld.of(null) });
      return;
    }
    const ranges = reach.quotes.flatMap((quote) => {
      const found = find(quote);
      return found ? [{ from: found.from, to: found.to }] : [];
    });
    const color = colorsOf(view.state).get(reach.handle) ?? 0;
    view.dispatch({ effects: setHeld.of(ranges.length === 0 ? null : { ranges, color }) });
  };

  /** What the open bubble shows: the session's state, drawn, and the bubble put in its place. */
  const render = () => {
    if (!open) return;
    const { state } = open.session;
    // A new question is about changes that are not decided yet.
    if (state.pending !== null) open.decided = null;
    open.bubble.render({
      turns: state.turns,
      pending: state.pending,
      line: state.line,
      choice: state.choice,
      agents: listed,
      defaultAgent: options.defaultAgent?.(),
      draft: state.turns.length > open.lastQuestion.answers ? '' : open.lastQuestion.text,
      canOpenWindow: options.openInNewWindow !== undefined,
      canOpenChat: options.openInChat !== undefined,
      reach: state.reach,
      changes: changesOf(open),
      agentColor: colorOfChanges(open),
    });
    markHeld(open);
    place();
  };

  /** Accept or Reject on the changes the bubble lists: all that stand, in one step Undo takes back. */
  const decide = (decision: 'accept' | 'reject') => {
    const mine = open;
    if (!mine) return;
    const decidable = new Set(editor.getUiState().changes.map(({ id }) => id));
    const ids = pendingChanges(mine)
      .flatMap((change) => change.ids)
      .filter((id) => decidable.has(id));
    if (ids.length === 0) return render();
    try {
      if (decision === 'accept') editor.accept(ids);
      else editor.reject(ids);
      mine.decided = decision === 'accept' ? 'accepted' : 'rejected';
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      options.notice(error.message);
    }
    render();
  };

  /** Show on the changes: the text where the next undecided one is, going round. */
  const showChange = () => {
    const mine = open;
    if (!mine) return;
    const { marks } = editor.getParsed();
    const wanted = pendingChanges(mine).flatMap((change) => {
      const first = marks.find(({ id }) => change.ids.includes(id));
      return first?.segments[0] ? [first.segments[0].open.from] : [];
    });
    if (wanted.length === 0) return;
    placeCaret(view, wanted.sort((a, b) => a - b)[mine.shown++ % wanted.length]!);
  };

  /**
   * Whether `place` is running, and whether it was asked to run again meanwhile. Placing the bubble
   * reads the layout, which makes the editor run the measure that waits, and the editor's update
   * listeners after it, among them this one: it would find the rail ready, hold the bubble with it,
   * and the placing that was under way would then write its own place over the rail's.
   */
  let placing = false;
  let placeAgain = false;

  /**
   * The room the bubble added under the editor's scroller, in pixels. The scroller is as high as the
   * document, and clips what hangs past its end: under the last lines of a short document a bubble
   * would be cut off there, its edges and its field out of reach (#1378). It adds the room it needs
   * as padding at the scroller's foot (the rail holds its notes by the scroller's least height,
   * which is the rail's to write), and takes it away when it goes.
   */
  let roomAdded = 0;
  const makeRoom = (bubble: HTMLElement) => {
    const scroller = view.scrollDOM;
    const without = scroller.clientHeight - roomAdded;
    const needed = Math.ceil(bubble.offsetTop + bubble.offsetHeight + 16);
    const room = Math.max(0, needed - without);
    if (room === roomAdded) return;
    scroller.style.paddingBottom = room > 0 ? `${room}px` : '';
    roomAdded = room;
  };
  const giveRoomBack = () => {
    if (roomAdded > 0) view.scrollDOM.style.paddingBottom = '';
    roomAdded = 0;
  };

  /**
   * Where a bubble the person moved goes: where they put it, kept in the window, with its top
   * edge in view where they can take hold of it again (#1590).
   */
  const clampMoved = (at: { left: number; top: number }, el: HTMLElement) => {
    const scroller = view.scrollDOM;
    const box = el.getBoundingClientRect();
    const space = visibleSpace(view);
    const originTop = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const keep = (value: number, least: number, most: number) =>
      Math.round(Math.min(Math.max(value, least), Math.max(least, most)));
    return {
      left: keep(at.left, EDGE, scroller.clientWidth - box.width - EDGE),
      top: keep(
        at.top,
        Math.max(0, space.top + EDGE - originTop),
        space.bottom - GRIP_REACH - originTop,
      ),
    };
  };

  /** The person is moving the bubble by its top edge: it is theirs to place, and the rail's no more. */
  const moveTo = (at: { left: number; top: number }) => {
    const mine = open;
    if (!mine) return;
    if (!mine.moved) {
      // The rail lays out what it holds among its notes: the notes go back to their places.
      mine.pin?.release();
      mine.pin = null;
      mine.bubble.el.classList.remove(RAILED);
      // It is no longer in the margin, which held it to what the margin left: it is as wide as it
      // wants, and the window's own limit is all that bounds it, so that its edge can widen it.
      mine.bubble.el.style.maxWidth = '';
    }
    mine.moved = clampMoved(at, mine.bubble.el);
    place();
  };

  /** Places the bubble: where the person put it, or the rail lays it out among its notes, or it hangs by the selection. */
  const placeOnce = () => {
    const range = targetOf(view.state);
    if (!open || !range) return;
    if (open.moved) {
      // Again in the window, which may be another size: it is where the person left it.
      open.moved = clampMoved(open.moved, open.bubble.el);
      open.bubble.el.style.left = `${open.moved.left}px`;
      open.bubble.el.style.top = `${open.moved.top}px`;
      return makeRoom(open.bubble.el);
    }
    // The rail lays out what it holds, among its notes, and is told that the bubble changed.
    if (open.pin) {
      holdToMargin(view, open.bubble.el);
      return open.pin.resized();
    }
    const mine = open;
    const pin = options.pinToRail?.(
      mine.bubble.el,
      () => targetOf(view.state)?.from ?? range.from,
      () => {
        // The rail stopped showing its notes in full: the bubble hangs by the selection again.
        if (open !== mine || !mine.pin) return;
        mine.pin = null;
        mine.bubble.el.classList.remove(RAILED);
        place();
      },
    );
    if (!pin) {
      placeBubble(view, mine.bubble.el, range);
      return makeRoom(mine.bubble.el);
    }
    giveRoomBack();
    mine.pin = pin;
    mine.bubble.el.classList.add(RAILED);
    holdToMargin(view, mine.bubble.el);
  };

  const place = () => {
    if (placing) {
      placeAgain = true;
      return;
    }
    placing = true;
    try {
      // Again while a call in the middle of it said so, for what it did may have changed what is
      // right now: a few times at the most.
      for (let round = 0; round < 3; round++) {
        placeAgain = false;
        placeOnce();
        if (!placeAgain) break;
      }
    } finally {
      placing = false;
      placeAgain = false;
    }
  };

  const onKey = (event: KeyboardEvent) => {
    // Esc closes the bubble, unless something nearer the key took it: the @ picker, or a text box.
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    closeByPerson();
  };

  /** Esc or the close button: the person put the bubble away. */
  function closeByPerson(): void {
    if (!open) return;
    const kept = open.session.state.turns.length > 0;
    close(true);
    options.closed?.({ kept });
  }

  /**
   * Puts the bubble away. `gone` says that the text it was about is no longer in the document: a
   * question typed and not sent goes to the chat then, where it can still be sent.
   */
  function close(refocus = false, gone = false): void {
    if (!open) return;
    const closing = open;
    open = null;
    const typed = closing.bubble.draft;
    forget(closing.quote, closing.at);
    if (typed.trim() !== '') {
      if (gone && options.keepInChat) options.keepInChat(typed);
      else drafts.push({ quote: closing.quote, at: closing.at, text: typed });
    }
    closing.unsubscribe();
    closing.session.close();
    // The notes go back to their places, if the rail had made room for the bubble.
    closing.pin?.release();
    giveRoomBack();
    closing.bubble.destroy();
    doc.removeEventListener('keydown', onKey);
    win.removeEventListener('resize', place);
    if (view.state.field(askTarget, false)) view.dispatch({ effects: setTarget.of(null) });
    if (closing.heldKey !== '' && view.state.field(askHeld, false)) {
      view.dispatch({ effects: setHeld.of(null) });
    }
    if (refocus) view.focus();
  }

  /** Keeps the exchange as a comment on the text it was about. */
  const makeComment = () => {
    const range = targetOf(view.state);
    const { session } = open ?? {};
    if (!open || !range || !session || session.state.turns.length === 0) return;
    try {
      const thread = keepAsComment(editor, {
        range,
        turns: session.state.turns,
        author: options.author,
      });
      close(true);
      options.showThread?.(thread);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      options.notice(error.message);
    }
  };

  const start = (): boolean => {
    if (view.state.field(viewModeField) === 'raw') {
      options.notice(RAW);
      return false;
    }
    const range = rangeOf();
    const quote = range ? selectionText(view.state.doc.toString(), range).trim() : '';
    if (!range || quote === '') {
      options.notice(NOTHING);
      return false;
    }
    close();
    // This Ask is a conversation of its own in the chat, whatever it is asked and followed up.
    const conversationId = `ask-${Date.now().toString(36)}-${(asks++).toString(36)}`;
    const session = createAskSession(
      {
        ...options,
        // Every answered turn goes into the document's chat too, with the passage it was about.
        ...(options.onTurn
          ? {
              onTurn: (turn: AskTurn) =>
                options.onTurn?.({ ...turn, about: quote, conversation: conversationId }),
            }
          : {}),
      },
      {
        quote: capped(quote),
        // The words that are selected as the agent works: a change it made is in them now.
        selection: () => {
          const range = targetOf(view.state);
          if (!range) return null;
          const newest = newestView(view.state.doc.toString());
          return { from: newest.map.fromSource(range.from), to: newest.map.fromSource(range.to) };
        },
      },
    );
    const bubble = createBubble({
      submit: (text) => {
        if (open) open.lastQuestion = { text, answers: session.state.turns.length };
        session.ask(text);
      },
      close: closeByPerson,
      stop: () => session.stop(),
      // One click picks the agent and its model (#1379).
      pick: (agent, model) => {
        session.setAgent(agent);
        session.setModel(model);
      },
      listAgents: () => {
        options.agents.forget?.();
        listAgents();
      },
      typing: (text) => session.draft(text),
      consent: (answer) => session.answerConsent(answer),
      dismiss: () => session.dismiss(),
      // The agent that failed is never answered for: the failure offers the built-in agent, and
      // the question is asked again of it only when the person presses (#1595).
      askInstead: (agent) => session.askInstead(agent),
      // A failure's Try Again asks the same question once more (#1878).
      askAgain: () => session.askAgain(),
      answerReach: (answer) => session.answerReach(answer),
      decideChanges: decide,
      showChange,
      ...(options.showLog ? { showLog: options.showLog } : {}),
      ...(options.openPreferences ? { openPreferences: options.openPreferences } : {}),
      // An answer's links (#1881): a web address opens in the browser, a file in the project here.
      openLink: options.openLink,
      findFile: options.findFile,
      makeComment,
      openChat: () => {
        const turns = session.state.turns;
        if (!open || turns.length === 0) return;
        close();
        options.openInChat?.(conversationId);
      },
      openWindow: () => {
        const turns = session.state.turns;
        const mine = open;
        if (!mine || turns.length === 0 || mine.opening) return;
        const text = exchangeAsMarkdown(quote, turns);
        mine.opening = true;
        // The window may take a moment, and may not open: the exchange stays until it has.
        void new Promise<void>((resolve) => resolve(options.openInNewWindow?.(text)))
          .then(
            () => {
              if (open === mine) close(true);
            },
            () => options.notice('Couldn’t open a new window.'),
          )
          .finally(() => {
            mine.opening = false;
          });
      },
      copy: () => {
        const answer = session.state.turns.at(-1)?.answer;
        if (answer === undefined) return;
        void new Promise<void>((resolve) => resolve((options.copy ?? copyText)(answer))).then(
          () => options.notice('Copied the answer.'),
          () => options.notice('Couldn’t copy the answer.'),
        );
      },
      has: (text) => find(text) !== null,
      show: (text) => {
        const found = find(text);
        if (!found) {
          options.notice('That passage is no longer in the document.');
          return;
        }
        const selection = EditorSelection.range(found.from, found.to);
        view.dispatch({
          selection,
          effects: EditorView.scrollIntoView(selection, { y: 'center' }),
          userEvent: 'select.citation',
        });
      },
      resized: place,
      sized: saveSize,
      moved: moveTo,
      ...(options.attachToField ? { attachToField: options.attachToField } : {}),
      focusDocument: () => view.focus(),
    });
    view.scrollDOM.append(bubble.el);
    view.dispatch({ effects: setTarget.of(range) });
    const opened: Open = {
      session,
      bubble,
      quote,
      generation: options.document.generation(),
      // A question typed in an earlier bubble on this text, and not sent, is in the field again.
      lastQuestion: { text: drafts[draftAt(quote, range.from)]?.text ?? '', answers: 0 },
      at: range.from,
      id: conversationId,
      decided: null,
      shown: 0,
      heldKey: '',
      opening: false,
      pin: null,
      moved: null,
      unsubscribe: session.subscribe(render),
    };
    open = opened;
    bubble.setSize(loadSize());
    doc.addEventListener('keydown', onKey);
    win.addEventListener('resize', place);
    render();
    // The agents the menu lists, which the session asks for too.
    listAgents();
    // A bubble the rail lays out is placed a moment from now, and not where it is yet: the keyboard
    // goes to its field without scrolling there, and the rail scrolls once it has placed it.
    bubble.focusField(opened.pin ? { preventScroll: true } : undefined);
    // The bubble comes into view with its field, where the text it is about is.
    if (opened.pin) opened.pin.reveal();
    else bubble.el.scrollIntoView?.({ block: 'nearest' });
    return true;
  };

  const removeExtension = editor.addExtension([
    askTarget,
    askHeld,
    askTheme,
    EditorView.updateListener.of((update) => {
      // The places of the questions kept, and of the open one, follow the edits.
      if (update.docChanged) {
        for (const draft of drafts) draft.at = update.changes.mapPos(draft.at, 1);
        if (open) open.at = update.changes.mapPos(open.at, 1);
      }
      if (!open) return;
      // Another document took this one's place: its questions are about text that is gone.
      if (options.document.generation() !== open.generation) {
        close();
        drafts.length = 0;
        return;
      }
      // The target went with its text, or the layout moved: the bubble keeps up.
      if (!targetOf(update.state)) return close(false, true);
      // The changes it listed are decided, taken back or typed away: the list says what is left.
      if (update.docChanged && open.session.state.changes.length > 0) return render();
      if (update.docChanged || update.geometryChanged || update.viewportChanged) place();
    }),
  ]);
  const removeCommand = editor.commands.register([
    {
      id: 'ask.start',
      title: 'Ask…',
      shortcut: 'Mod-Alt-k',
      menu: 'review',
      group: 'comment',
      // The question's own box is a field: choosing Ask again, from the menu, asks about the new
      // selection, whoever has the keyboard.
      runsInFields: true,
      // Grayed, with its hint, in Plain and with nothing to ask about (#1601).
      disabledReason: askReason,
      run: start,
    },
  ]);

  return {
    start,
    close: () => close(),
    isOpen: () => open !== null,
    destroy() {
      close();
      removeCommand();
      removeExtension();
    },
  };
}
