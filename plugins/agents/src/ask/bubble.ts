// The bubble (issue #324): the box the question is typed in, then the question, the agent's live
// line while it works (what it is doing, with Stop, or the first-run question, or why it failed), the
// answer, and under it the actions and a field for a follow-up. It is a note's look: a thin border,
// the interface font, and the review interface's own buttons and hints. It knows nothing of the
// editor: `ask.ts` gives it what the session says, and what each button does.
//
// The exchange is a live region, which says what is added to it: so a turn that is drawn stays the
// same node, and a new question is added after it, and its answer to it, and nothing that was said is
// taken away and put back, which a screen reader would say again.

import type { AgentInfo, AgentScope } from '@redlines/plugin-api';
import { icon } from '@redlines/review';
import { createAgentMenu } from '../agent-menu.ts';
import { attachSuggestion, fitField } from '../field.ts';
import type { PreferencesPlace } from '../failure.ts';
import type { LinkDeps } from '../links.ts';
import { fitStatus, renderLiveLine, type LiveLineActions } from '../live-line.ts';
import type { LiveLine } from '../runs.ts';
import { askIcon, type AskIconName } from './icons.ts';
import { leastHeight } from './least.ts';
import { renderAnswer } from './render.ts';
import { EXPLAIN, type AskChoice, type AskReach, type AskTurn } from './session.ts';
import { noteScale } from './place.ts';
import { addStyle, BUBBLE_MAX_WIDTH, BUBBLE_MIN_HEIGHT, BUBBLE_MIN_WIDTH } from './styles.ts';

/**
 * The size the person gave the bubble by its edges (#1378): its width at the theme's own size, so
 * that it follows the text size as the notes do, and the most it grows to, in pixels of the window,
 * or null for about half the window.
 */
export interface BubbleSize {
  width: number;
  height: number | null;
}

/** What the bubble shows. */
export interface BubbleView {
  turns: readonly AskTurn[];
  /** The question being answered, or null. */
  pending: string | null;
  /** What the run shows, or null. */
  line: LiveLine | null;
  /** What the field starts with when it comes back after a stop or a failure. */
  draft: string;
  /** Who answers next and with which model: shown at the lower left, with a picker. */
  choice?: AskChoice | null;
  /** The agents the picker lists (#1379); without them it lists the one that answers. */
  agents?: readonly AgentInfo[];
  /** The agent Preferences chose, by id, which the picker marks. */
  defaultAgent?: string | undefined;
  /** Whether Open in New Window is offered: the host can open a window with text. */
  canOpenWindow: boolean;
  /** Whether Open in Chat is offered: the document's chat is in the window (#1194). */
  canOpenChat?: boolean;
  /** The question of changes outside the selection, while it waits for the person (#1593). */
  reach?: AskReach | null;
  /** The changes the agent suggested, for the person to decide (#1593); null shows none. */
  changes?: AskChangesView | null;
  /**
   * The author color the document gives the agent whose changes these are (#1593), for the dots
   * of the question and the list: the slot of `rl-author-N`; gray (0) where it is not known.
   */
  agentColor?: number;
}

/** What the bubble says of the changes its agents suggested: those undecided, or what was done. */
export interface AskChangesView {
  /** Whose changes they are, for the note under them. */
  agentName: string;
  /** How many are left to decide. */
  pending: number;
  /** With none left, what the person did with them, or null when that is not known to Ask. */
  decided: 'accepted' | 'rejected' | null;
}

