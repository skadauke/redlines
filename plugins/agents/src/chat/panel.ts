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
import { renderMarkdown } from './markdown.ts';
import { type ChatPassages, linkSources } from './sources.ts';
import { addChatStyle } from './styles.ts';

interface ChatView {
  /** What the chat is about, shown at its head: the document's name. */
  title: string;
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

interface ChatHandlers {
  send(text: string): void;
  stop(): void;
  /** An agent was picked, with a model it lists (undefined: its default). */
  pick(agent: string, model: string | undefined | null): void;
  consent(answer: AgentScope | 'no'): void;
  dismiss(): void;
  showLog?: (path: string) => void;
  openPreferences?: () => void;
  copy(text: string): void;
  openLink?: (url: string) => void;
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

const UP = 'M8 13V3.5M4 7.2L8 3.2l4 4';
const STOP = 'M4.6 4.6h6.8v6.8H4.6z';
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
  const title = el('div', 'rl-chat-title');
  const log = el('div', 'rl-chat-log');
  log.setAttribute('role', 'log');
  log.setAttribute('aria-label', 'Messages');
  log.tabIndex = 0;
  const empty = el('div', 'rl-chat-empty');
  const live = el('div', 'rl-chat-live');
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
  root.append(title, log, live, jump, form);

  let view: ChatView = {
    title: '',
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
  });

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
    const body = renderMarkdown(
      parsed.body,
      handlers.openLink ? { openLink: handlers.openLink } : {},
    );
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
      title.textContent = next.title;
      const changed =
        was.turns !== next.turns || was.pending !== next.pending || was.title !== next.title;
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
      picker.destroy();
      suggestion.destroy();
      root.remove();
    },
  };
}
