// The chat panel (#1194, design §8.7): a column of messages, the agent's live line while it works,
// and a rounded composer at the foot with the picker of the agent and its model. It knows nothing of
// the editor or the app: `index.ts` gives it what the session says and what each control does. The
// person's own words are a subtle bubble, the agent's are plain rendered Markdown, and all of it is
// built with `textContent`, so nothing an agent writes is ever markup.

import type { AgentInfo } from '@redlines/plugin-api';
import type { AgentScope } from '@redlines/plugin-api';
import { createAgentMenu } from '../agent-menu.ts';
import { attachSuggestion, fitField } from '../field.ts';
import { renderLiveLine, type LiveLineActions } from '../live-line.ts';
import type { LiveLine } from '../runs.ts';
import type { AskChange } from '../ask/changes.ts';
import type { ChangeState, ChangeTracker } from '../ask/decisions.ts';
import type { AskChoice, AskTurn } from '../ask/session.ts';
import { parseAnswer } from '../ask/answer.ts';
import { EXPLAIN } from '../ask/session.ts';
import type { KeepScope } from './keep.ts';
import type { PreferencesPlace } from '../failure.ts';
import type { LinkDeps } from '../links.ts';
import { renderMarkdown } from './markdown.ts';
import { type ChatPassages, linkSources } from './sources.ts';
import { addChatStyle } from './styles.ts';

/** One conversation in the list (#1592). */
export interface ChatRow {
  id: string;
  title: string;
  /** What it is, under the title: the agent and when it was last. */
  meta: string;
}

/** A document's chats whose file isn't where it was (#1592). */
export interface MovedRow {
  /** The key it is kept under: the path its document had. */
  key: string;
  /** The file's name, as it was. */
  name: string;
  /** What it holds, under the name. */
  meta: string;
}

interface ChatView {
  /** What the panel shows: the document's conversations, or one of them. */
  mode: 'list' | 'chat';
  /** In the list, the conversations that match the search, newest first. */
  rows: readonly ChatRow[];
  /** What the search field holds, which `rows` are the matches of. */
  query: string;
  /** Whether the document has conversations to go back to. */
  canList: boolean;
  /** In the list, the chats of documents that moved, which one can be attached to this document. */
  moved: readonly MovedRow[];
  /** Whether this document has a file the moved chats can be attached to. */
  canAttach: boolean;
  /** In a conversation, its title and what it is, for the header; null for a new chat. */
  head: ChatRow | null;
  turns: readonly AskTurn[];
  /** The message being answered, or null. */
  pending: string | null;
  line: LiveLine | null;
  /** Who answers next, with which model; null before the agents are known. */
  choice: AskChoice | null;
  /** The agents the picker lists, as the host knows them. */
  agents: readonly AgentInfo[];
  /** The agent Preferences chose, by id, which the menu marks. */
  defaultAgent?: string | undefined;
  /** Why no agent can run on this system, said in place of "No agent is set up". */
  unavailable?: string | undefined;
}

/** What a keep would do, as the panel says it. */
export interface KeepSummary {
  /** How many messages (a question with its answer) the thread holds, of `of` in the exchange. */
  messages: number;
  of: number;
  /** Whether the thread is anchored on the passage the chat was about, goes at the top, or can't go. */
  place: 'passage' | 'top' | 'none';
  /** The passage, when there is one the chat was about. */
  passage?: string;
}