interface BubbleHandlers extends LinkDeps {
  /** The field was submitted: a question, or a follow-up, possibly empty. */
  submit(text: string): void;
  /** The close button. */
  close(): void;
  /** The answer to the question of changes outside the selection (#1593). */
  answerReach?: (answer: 'allow' | 'selection') => void;
  /** Accept or Reject on the changes listed, all of them (#1593). */
  decideChanges?: (decision: 'accept' | 'reject') => void;
  /** Show on the changes listed: the text where the next one is. */
  showChange?: () => void;
  stop(): void;
  /** An agent and its model were picked in the menu; undefined is the agent's default model. */
  pick?: (agent: string, model: string | undefined | null) => void;
  /** The agent menu is opening: the host may list the agents again. */
  listAgents?: () => void;
  /** The field's text changed: the picker follows the agent it names (#837). */
  typing?: (text: string) => void;
  consent(answer: AgentScope | 'no'): void;
  dismiss(): void;
  showLog?: (path: string) => void;
  /** Opens Preferences › Agents, for a failure they can put right. */
  openPreferences?: (place?: PreferencesPlace) => void;
  /**
   * Asks the question that failed again, of the built-in agent the failure offers (#1595): returns
   * the question it asked, or null when there was none.
   */
  askInstead?: (agent: string) => string | null;
  /**
   * Asks the question that failed again, as a failure's Try Again does (#1878): returns the
   * question it asked, or null when there was none.
   */
  askAgain?: () => string | null;
  makeComment(): void;
  openWindow(): void;
  /** Opens the sidebar at the chat, where this exchange is. */
  openChat?: () => void;
  copy(): void;
  /** Whether the passage `quote` is in the document now. */
  has(quote: string): boolean;
  /** Shows the passage `quote` in the document. */
  show(quote: string): void;
  /** The bubble changed size: the host places it again. */
  resized(): void;
  /**
   * The person is moving the bubble by its top edge (#1590): where it goes, in the editor's
   * scroller, from where it was when they took hold of it, by how far the pointer has gone. The
   * host puts it there and keeps it there.
   */
  moved?: (at: { left: number; top: number }) => void;
  /** The person let go of an edge they resized the bubble by: the size to keep. */
  sized?: (size: BubbleSize) => void;
  /** Gives the field its helpers, such as the @ picker; returns a function that takes them away. */
  attachToField?: (field: HTMLTextAreaElement) => () => void;
  /** Puts the keyboard back in the document. */
  focusDocument(): void;
}

export interface Bubble {
  readonly el: HTMLElement;
  render(view: BubbleView): void;
  /** Puts the keyboard in the field, if it is showing. */
  focusField(options?: FocusOptions): void;
  /** Whether the field has text the person typed. */
  readonly written: boolean;
  /** What the field holds, unsent. */
  readonly draft: string;
  /** Gives the bubble the size the person chose before, or its own (null). */
  setSize(size: BubbleSize | null): void;
  destroy(): void;
}

let count = 0;

/** The lines the question field grows to before it scrolls. */
const FIELD_LINES = 8;

/** What takes back the agent's changes, as the person's keyboard names it. */
const UNDO_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘Z' : 'Ctrl+Z';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (className) made.className = className;
  return made;
}

/** The question as the bubble shows it: what was typed, or what an empty one means. */
const shownQuestion = (question: string) => (question.trim() === '' ? EXPLAIN : question.trim());