interface ChatHandlers {
  /** The conversation `id` was chosen in the list. */
  open(id: string): void;
  /** Back to the list. */
  back(): void;
  /** New Chat. */
  newChat(): void;
  /** The conversation `id` was given a name; '' takes the name away. */
  rename(id: string, title: string): void;
  /** The conversation `id` was deleted, after the person said so. */
  remove(id: string): void;
  /** The search field changed. */
  search(query: string): void;
  /** The chats kept for the document that was at `key` are added to this document's (#1592). */
  attach(key: string): void;
  /** The chats kept for the document that was at `key` were deleted, after the person said so. */
  forget(key: string): void;
  send(text: string): void;
  stop(): void;
  /** An agent was picked, with a model it lists (undefined: its default). */
  pick(agent: string, model: string | undefined | null): void;
  consent(answer: AgentScope | 'no'): void;
  dismiss(): void;
  showLog?: (path: string) => void;
  openPreferences?: (place?: PreferencesPlace) => void;
  /** Asks the message that failed again, of the built-in agent the failure offers (#1595). */
  askInstead?: (agent: string) => void;
  /** Asks the message that failed again, as a failure's Try Again does (#1878). */
  askAgain?: () => void;
  copy(text: string): void;
  /**
   * Keep in Document (#1592): what keeping would do with the answer of `turn`, or its whole exchange,
   * to say it before it is done; and doing it, after the person said yes. Without it, a chat can't
   * keep anything in the document.
   */
  keep?: {
    plan(turn: AskTurn, scope: KeepScope): KeepSummary;
    /** Does it, as `summary` (what the card showed) said: not a plan worked out again. */
    run(turn: AskTurn, scope: KeepScope, summary: KeepSummary): void;
  };
  openLink?: (url: string) => void;
  findFile?: LinkDeps['findFile'];
  /** The panel needs the agents listed again (the menu opened). */
  refreshAgents?: () => void;
  /** What a click on a cited passage does (#1381); without it, citations are text. */
  passages?: ChatPassages;
  /**
   * What became of the changes an Ask's agent suggested, and what a click on one does (#1593).
   * Without it a change is drawn with its words and no state.
   */
  changes?: Pick<ChangeTracker, 'stateOf' | 'show'>;
}

export interface ChatPanel {
  readonly el: HTMLElement;
  render(view: ChatView): void;
  focusComposer(): void;
  /** Puts `text` in the composer, after what is there, unsent: a question kept from elsewhere. */
  addDraft(text: string): void;
  /** What the composer holds, unsent. */
  readonly draft: string;
  /** Draws the state of each change card again, in place: something became of a change (#1593). */
  refreshChanges(): void;
  /** Scrolls to the newest message. */
  reveal(): void;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

const SVG = 'http://www.w3.org/2000/svg';

function glyph(paths: string, size = 14): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.4');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', paths);
  svg.append(path);
  return svg;
}

/** What a change of an Ask did, for its card (#1593). */
const KIND_LABEL = {
  insert: 'Inserted',
  delete: 'Deleted',
  replace: 'Replaced',
  other: 'Changed',
} as const;
/** What became of it, for its card: the state, as a word and a mark. */
const STATE_LABEL: Record<ChangeState, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  rejected: 'Rejected',
  gone: 'Not in the text',
};
const STATE_MARK: Record<ChangeState, string> = {
  pending: 'M8 3.4a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2z',
  accepted: 'M3.2 8.6l3.1 3.1 6.5-7.4',
  rejected: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6',
  gone: 'M4.4 8h7.2',
};

const BACK = 'M9.75 4.25L6 8l3.75 3.75';
const PLUS = 'M8 3.5v9M3.5 8h9';
const SEARCH = 'M7 11.2a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4zM10.2 10.2l3 3';
const DOTS = 'M3.4 8h.01M8 8h.01M12.6 8h.01';
const PENCIL = 'M10.6 3.4l2 2-7.2 7.2-2.7.7.7-2.7z';
const TRASH = 'M3.5 4.8h9M6.4 4.8V3.4h3.2v1.4M4.6 4.8l.5 7.8h5.8l.5-7.8M6.8 7v3.6M9.2 7v3.6';
const UP = 'M8 13V3.5M4 7.2L8 3.2l4 4';
const STOP = 'M4.6 4.6h6.8v6.8H4.6z';
const KEEP = 'M3 3.5h10v7H8l-3 2.5v-2.5H3zM8 5.2v3.2M6.4 6.8h3.2';
const COPY = 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7';

/** The lines the composer grows to before it scrolls. */
const MAX_LINES = 6;

/** The passage an Ask was about, on one line, cut for the column. */
function shortQuote(quote: string): string {
  const flat = quote.replace(/\s+/g, ' ').trim();
  return flat.length > 120 ? `${flat.slice(0, 119).trimEnd()}…` : flat;
}

let count = 0;