export function createBubble(handlers: BubbleHandlers): Bubble {
  addStyle();
  const root = el('div', 'rl-qa');
  const win = root.ownerDocument.defaultView ?? window;
  root.id = `rl-qa-${++count}`;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Ask');
  // Nothing in the bubble takes the keyboard from the field by a press of the mouse, and a press
  // in its padding goes nowhere.
  const exchange = el('div', 'rl-qa-exchange');
  // An answer is said when it comes, to VoiceOver as to the eye.
  exchange.setAttribute('aria-live', 'polite');
  const live = el('div', 'rl-qa-live');
  // The question of changes outside the selection, under the answer (#1593).
  const reachCard = el('div', 'rl-qa-reach');
  reachCard.setAttribute('role', 'group');
  reachCard.hidden = true;
  const actions = el('div', 'rl-qa-actions');
  // The changes the agent suggested, which the person decides here (#1593).
  const changesBox = el('div', 'rl-qa-changes');
  changesBox.setAttribute('role', 'group');
  changesBox.setAttribute('aria-label', 'Suggested changes');
  changesBox.setAttribute('aria-live', 'polite');
  changesBox.hidden = true;
  const composer = el('div', 'rl-note-box rl-qa-composer');
  const field = el('textarea');
  field.rows = 1;
  field.setAttribute('aria-label', 'Question');
  const row = el('div', 'rl-note-box-row');
  const button = (label: string, run: () => void, className = 'rl-note-button') => {
    const made = el('button', className);
    made.type = 'button';
    made.textContent = label;
    made.addEventListener('mousedown', (event) => event.preventDefault());
    made.addEventListener('click', run);
    return made;
  };
  const askButton = button('Ask', () => submit());
  askButton.title = 'Ask (Return)';
  // Who answers, and the model that runs, at the lower left (#507): the menu of the agents, with
  // each one's models in a submenu, as the chat panel has (#1379).
  const picker = createAgentMenu(
    {
      pick: (agent, model) => handlers.pick?.(agent, model),
      opening: () => handlers.listAgents?.(),
      // The keyboard goes back to the field, for the question.
      done: () => field.focus({ preventScroll: true }),
    },
    root.ownerDocument,
  );
  const who = picker.button;
  who.classList.add('rl-qa-who');
  who.hidden = true;
  row.append(who, askButton);
  // The row comes first, and the field is drawn above it (`order` in the styles): Tab never leaves
  // the field (below), and Shift-Tab reaches Ask and then the agent's menu, from the keyboard.
  composer.append(row, field);
  // The bubble stays until it is closed, here or by Esc (#1378): a press elsewhere leaves it.
  const closeButton = el('button', 'rl-note-icon rl-qa-close');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Close');
  const closeHint = el('span', 'rl-hint');
  closeHint.textContent = 'Close (Esc)';
  closeHint.setAttribute('aria-hidden', 'true');
  closeButton.append(icon('close', 14), closeHint);
  closeButton.addEventListener('mousedown', (event) => event.preventDefault());
  closeButton.addEventListener('click', () => handlers.close());
  // The top edge takes hold of the bubble to move it, and has the grabbing hand while it is held.
  const grip = el('div', 'rl-qa-grip');
  grip.setAttribute('aria-hidden', 'true');
  grip.addEventListener('pointerdown', (event) => grab(event, grip));
  root.append(
    closeButton,
    exchange,
    live,
    reachCard,
    actions,
    changesBox,
    composer,
    ...edges(),
    grip,
  );

  /** The size the person gave the bubble, or null for its own. */
  let chosen: BubbleSize | null = null;
  const applySize = () => {
    root.style.width = chosen ? `calc(${chosen.width}px * var(--rl-note-scale, 1))` : '';
    root.style.maxHeight =
      chosen?.height != null ? `min(${chosen.height}px, calc(100vh - 32px))` : '';
  };

  /**
   * The right edge, the bottom edge and their corner, which resize the bubble: its width, and the
   * most it grows to before its exchange scrolls. A drag keeps the bubble in the window.
   */
  function edges(): HTMLElement[] {
    const made = (name: 'right' | 'bottom' | 'corner') => {
      const edge = el('div', `rl-qa-edge rl-qa-edge-${name}`);
      edge.setAttribute('aria-hidden', 'true');
      edge.addEventListener('pointerdown', (event) =>
        drag(event, edge, name !== 'bottom', name !== 'right'),
      );
      return edge;
    };
    return [made('right'), made('bottom'), made('corner')];
  }

  function drag(event: PointerEvent, edge: HTMLElement, across: boolean, down: boolean): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const box = root.getBoundingClientRect();
    const scale = noteScale(root);
    const start = { x: event.clientX, y: event.clientY };
    const from: BubbleSize = { width: box.width / scale, height: chosen?.height ?? null };
    try {
      edge.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that is gone already: the window hears its moves all the same.
    }
    const clamp = (value: number, least: number, most: number) =>
      Math.min(Math.max(value, least), Math.max(least, most));
    // What the bubble holds now, for the lowest it can be made (#1589).
    holdLeast();
    const move = (moved: PointerEvent) => {
      const next: BubbleSize = { ...(chosen ?? from) };
      if (across) {
        const room = (win.innerWidth - 16 - box.left) / scale;
        next.width = Math.round(
          clamp(
            from.width + (moved.clientX - start.x) / scale,
            BUBBLE_MIN_WIDTH,
            Math.min(BUBBLE_MAX_WIDTH, room),
          ),
        );
        chosen = next;
        applySize();
        // At the new width the field's text wraps again, and what the bubble holds with it.
        refit();
      }
      if (down) {
        next.height = Math.round(
          clamp(
            box.height + moved.clientY - start.y,
            Math.max(BUBBLE_MIN_HEIGHT, least),
            win.innerHeight - 32,
          ),
        );
      }
      chosen = next;
      applySize();
      handlers.resized();
    };
    const end = () => {
      win.removeEventListener('pointermove', move, true);
      win.removeEventListener('pointerup', end, true);
      win.removeEventListener('pointercancel', end, true);
      if (chosen) handlers.sized?.(chosen);
    };
    win.addEventListener('pointermove', move, true);
    win.addEventListener('pointerup', end, true);
    win.addEventListener('pointercancel', end, true);
  }

  /**
   * The bubble moves with the pointer from its top edge, as Find's bar does from any part of it
   * that isn't a control. It says where it goes, in the scroller's coordinates, and the host
   * keeps it there (#1590).
   */
  function grab(event: PointerEvent, edge: HTMLElement): void {
    if (event.button !== 0 || !handlers.moved) return;
    event.preventDefault();
    const win = root.ownerDocument.defaultView ?? window;
    const start = { x: event.clientX, y: event.clientY };
    const from = { left: parseFloat(root.style.left) || 0, top: parseFloat(root.style.top) || 0 };
    try {
      edge.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that is gone already: the window hears its moves all the same.
    }
    root.classList.add('rl-qa-moving');
    const move = (moved: PointerEvent) =>
      handlers.moved?.({
        left: from.left + moved.clientX - start.x,
        top: from.top + moved.clientY - start.y,
      });
    const end = () => {
      win.removeEventListener('pointermove', move, true);
      win.removeEventListener('pointerup', end, true);
      win.removeEventListener('pointercancel', end, true);
      root.classList.remove('rl-qa-moving');
    };
    win.addEventListener('pointermove', move, true);
    win.addEventListener('pointerup', end, true);
    win.addEventListener('pointercancel', end, true);
  }

  const submit = () => {
    const text = field.value;
    field.value = '';
    size();
    handlers.submit(text);
  };
  /**
   * The least height the bubble can have now (#1589): the room its field, its agent row and the
   * rest need, and a few lines of its exchange. It is the box's `min-height`, which wins over the
   * most the bubble grows to: made smaller than that, it keeps its question and answer in view
   * and its field and agent row inside, instead of squeezing the exchange away and letting them
   * hang out over the text behind. It is the lowest a drag of the bottom edge goes.
   */
  let least = 0;
  const holdLeast = () => {
    least = leastHeight(root, exchange, [live, actions, composer], noteScale(root));
    root.style.minHeight = least > 0 ? `min(${least}px, calc(100vh - 32px))` : '';
  };
  /** The field as high as its text, up to its most lines, and no scroll bar until it passes them (#1380). */
  const refit = () => {
    fitField(field, FIELD_LINES);
    holdLeast();
  };
  const size = () => {
    refit();
    handlers.resized();
  };
  // A window of another size or zoom wraps the text again.
  win.addEventListener('resize', refit);
  field.addEventListener('input', () => {
    size();
    handlers.typing?.(field.value);
  });
  field.addEventListener('keydown', (event) => {
    // A key during composition belongs to the input method.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      submit();
    }
    // Escape is the whole bubble's: the document hears it (ask.ts), unless the @ picker took it.
  });
  // The next question the agent suggests, in gray in the empty field; Tab takes it (#1380). It
  // hears its keys before the @ picker, which only opens on text the field holds.
  let placeholder = 'Ask about this, or press Return';
  const suggestion = attachSuggestion(field, {
    placeholder: () => placeholder,
    changed: () => size(),
  });
  // Tab stays in the question's field, as Stephan asked (#1380): it takes a suggestion when one
  // shows, and does nothing otherwise. It never moves on to the agent's menu; Shift-Tab does.
  field.addEventListener('keydown', (event) => {
    const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
    if (event.key === 'Tab' && plain && !event.isComposing) event.preventDefault();
  });
  const detachField = handlers.attachToField?.(field) ?? null;

  /**
   * The question that failed was asked again, from the failure's line. It came back into the field
   * when it failed, to be asked once more: it is asked, so it goes, and is not asked twice. What
   * the person has written since stays.
   */
  const asked = (question: string | null) => {
    if (question !== null && field.value.trim() === question.trim()) {
      field.value = '';
      size();
    }
  };

  const liveActions: LiveLineActions = {
    answer: (answer) => handlers.consent(answer),
    stop: () => handlers.stop(),
    dismiss: () => handlers.dismiss(),
    ...(handlers.showLog ? { showLog: (path) => handlers.showLog?.(path) } : {}),
    ...(handlers.openPreferences
      ? { openPreferences: (place) => handlers.openPreferences?.(place) }
      : {}),
    ...(handlers.askInstead
      ? { askInstead: (agent: string) => asked(handlers.askInstead?.(agent) ?? null) }
      : {}),
    ...(handlers.askAgain ? { tryAgain: () => asked(handlers.askAgain?.() ?? null) } : {}),
    focusDocument: () => handlers.focusDocument(),
  };

  /** The icon button of an action, named by a hint on hover as a note's icons are. */
  const action = (label: string, icon: AskIconName, run: () => void) => {
    const made = el('button', 'rl-note-icon');
    made.type = 'button';
    made.setAttribute('aria-label', label);
    const hint = el('span', 'rl-hint');
    hint.textContent = label;
    hint.setAttribute('aria-hidden', 'true');
    made.append(askIcon(icon), hint);
    made.addEventListener('mousedown', (event) => event.preventDefault());
    made.addEventListener('click', run);
    return made;
  };

  const webNote = () => {
    const note = el('div', 'rl-qa-web');
    note.textContent = 'Used the web for this answer.';
    return note;
  };

  /** The agents the menu lists now, which name the models an answer was written with. */
  let agentsNow: readonly AgentInfo[] = [];

  /** The model that wrote an answer, as its agent lists it, for the line over the answer (#1595). */
  const modelOf = ({ agent, model }: AskTurn): string | null =>
    model === undefined
      ? null
      : (agentsNow.find(({ id }) => id === agent.id)?.models?.find(({ id }) => id === model)
          ?.name ?? model);

  /** What the card shows now, to draw it again only when it changes. */
  let reachShown = '';
  /** The question of changes the agent made outside the selection, which are held (#1593). */
  const drawReach = (reach: AskReach | null, color: number) => {
    reachCard.hidden = reach === null;
    const wanted = reach === null ? '' : `${reach.agentName}\n${reach.count}\n${color}`;
    if (wanted === reachShown) return;
    reachShown = wanted;
    if (reach === null) return reachCard.replaceChildren();
    const title = el('div', `rl-qa-reach-title rl-author-${color}`);
    const dot = el('span', 'rl-dot');
    const words = el('span');
    words.textContent = `${reach.agentName} wants to change ${reach.count} more ${reach.count === 1 ? 'paragraph' : 'paragraphs'}. Allow?`;
    title.append(dot, words);
    const note = el('div', 'rl-qa-reach-note');
    note.textContent = 'They are outside your selection. Changes stay suggestions you can reject.';
    const answers = el('div', 'rl-qa-reach-answers');
    answers.append(
      button('Allow', () => handlers.answerReach?.('allow'), 'rl-qa-reach-allow'),
      button('Only the Selection', () => handlers.answerReach?.('selection'), ''),
    );
    reachCard.replaceChildren(title, note, answers);
  };

  /** What the list shows now, to draw it again only when it changes. */
  let changesShown = '';
  /** The changes the agent suggested: how many are left, with Accept, Reject and Show (#1593). */
  const drawChanges = (changes: AskChangesView | null, color: number) => {
    const shown = changes !== null && (changes.pending > 0 || changes.decided !== null);
    changesBox.hidden = !shown;
    const wanted = !shown
      ? ''
      : `${changes.agentName}\n${changes.pending}\n${changes.decided}\n${color}`;
    if (wanted === changesShown) return;
    changesShown = wanted;
    if (!shown) return changesBox.replaceChildren();
    const title = el('div', 'rl-qa-changes-title');
    const note = el('div', 'rl-qa-changes-note');
    if (changes.pending === 0) {
      title.append(
        icon(changes.decided === 'rejected' ? 'reject' : 'accept', 14),
        document.createTextNode(changes.decided === 'rejected' ? 'Rejected' : 'Accepted'),
      );
      note.textContent = `${UNDO_KEY} takes it back.`;
      return changesBox.replaceChildren(title, note);
    }
    const many = changes.pending !== 1;
    title.classList.add(`rl-author-${color}`);
    title.append(
      el('span', 'rl-dot'),
      document.createTextNode(`${changes.pending} suggested ${many ? 'changes' : 'change'}`),
    );
    const row = el('div', 'rl-qa-changes-row');
    const decide = (label: string, name: 'accept' | 'reject') => {
      const made = button('', () => handlers.decideChanges?.(name), 'rl-qa-decide');
      made.append(icon(name, 14), document.createTextNode(label));
      return made;
    };
    row.append(
      decide('Accept', 'accept'),
      decide('Reject', 'reject'),
      button('Show', () => handlers.showChange?.(), 'rl-qa-changes-show'),
    );
    note.textContent = many
      ? `${changes.agentName}’s changes are tracked changes in the text. ${UNDO_KEY} takes them back.`
      : `${changes.agentName}’s change is a tracked change in the text. ${UNDO_KEY} takes it back.`;
    changesBox.replaceChildren(title, row, note);
  };

  /**
   * The agent's name over its answer, with the model that wrote it, and the answer: what a question
   * is answered with. Who answered is said on every answer, whichever agent the next one goes to.
   */
  const answerOf = (turn: AskTurn): Node[] => {
    const { answer, agent, web } = turn;
    const head = el('div', 'rl-note-head rl-author-0');
    const dot = el('span', 'rl-dot');
    const name = el('span', 'rl-note-name');
    const model = modelOf(turn);
    name.textContent = model === null ? agent.name : `${agent.name} · ${model}`;
    head.append(dot, name);
    return [
      head,
      renderAnswer(answer, {
        has: (quote) => handlers.has(quote),
        show: (quote) => handlers.show(quote),
        openLink: handlers.openLink,
        findFile: handlers.findFile,
      }),
      // Said when the agent used the web for this answer (#529), so that its sources are read as such.
      ...(web === true ? [webNote()] : []),
    ];
  };

  /** A turn as it is drawn: its question, and its answer once it has one. */
  interface ShownTurn {
    /** The turn it shows, or null while its question waits for an answer. */
    turn: AskTurn | null;
    /** The question that is waiting, to tell it from another. */
    waiting: string;
    block: HTMLElement;
    asked: HTMLElement;
  }
  const shownTurns: ShownTurn[] = [];

  const drawTurn = (turn: AskTurn | null, question: string): ShownTurn => {
    const block = el('div', 'rl-qa-turn');
    const asked = el('div', 'rl-qa-question');
    asked.textContent = shownQuestion(question);
    block.append(asked);
    if (turn) block.append(...answerOf(turn));
    return { turn, waiting: question, block, asked };
  };

  /**
   * Makes the exchange show `turns` and the question `pending`, changing no more of it than has
   * changed: a turn that is drawn is kept as it is; a question that has its answer now gets the
   * answer added to it; whatever is new is added at the end. Anything else (which the session never
   * does) is drawn again from there on.
   */
  const drawExchange = (turns: readonly AskTurn[], pending: string | null) => {
    const wanted = [
      ...turns.map((turn) => ({ turn, question: turn.question })),
      ...(pending === null ? [] : [{ turn: null, question: pending }]),
    ];
    let at = 0;
    for (const { turn, question } of wanted) {
      const have = shownTurns[at];
      if (have && turn !== null && have.turn === turn) {
        // As it is.
      } else if (have && turn === null && have.turn === null && have.waiting === question) {
        // The same question, still waiting.
      } else if (have && turn !== null && have.turn === null) {
        // The question that was waiting has its answer: the answer is added to it.
        have.turn = turn;
        const asked = shownQuestion(turn.question);
        if (have.asked.textContent !== asked) have.asked.textContent = asked;
        have.block.append(...answerOf(turn));
      } else {
        break;
      }
      at++;
    }
    for (const gone of shownTurns.splice(at)) gone.block.remove();
    const added = wanted.slice(at);
    for (const { turn, question } of added) {
      const made = drawTurn(turn, question);
      shownTurns.push(made);
      exchange.append(made.block);
    }
    // A new question comes into view at the top of the exchange, where its answer will follow.
    const newest = shownTurns.at(-1);
    if (added.length > 0 && newest && shownTurns.length > 1) {
      exchange.scrollTop = newest.block.offsetTop - exchange.offsetTop;
    }
  };

  /** What `live` shows now, to change a running line in place. */
  let liveLine: LiveLine | null = null;
  let wasComposing = false;

  return {
    el: root,
    get written() {
      return field.value.trim() !== '';
    },
    get draft() {
      return field.value;
    },
    render(view) {
      agentsNow = view.agents ?? [];
      // The keyboard was in the bubble, or was lost when the field went away to make room for the
      // answer: it goes back to the field when it returns.
      const active = root.ownerDocument.activeElement;
      const keyboardHere = !active || active === root.ownerDocument.body || root.contains(active);
      const working = view.pending !== null;
      const answered = view.turns.length > 0;
      drawExchange(view.turns, view.pending);
      root.classList.toggle('rl-qa-fresh', !answered && !working);

      // The live line: a running one changes its words in place, so its dot keeps its pulse and
      // Stop keeps the keyboard.
      const next = view.line;
      const drawn = live.firstElementChild;
      const text = drawn?.querySelector('.rl-live-line-text');
      if (
        liveLine?.kind === 'running' &&
        next?.kind === 'running' &&
        liveLine.agent === next.agent &&
        text
      ) {
        text.textContent = fitStatus(next.status);
        text.setAttribute('title', next.status.replace(/\s+/g, ' ').trim());
      } else {
        live.replaceChildren(...(next ? [renderLiveLine(next, liveActions)] : []));
      }
      liveLine = next;
      // The first-run question scrolls where it is taller than the bubble (#1595).
      root.classList.toggle('rl-qa-asking', next?.kind === 'asking');

      // The agent and its model, and the menu that picks them.
      const choice = view.choice ?? null;
      who.hidden = choice === null;
      picker.render({
        choice,
        agents: view.agents ?? [],
        defaultAgent: view.defaultAgent,
        disabled: working,
      });

      // The question of changes outside the selection, once the answer is there (#1593).
      const reach = view.reach ?? null;
      drawReach(reach, view.agentColor ?? 0);

      // The changes it suggested, under the answer, for the person to decide (#1593).
      drawChanges(view.changes ?? null, view.agentColor ?? 0);

      // The actions, once there is an answer to keep and nothing is going on (and no question).
      actions.replaceChildren();
      if (answered && !working && next === null && reach === null) {
        actions.append(
          action('Make Comment', 'comment', () => handlers.makeComment()),
          ...(view.canOpenChat === true
            ? [action('Open in Chat', 'chat', () => handlers.openChat?.())]
            : []),
          ...(view.canOpenWindow
            ? [action('Open in New Window', 'window', () => handlers.openWindow())]
            : []),
          action('Copy', 'copy', () => handlers.copy()),
        );
      }
      actions.hidden = actions.childElementCount === 0;

      // The field: for the first question, and a follow-up, whenever nothing is being answered and
      // the first-run question is not up.
      const composing = !working && next?.kind !== 'asking';
      composer.hidden = !composing;
      composer.classList.toggle('rl-qa-composer-follow', answered);
      placeholder = answered ? 'Ask a follow-up' : 'Ask about this, or press Return';
      // The last answer's suggestion; before one, an empty Return already explains the text.
      suggestion.set(view.turns.at(-1)?.next ?? null);
      field.setAttribute('aria-label', answered ? 'Follow-up question' : 'Question');
      if (composing && !wasComposing && field.value === '' && view.draft !== '') {
        field.value = view.draft;
        field.setSelectionRange(field.value.length, field.value.length);
      }
      const returned = composing && !wasComposing;
      wasComposing = composing;
      size();
      // After an answer or a failure the keyboard goes back to the field, for the next question.
      if (returned && keyboardHere && (answered || view.draft !== '')) {
        field.focus({ preventScroll: true });
      }
    },
    focusField(options) {
      if (!composer.hidden) field.focus(options);
    },
    setSize(given) {
      chosen = given ? { ...given } : null;
      applySize();
    },
    destroy() {
      win.removeEventListener('resize', refit);
      suggestion.destroy();
      detachField?.();
      picker.destroy();
      root.remove();
    },
  };
}