export function createChatPanel(handlers: ChatHandlers): ChatPanel {
  addChatStyle();
  const id = `rl-chat-${++count}`;
  const root = el('section', 'rl-chat');
  root.setAttribute('aria-label', 'Chat');
  // The conversation's header: the way back, its title and what it is, and its menu (#1592).
  const head = el('div', 'rl-chat-head');
  const backButton = el('button', 'rl-chat-back');
  backButton.type = 'button';
  backButton.setAttribute('aria-label', 'All chats');
  backButton.append(glyph(BACK, 16));
  backButton.addEventListener('click', () => handlers.back());
  const headText = el('div', 'rl-chat-head-text');
  const headTitle = el('div', 'rl-chat-head-title');
  const headMeta = el('div', 'rl-chat-head-meta');
  headText.append(headTitle, headMeta);
  const headMore = el('button', 'rl-chat-head-more');
  headMore.type = 'button';
  headMore.setAttribute('aria-label', 'More');
  headMore.append(glyph(DOTS, 16));
  head.append(backButton, headText, headMore);
  // The list of the document's conversations: New Chat and Search above, the rows, and a note.
  const list = el('div', 'rl-chat-list');
  const tools = el('div', 'rl-chat-tools');
  const newButton = el('button', 'rl-chat-new');
  newButton.type = 'button';
  newButton.append(glyph(PLUS, 14), document.createTextNode('New Chat'));
  newButton.addEventListener('click', () => handlers.newChat());
  const searchLabel = el('label', 'rl-chat-search');
  const searchField = el('input');
  searchField.type = 'text';
  searchField.placeholder = 'Search';
  searchField.setAttribute('aria-label', 'Search chats');
  searchField.addEventListener('input', () => handlers.search(searchField.value));
  searchLabel.append(glyph(SEARCH, 14), searchField);
  tools.append(newButton, searchLabel);
  const rowsEl = el('div', 'rl-chat-rows');
  rowsEl.setAttribute('role', 'list');
  const none = el('div', 'rl-chat-none');
  // The chats of documents that moved: listed, and attached only when the person says so (#1592).
  const movedEl = el('div', 'rl-chat-moved');
  const privacy = el('div', 'rl-chat-privacy', 'Kept on this Mac, for you alone.');
  list.append(tools, rowsEl, none, movedEl, privacy);
  const log = el('div', 'rl-chat-log');
  log.setAttribute('role', 'log');
  log.setAttribute('aria-label', 'Messages');
  log.tabIndex = 0;
  const empty = el('div', 'rl-chat-empty');
  const live = el('div', 'rl-chat-live');
  /**
   * The history's row of how the last turn ended, when it is the history's last row: the failure's
   * line under the history says it while it shows, so the row is hidden then, and says it again
   * once the line is put away (review of #1929).
   */
  let lastEnded: HTMLElement | null = null;
  live.setAttribute('aria-live', 'polite');
  const jump = el('button', 'rl-chat-jump', 'Jump to latest');
  jump.type = 'button';
  jump.hidden = true;

  const form = el('form', 'rl-chat-composer');
  const field = el('textarea', 'rl-chat-field');
  field.rows = 1;
  field.placeholder = 'Ask about this document';
  field.setAttribute('aria-label', 'Message');
  field.id = `${id}-field`;
  const bar = el('div', 'rl-chat-bar');
  // The agent and its model: the menu Ask's bubble has too (#1379).
  const picker = createAgentMenu({
    pick: (agent, model) => handlers.pick(agent, model),
    opening: () => handlers.refreshAgents?.(),
    done: () => field.focus(),
  });
  const who = picker.button;
  who.classList.add('rl-chat-who');
  const send = el('button', 'rl-chat-send');
  send.type = 'submit';
  bar.append(who, send);
  form.append(field, bar);
  root.append(head, list, log, live, jump, form);

  let view: ChatView = {
    mode: 'chat',
    rows: [],
    query: '',
    canList: false,
    moved: [],
    canAttach: false,
    head: null,
    turns: [],
    pending: null,
    line: null,
    choice: null,
    agents: [],
  };
  /** Whether the log follows the newest message: it does while the person is at its end. */
  let following = true;

  const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 24;
  const toEnd = () => {
    log.scrollTop = log.scrollHeight;
    jump.hidden = true;
  };
  log.addEventListener('scroll', () => {
    following = atEnd();
    if (following) jump.hidden = true;
  });
  jump.addEventListener('click', () => {
    following = true;
    toEnd();
  });

  /** As high as the text, up to its most lines; no scroll bar until it passes them (#1380). */
  const grow = () => fitField(field, MAX_LINES);
  // The next question the agent suggests, or before any answer one of the empty chat's, in gray
  // in the empty field; Tab takes it (#1380).
  const suggestion = attachSuggestion(field, {
    placeholder: () => 'Ask about this document',
    changed: () => grow(),
  });

  const busy = () => view.pending !== null;

  /** The cards drawn now, each with what draws it again. */
  let cards: { paint(): void }[] = [];

  /**
   * One change of an Ask (#1593): what it did, its words, and what became of it (Pending, Accepted,
   * Rejected, or Not in the text), which a click on a pending one shows in the document. Built with
   * `textContent`, as all of the panel is.
   */
  function changeCard(change: AskChange): HTMLElement {
    const card = el('button', 'rl-chat-change');
    card.type = 'button';
    const kind = el('span', 'rl-chat-change-kind', KIND_LABEL[change.kind]);
    const head = el('span', 'rl-chat-change-head');
    const state = el('span', 'rl-chat-change-state');
    head.append(kind);
    const words = el('span', 'rl-chat-change-words');
    if (change.old !== '') words.append(el('del', 'rl-chat-change-old', change.old));
    if (change.old !== '' && change.new !== '') {
      const arrow = el('span', 'rl-chat-change-arrow', '→');
      arrow.setAttribute('aria-hidden', 'true');
      words.append(arrow);
    }
    if (change.new !== '') words.append(el('ins', 'rl-chat-change-new', change.new));
    card.append(head, ...(words.childElementCount > 0 ? [words] : []));
    const said = [KIND_LABEL[change.kind], [change.old, change.new].filter(Boolean).join(' → ')]
      .filter((part) => part !== '')
      .join(': ');
    let shown: ChangeState | null = null;
    const paint = () => {
      const tracker = handlers.changes;
      if (!tracker) {
        shown = null;
        state.remove();
        card.removeAttribute('data-state');
        card.style.removeProperty('--rl-change-color');
        card.setAttribute('aria-label', said);
        card.setAttribute('aria-disabled', 'true');
        return;
      }
      const found = tracker.stateOf(change);
      // A change that is gone from the text keeps what the record kept of it.
      shown = found.state === 'gone' ? (change.state ?? 'gone') : found.state;
      card.dataset['state'] = shown;
      if (found.color > 0)
        card.style.setProperty('--rl-change-color', `var(--rl-author-${found.color})`);
      else card.style.removeProperty('--rl-change-color');
      state.replaceChildren(
        glyph(STATE_MARK[shown], 12),
        document.createTextNode(STATE_LABEL[shown]),
      );
      if (!state.isConnected) head.append(state);
      card.setAttribute('aria-label', `${said}. ${STATE_LABEL[shown]}`);
      if (shown === 'pending') card.removeAttribute('aria-disabled');
      else card.setAttribute('aria-disabled', 'true');
    };
    card.addEventListener('click', () => {
      if (shown === 'pending') handlers.changes?.show(change);
    });
    paint();
    cards.push({ paint });
    return card;
  }

  const submit = () => {
    const text = field.value.trim();
    if (text === '' || busy()) return;
    field.value = '';
    grow();
    following = true;
    handlers.send(text);
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy()) handlers.stop();
    else submit();
  });
  field.addEventListener('input', () => {
    grow();
    paintSend();
  });
  field.addEventListener('keydown', (event) => {
    // Return sends and Shift-Return starts a line; a Return that picks a composed character doesn't.
    // (WebKit sends the Return that confirms a candidate after the composition has ended, as 229.)
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      submit();
    }
  });

  function paintSend(): void {
    send.replaceChildren(glyph(busy() ? STOP : UP, 14));
    const label = busy() ? 'Stop' : 'Send';
    send.setAttribute('aria-label', label);
    send.title = label;
    send.disabled = !busy() && field.value.trim() === '';
    send.classList.toggle('rl-chat-send-stop', busy());
  }

  const actionsOf = (): LiveLineActions => ({
    answer: (answer) => handlers.consent(answer),
    stop: () => handlers.stop(),
    dismiss: () => handlers.dismiss(),
    ...(handlers.showLog ? { showLog: handlers.showLog } : {}),
    ...(handlers.openPreferences ? { openPreferences: handlers.openPreferences } : {}),
    ...(handlers.askInstead ? { askInstead: handlers.askInstead } : {}),
    ...(handlers.askAgain ? { tryAgain: handlers.askAgain } : {}),
  });

  /** The menu of a row or of the header, with its Rename and Delete…, while one is open. */
  let menu: { box: HTMLElement; close(): void } | null = null;
  const closeMenu = () => menu?.close();

  /** A menu item: a mark, and its name. */
  const menuItem = (name: string, mark: string, run: () => void) => {
    const made = el('button', 'rl-chat-menu-item');
    made.type = 'button';
    made.setAttribute('role', 'menuitem');
    made.append(glyph(mark, 14), document.createTextNode(name));
    made.addEventListener('click', run);
    return made;
  };

  /**
   * Opens Rename and Delete… under `anchor`, for the conversation `target`; `rename` puts a field in
   * the title's place. Delete… asks before it does anything.
   */
  function openMenu(
    anchor: HTMLElement,
    target: ChatRow,
    rename: (() => void) | null,
    remove: (id: string) => void = (id) => handlers.remove(id),
    what = 'chat',
  ): void {
    closeMenu();
    const box = el('div', 'rl-chat-menu');
    box.setAttribute('role', 'menu');
    const confirm = () => {
      const ask = el('div', 'rl-chat-confirm');
      ask.append(
        el('div', 'rl-chat-confirm-text', `Delete this ${what}? It can’t be undone.`),
        el('div', 'rl-chat-confirm-title', `“${target.title}”`),
      );
      const row = el('div', 'rl-chat-confirm-row');
      const yes = el('button', 'rl-chat-confirm-yes', 'Delete');
      yes.type = 'button';
      yes.addEventListener('click', () => {
        closeMenu();
        remove(target.id);
      });
      const no = el('button', 'rl-chat-confirm-no', 'Cancel');
      no.type = 'button';
      no.addEventListener('click', () => closeMenu());
      row.append(yes, no);
      ask.append(row);
      box.replaceChildren(ask);
      no.focus();
    };
    if (rename) {
      box.append(
        menuItem('Rename', PENCIL, () => {
          closeMenu();
          rename();
        }),
        el('div', 'rl-chat-menu-rule'),
      );
    }
    box.append(menuItem('Delete…', TRASH, confirm));
    mountMenu(box, anchor);
    box.querySelector<HTMLButtonElement>('.rl-chat-menu-item')?.focus();
  }

  /**
   * Asks whether to keep an answer or the whole exchange in the document, and says where it goes:
   * as a comment thread, on the passage the chat was about or at the top, which goes wherever the
   * file goes. Nothing is kept until a button says so.
   */
  function openKeep(anchor: HTMLElement, turn: AskTurn): void {
    const keep = handlers.keep;
    if (!keep) return;
    closeMenu();
    const box = el('div', 'rl-chat-menu rl-chat-keep');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Keep in Document');
    const ask = el('div', 'rl-chat-confirm');
    const one = keep.plan(turn, 'answer');
    const all = keep.plan(turn, 'exchange');
    const where =
      one.place === 'none'
        ? 'There is no place in this document where a comment can stand.'
        : one.place === 'passage' && one.passage !== undefined
          ? `On \u201c${shortQuote(one.passage)}\u201d`
          : 'At the top of the document';
    ask.append(
      el('div', 'rl-chat-confirm-text', 'Keep in Document'),
      el(
        'div',
        'rl-chat-keep-line',
        'Your question and the answer are written as a comment thread.',
      ),
      el('div', 'rl-chat-keep-line rl-chat-keep-where', where),
      el(
        'div',
        'rl-chat-keep-line rl-chat-keep-warn',
        'A kept chat goes wherever the file goes: anyone who gets the file can read it, and so can their agents.',
      ),
    );
    const row = el('div', 'rl-chat-keep-actions');
    const choose = (scope: KeepScope, label: string, summary: KeepSummary, note?: string) => {
      const button = el('button', 'rl-chat-keep-choice');
      button.type = 'button';
      button.append(el('span', 'rl-chat-keep-label', label));
      if (note !== undefined) button.append(el('span', 'rl-chat-keep-note', note));
      button.addEventListener('click', () => {
        closeMenu();
        keep.run(turn, scope, summary);
      });
      return button;
    };
    // With no place for a comment, nothing is offered to keep.
    if (one.place !== 'none') row.append(choose('answer', 'Keep This Answer', one));
    // The whole exchange is offered when there is more than this answer to it.
    if (all.of > 1 && one.place !== 'none') {
      row.append(
        choose(
          'exchange',
          'Keep the Whole Exchange',
          all,
          all.messages < all.of
            ? `The latest ${all.messages} of ${all.of} messages: a keep is capped.`
            : `${all.messages} messages`,
        ),
      );
    }
    const no = el('button', 'rl-chat-confirm-no', 'Cancel');
    no.type = 'button';
    no.addEventListener('click', () => closeMenu());
    row.append(no);
    ask.append(row);
    box.append(ask);
    mountMenu(box, anchor);
    box.querySelector<HTMLButtonElement>('button')?.focus();
  }

  /** Puts `box` under `anchor`, closed by a click away or Escape. */
  function mountMenu(box: HTMLElement, anchor: HTMLElement): void {
    root.append(box);
    const place = root.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    // Under the anchor, or over it when the anchor is in the lower part of the column, where a
    // menu would run out of the window.
    if (at.bottom - place.top > place.height * 0.6) {
      box.style.bottom = `${Math.round(place.bottom - at.top + 4)}px`;
    } else {
      box.style.top = `${Math.round(at.bottom - place.top + 4)}px`;
    }
    box.style.right = '10px';
    const away = (event: Event) => {
      if (!box.contains(event.target as Node)) closeMenu();
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    };
    const doc = root.ownerDocument;
    doc.addEventListener('mousedown', away, true);
    doc.addEventListener('keydown', keys, true);
    menu = {
      box,
      close() {
        doc.removeEventListener('mousedown', away, true);
        doc.removeEventListener('keydown', keys, true);
        box.remove();
        menu = null;
      },
    };
  }

  /**
   * Puts a field in the place of a title, with the name as it is: Return keeps it (an empty name
   * takes the name away), Escape leaves it as it was, and leaving the field keeps it too.
   */
  function startRename(target: ChatRow, host: HTMLElement, shown: HTMLElement): void {
    const field = el('input', 'rl-chat-rename');
    field.type = 'text';
    field.value = target.title;
    field.setAttribute('aria-label', 'Name of the chat');
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      field.remove();
      shown.hidden = false;
      if (keep) handlers.rename(target.id, field.value);
    };
    field.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    });
    field.addEventListener('blur', () => finish(true));
    shown.hidden = true;
    host.insertBefore(field, shown);
    field.focus();
    field.select();
  }

  /** One conversation of the list: its title and what it is, and its menu on hover. */
  function rowOf(row: ChatRow): HTMLElement {
    const item = el('div', 'rl-chat-row');
    item.setAttribute('role', 'listitem');
    const main = el('button', 'rl-chat-row-main');
    main.type = 'button';
    main.append(
      el('span', 'rl-chat-row-title', row.title),
      el('span', 'rl-chat-row-meta', row.meta),
    );
    main.addEventListener('click', () => handlers.open(row.id));
    const more = el('button', 'rl-chat-row-more');
    more.type = 'button';
    more.setAttribute('aria-label', `More for ${row.title}`);
    more.append(glyph(DOTS, 16));
    more.addEventListener('click', () => openMenu(more, row, () => startRename(row, item, main)));
    item.append(main, more);
    return item;
  }

  function paintList(): void {
    if (searchField.value !== view.query) searchField.value = view.query;
    rowsEl.replaceChildren(...view.rows.map(rowOf));
    const searching = view.query.trim() !== '';
    none.hidden = view.rows.length > 0;
    none.textContent = searching
      ? `No chats match “${view.query.trim()}”.`
      : 'No chats yet. Select text and choose Ask, or start a New Chat.';
    paintMoved();
  }

  /** One chat of a document that moved: its name, what it holds, Attach, and its ⋯ with Delete…. */
  function movedRowOf(row: MovedRow): HTMLElement {
    const item = el('div', 'rl-chat-row rl-chat-moved-row');
    item.setAttribute('role', 'listitem');
    const main = el('div', 'rl-chat-row-main');
    main.append(
      el('span', 'rl-chat-row-title', row.name),
      el('span', 'rl-chat-row-meta', row.meta),
    );
    item.append(main);
    if (view.canAttach) {
      const attach = el('button', 'rl-chat-attach', 'Attach');
      attach.type = 'button';
      attach.setAttribute('aria-label', `Attach the chats of ${row.name} to this document`);
      attach.addEventListener('click', () => handlers.attach(row.key));
      item.append(attach);
    }
    const more = el('button', 'rl-chat-row-more');
    more.type = 'button';
    more.setAttribute('aria-label', `More for ${row.name}`);
    more.append(glyph(DOTS, 16));
    more.addEventListener('click', () =>
      openMenu(
        more,
        { id: row.key, title: row.name, meta: row.meta },
        null,
        (key) => handlers.forget(key),
        'moved document’s chats',
      ),
    );
    item.append(more);
    return item;
  }

  function paintMoved(): void {
    movedEl.hidden = view.moved.length === 0;
    if (view.moved.length === 0) {
      movedEl.replaceChildren();
      return;
    }
    const rows = el('div', 'rl-chat-rows');
    rows.setAttribute('role', 'list');
    rows.append(...view.moved.map(movedRowOf));
    movedEl.replaceChildren(
      el('div', 'rl-chat-moved-head', 'Chats for documents that moved'),
      el(
        'div',
        'rl-chat-moved-note',
        view.canAttach
          ? 'Their files aren’t where they were. Attach one to this document to read it here.'
          : 'Their files aren’t where they were. Save this document to attach one to it.',
      ),
      rows,
    );
  }

  function paintHead(): void {
    backButton.hidden = !view.canList;
    const named = view.head;
    headTitle.textContent = named?.title ?? 'New chat';
    headMeta.textContent = named?.meta ?? '';
    headMeta.hidden = named === null;
    headMore.hidden = named === null;
    headMore.onclick = () => {
      if (!named) return;
      openMenu(headMore, named, () => startRename(named, headText, headTitle));
    };
  }

  function message(turn: AskTurn): HTMLElement[] {
    const mine = el('div', 'rl-chat-msg rl-chat-mine');
    // An Ask's turn says which passage it was about.
    if (turn.about !== undefined) {
      const about = el('div', 'rl-chat-about');
      about.append(
        el('span', 'rl-chat-about-label', 'Asked about'),
        el('span', 'rl-chat-about-quote', `“${shortQuote(turn.about)}”`),
      );
      mine.classList.add('rl-chat-mine-about');
      mine.append(about);
    }
    mine.append(el('div', 'rl-chat-bubble', turn.question.trim() === '' ? EXPLAIN : turn.question));
    if (turn.ended !== undefined) {
      const over = el(
        'div',
        'rl-chat-msg rl-chat-ended',
        turn.ended === 'stopped' ? 'Stopped.' : `Couldn’t answer: ${turn.answer}`,
      );
      return [mine, over];
    }
    const theirs = el('div', 'rl-chat-msg rl-chat-theirs');
    const name = turn.model ? `${turn.agent.name} · ${modelName(turn)}` : turn.agent.name;
    theirs.append(el('div', 'rl-chat-from', name));
    // An answer cites its passages with [1] and a Sources list: the list is drawn apart, and both
    // are links to the passages (#1381), worked out as they are drawn, so in a chat read again later
    // too.
    const parsed = parseAnswer(turn.answer);
    const body = renderMarkdown(parsed.body, {
      openLink: handlers.openLink,
      findFile: handlers.findFile,
    });
    theirs.append(body);
    const list = linkSources(body, parsed.sources, handlers.passages);
    if (list) theirs.append(list);
    // The changes the agent suggested, with what became of each (#1593).
    if (turn.changes !== undefined && turn.changes.length > 0) {
      const made = el('div', 'rl-chat-changes');
      made.append(...turn.changes.map(changeCard));
      theirs.append(made);
    }
    const row = el('div', 'rl-chat-hover');
    const copy = el('button', 'rl-chat-act');
    copy.type = 'button';
    copy.title = 'Copy';
    copy.setAttribute('aria-label', 'Copy the answer');
    copy.append(glyph(COPY, 14));
    copy.addEventListener('click', () => handlers.copy(turn.answer));
    row.append(copy);
    if (handlers.keep) {
      const keepButton = el('button', 'rl-chat-act');
      keepButton.type = 'button';
      keepButton.title = 'Keep in Document…';
      keepButton.setAttribute('aria-label', 'Keep in Document');
      keepButton.append(glyph(KEEP, 14));
      keepButton.addEventListener('click', () => openKeep(keepButton, turn));
      row.append(keepButton);
    }
    theirs.append(row);
    return [mine, theirs];
  }

  function modelName(turn: AskTurn): string {
    const listed = view.agents
      .find((agent) => agent.id === turn.agent.id)
      ?.models?.find((model) => model.id === turn.model);
    return listed?.name ?? turn.model ?? '';
  }

  const SUGGESTIONS = [
    'Summarize this document in a few lines',
    'What is unclear, or missing?',
    'List the open comments, and what each asks',
  ];

  function paintEmpty(): HTMLElement {
    empty.replaceChildren(
      el('div', 'rl-chat-empty-title', 'Talk to your agent about this document'),
      el(
        'div',
        'rl-chat-empty-line',
        'It reads the document as it is now, with its comments and changes. Nothing it says is written into the file.',
      ),
    );
    const list = el('div', 'rl-chat-suggestions');
    for (const text of SUGGESTIONS) {
      const button = el('button', 'rl-chat-suggestion', text);
      button.type = 'button';
      button.addEventListener('click', () => {
        field.value = text;
        grow();
        paintSend();
        field.focus();
      });
      list.append(button);
    }
    empty.append(list);
    return empty;
  }

  function paintPicker(): void {
    picker.render({
      choice: view.choice,
      agents: view.agents,
      defaultAgent: view.defaultAgent,
      ...(view.unavailable === undefined ? {} : { unavailable: view.unavailable }),
      disabled: busy(),
    });
  }

  function paintLive(): void {
    const line = view.line;
    if (lastEnded) lastEnded.hidden = line?.kind === 'failed';
    if (line === null) {
      live.replaceChildren();
      return;
    }
    live.replaceChildren(renderLiveLine(line, actionsOf()));
  }

  return {
    el: root,
    render(next) {
      const was = view;
      view = next;
      const listing = next.mode === 'list';
      list.hidden = !listing;
      head.hidden = listing;
      log.hidden = listing;
      live.hidden = listing;
      form.hidden = listing;
      if (listing) {
        jump.hidden = true;
        closeMenu();
        paintList();
        return;
      }
      if (was.mode !== next.mode || was.head?.id !== next.head?.id) closeMenu();
      paintHead();
      const changed =
        was.turns !== next.turns ||
        was.pending !== next.pending ||
        was.mode !== next.mode ||
        was.head?.id !== next.head?.id;
      if (changed) {
        cards = [];
        const rows: HTMLElement[] = [];
        if (next.turns.length === 0 && next.pending === null) rows.push(paintEmpty());
        for (const turn of next.turns) rows.push(...message(turn));
        if (next.pending !== null) {
          const mine = el('div', 'rl-chat-msg rl-chat-mine');
          mine.append(el('div', 'rl-chat-bubble', next.pending));
          rows.push(mine);
        }
        const before = log.scrollTop;
        log.replaceChildren(...rows);
        const last = log.lastElementChild;
        lastEnded =
          last instanceof HTMLElement && last.classList.contains('rl-chat-ended') ? last : null;
        if (following) toEnd();
        else {
          log.scrollTop = before;
          jump.hidden = false;
        }
      }
      paintLive();
      // The last answer's suggestion, or before any answer the empty chat's first.
      const answered = next.turns.filter((turn) => turn.ended === undefined);
      suggestion.set(
        answered.length === 0 ? (SUGGESTIONS[0] ?? null) : (answered.at(-1)?.next ?? null),
      );
      paintPicker();
      paintSend();
      if (following) toEnd();
    },
    get draft() {
      return field.value;
    },
    focusComposer() {
      field.focus();
    },
    addDraft(text) {
      const kept = field.value.trimEnd();
      field.value = kept === '' ? text : `${kept}\n\n${text}`;
      grow();
      paintSend();
    },
    refreshChanges() {
      for (const card of cards) card.paint();
    },
    reveal() {
      following = true;
      toEnd();
    },
    destroy() {
      closeMenu();
      picker.destroy();
      suggestion.destroy();
      root.remove();
    },
  };
}
