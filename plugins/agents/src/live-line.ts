// A run's live line at the foot of its thread (spec: Agents, What happens, steps 3, 4 and 6; Status
// lines): what the agent is doing, the first-run question, or why the run failed. It is about right
// now, like a cursor, so it is never written to the file and goes with the document.
//
// It is one quiet gray line: the agent's dot, in the color it writes in, its name and its status,
// which changes in place, with Stop on hover. The dot pulses gently while the agent works, and is
// hollow once the run has failed or stopped. A failure is the line too, never a dialog; only when
// the thread is out of view does it also post a notification. Every failure has one shape, here and
// in Ask's bubble and the chat, which draw this line (#1878): what happened in a few plain words,
// then one button that does the next thing (`failureOffer`), and Show log, smaller.

import { LIMITS } from '@redlines/agent-tools';
import { assignColors, type Author, type MetPerson } from '@redlines/editor';
import type { Parsed } from '@redlines/format';
import type { AgentScope } from '@redlines/plugin-api';
import { preferencesLinked } from '@redlines/plugin-api/preferences-link';
import { icon } from '@redlines/review';
import { failureOffer, placeOf, type FailureOffer, type OpenPreferences } from './failure.ts';
import { agentHandle, type LiveLine, type RunController } from './runs.ts';

export interface LiveLineActions {
  answer(answer: AgentScope | 'no'): void;
  stop(): void;
  dismiss(): void;
  /** Shows a failed run's log. Without it, a failure offers none. */
  showLog?: (path: string) => void;
  /**
   * Opens Preferences › Agents, where an agent is installed, updated or signed in, and where the
   * agents and their models are chosen: at `place` in it, the failed agent's own sheet where there
   * is one. Without it, a failure that Preferences could put right offers no way there.
   */
  openPreferences?: OpenPreferences;
  /**
   * Runs again what failed: the same comment's run, or the same question (#1878). Without it, a
   * failure that can only be tried again offers no button.
   */
  tryAgain?: () => void;
  /**
   * Asks the question that failed again, of the agent the failure offers (`instead`, #1595): the
   * built-in agent, for a question put to an agent with no toolbox whose Gateway didn't answer.
   * Without it, a failure offers none.
   */
  askInstead?: (agent: string) => void;
  /**
   * Puts the keyboard in the document: where it goes after a question answered from the keyboard,
   * when it came to the panel from nowhere else.
   */
  focusDocument?: () => void;
}

interface LiveLineLook {
  /** The agent's author color class, such as `rl-author-3`. Gray without one. */
  color?: string;
}

/** A line told of in the window's notifications: a failure, or a question waiting out of view. */
export interface LiveLineNotice {
  /** One per thread: a later notice for the thread replaces it. */
  key: string;
  /**
   * What it is, which decides where the window shows it: a failure is a warning, and a question
   * waiting out of view is a question (the app's message kinds, #1556).
   */
  kind: 'warning' | 'ask';
  text: string;
  /** What it offers: Show log for a failure that has a log, Show for a question. */
  action?: { label: string; run(): void | boolean };
}

export interface LiveLinesDeps {
  runs: Pick<RunController, 'line' | 'subscribe' | 'answerConsent' | 'stop' | 'dismiss' | 'retry'>;
  /** You, as you are now: an agent writes as `<agent>-<you>`. */
  author: Author;
  /** The document as it is now, for the color the agent writes in. */
  getParsed(): Parsed;
  /** The people this machine has met, as the editor has them (their colors), if it keeps them. */
  getMet?(): readonly MetPerson[] | null;
  /** Draws the thread's note again, which asks for its footer: `ReviewController.refreshThread`. */
  refresh(thread: string): void;
  showLog?: (path: string) => void;
  /** As `LiveLineActions.openPreferences`. */
  openPreferences?: OpenPreferences;
  /** Posts a notice in the window's notifications, and returns a way to take it away. */
  notify?: (notice: LiveLineNotice) => { close(): void };
  /** Whether `el` is where the person can see it. By default, by where it is in the window. */
  inView?: (el: HTMLElement) => boolean;
  /**
   * Shows a thread's note, for Show: `ReviewController.showThread`. Returns false when it showed
   * nothing, and the notification then stays.
   */
  showThread?: (thread: string) => boolean;
  /** As `LiveLineActions.focusDocument`. */
  focusDocument?: () => void;
}

export interface LiveLines {
  /**
   * The thread's live line, for `ThreadExtras.footer`: the same element for as long as the thread
   * has a line, changed in place, or null when it has none.
   */
  footer(thread: string): HTMLElement | null;
  /**
   * Whether the thread's note stays in the rail though resolved: its run is asking. For
   * `ThreadExtras.keepShown`.
   */
  keepsShown(thread: string): boolean;
}

const STYLE_ID = 'rl-live-line-style';

// In the rail's interface font, at the size of a note's text, which follows the text size: it may
// ask a question or say why a run failed. The line's text is the second ink; the question, which
// waits for an answer, is the first. A command in it is in the code font at the same size, never
// smaller. The buttons are the notes' own (`rl-note-button`, `rl-note-icon`).
export const LIVE_LINE_STYLE = `
.rl-live-line {
  display: flex;
  align-items: flex-start;
  gap: calc(6px * var(--rl-note-scale, 1));
  min-width: 0;
  margin-top: calc(6px * var(--rl-note-scale, 1));
  color: var(--rl-ink-2);
  font-size: var(--rl-size-ui-scaled);
  line-height: 1.38;
}
.rl-live-line-dot {
  flex: none;
  box-sizing: border-box;
  width: calc(6px * var(--rl-note-scale, 1));
  height: calc(6px * var(--rl-note-scale, 1));
  /* Level with the middle of the first line. */
  margin-top: calc(0.69em - 3px * var(--rl-note-scale, 1));
  border-radius: 50%;
  background-color: var(--rl-color);
}
.rl-live-line-name { flex: none; font-weight: 700; }
.rl-live-line-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.rl-live-line-text code { font-family: var(--rl-font-mono); }

/* Said to VoiceOver, never seen. */
.rl-live-line-said {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/*
 * Running: a line, with Stop on hover. A status is at most 40 characters, and is never cut where it
 * would fit: beside the name and Stop, in a note as narrow as the rail's at any text size, it goes
 * on to a second line, and only a longer one than two lines hold ends in an ellipsis.
 */
.rl-live-line-running { align-items: center; min-height: calc(22px * var(--rl-note-scale, 1)); }
.rl-live-line-running .rl-live-line-dot {
  margin-top: 0;
  animation: rl-live-line-pulse 1.8s ease-in-out infinite;
}
.rl-live-line-running .rl-live-line-text {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow-wrap: normal;
}
/*
 * Out of sight until then, but still in the keyboard's way: Tab reaches it from any note, and it
 * shows while it has the keyboard.
 */
.rl-live-line.rl-live-line-running .rl-live-line-stop {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.rl-note:hover .rl-live-line-running .rl-live-line-stop,
.rl-note-selected .rl-live-line-running .rl-live-line-stop,
.rl-live-line-running:focus-within .rl-live-line-stop {
  position: static;
  flex: none;
  width: auto;
  height: calc(22px * var(--rl-note-scale, 1));
  margin: 0 calc(-6px * var(--rl-note-scale, 1)) 0 auto;
  padding: 0 calc(6px * var(--rl-note-scale, 1));
  overflow: visible;
  clip-path: none;
}

/* The first-run question: a panel of Redlines' own, which no comment can look like. */
.rl-ask {
  margin-top: calc(8px * var(--rl-note-scale, 1));
  padding: calc(8px * var(--rl-note-scale, 1)) calc(10px * var(--rl-note-scale, 1)) calc(10px * var(--rl-note-scale, 1));
  border-radius: calc(6px * var(--rl-note-scale, 1));
  background: var(--rl-tint);
  font-size: var(--rl-size-ui-scaled);
}
.rl-ask-title { font-weight: 700; color: var(--rl-ink); overflow-wrap: anywhere; }
.rl-ask-folder, .rl-ask-note {
  color: var(--rl-ink-2);
  font-size: var(--rl-size-ui-small-scaled);
}
.rl-ask-folder {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rl-ask-note { overflow-wrap: anywhere; }
.rl-ask-answers { display: flex; flex-direction: column; gap: calc(6px * var(--rl-note-scale, 1)); margin-top: calc(8px * var(--rl-note-scale, 1)); }
.rl-ask-answers button {
  min-height: max(24px, calc(26px * var(--rl-text-scale, 1)));
  padding: calc(3px * var(--rl-note-scale, 1)) calc(12px * var(--rl-note-scale, 1));
  border: 1px solid var(--rl-ink-3);
  border-radius: calc(6px * var(--rl-note-scale, 1));
  background: var(--rl-page);
  box-shadow: 0 1px 1px rgb(0 0 0 / 0.06);
  color: var(--rl-ink);
  font: inherit;
  font-size: var(--rl-size-ui-scaled);
  white-space: normal;
}
.rl-ask-answers .rl-ask-allow { border-color: var(--rl-ink-2); font-weight: 700; }
.rl-ask-answers button:hover, .rl-ask-answers button:focus-visible { background: color-mix(in srgb, var(--rl-pressed) 55%, transparent); outline: none; }

/*
 * Failed or stopped: the dot is hollow. Under the message, on a row of its own, are the one button
 * that does the next thing, a button of the first-run question's kind, and Show log, a smaller link
 * in the line's own ink; the cross that puts the line away sits at the end of the first row, as a
 * notification's does.
 */
.rl-live-line-failed .rl-live-line-dot {
  background-color: transparent;
  box-shadow: inset 0 0 0 1.25px var(--rl-color);
}
.rl-live-line-text code { white-space: nowrap; }
.rl-live-line-next {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: calc(4px * var(--rl-note-scale, 1)) calc(10px * var(--rl-note-scale, 1));
  margin-top: calc(6px * var(--rl-note-scale, 1));
}
.rl-live-line-do {
  min-height: calc(22px * var(--rl-note-scale, 1));
  padding: calc(1px * var(--rl-note-scale, 1)) calc(10px * var(--rl-note-scale, 1));
  border: 1px solid var(--rl-ink-3);
  border-radius: calc(6px * var(--rl-note-scale, 1));
  background: var(--rl-page);
  box-shadow: 0 1px 1px rgb(0 0 0 / 0.06);
  color: var(--rl-ink);
  font: inherit;
  font-size: var(--rl-size-ui-scaled);
  cursor: default;
}
.rl-live-line-do:hover, .rl-live-line-do:focus-visible {
  background: color-mix(in srgb, var(--rl-pressed) 55%, transparent);
  outline: none;
}
.rl-live-line-do:focus-visible { border-color: var(--rl-ink-2); }
.rl-live-line-next .rl-live-line-log { font-size: var(--rl-size-ui-small-scaled); }
.rl-live-line-log {
  padding: 0;
  border: 0;
  background: none;
  color: var(--rl-ink-2);
  font: inherit;
  text-decoration: underline;
  text-decoration-color: var(--rl-ink-3);
  text-underline-offset: calc(2px * var(--rl-note-scale, 1));
  cursor: default;
}
.rl-live-line-log:hover { color: var(--rl-ink); text-decoration-color: currentColor; }
.rl-live-line-log:focus-visible { outline: 2px solid var(--rl-ink-3); outline-offset: 1px; }
.rl-live-line-dismiss { flex: none; margin: calc(-2px * var(--rl-note-scale, 1)) calc(-5px * var(--rl-note-scale, 1)) calc(-3px * var(--rl-note-scale, 1)) 0; }

@keyframes rl-live-line-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
@media (prefers-reduced-motion: reduce) {
  .rl-live-line-running .rl-live-line-dot { animation: none; }
}
`;

function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = LIVE_LINE_STYLE;
  document.head.append(style);
}

function span(className: string, text?: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** A button that keeps the keyboard where it is, as the notes' buttons do. */
function button(className: string, label: string, run: () => void): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  el.addEventListener('mousedown', (event) => event.preventDefault());
  el.addEventListener('click', () => run());
  return el;
}

/** The cross that puts a failure away, with its name as a hint on hover, as a note's icons have. */
function dismissButton(run: () => void): HTMLButtonElement {
  const el = button('rl-note-icon rl-live-line-dismiss', '', run);
  el.setAttribute('aria-label', 'Dismiss');
  const hint = span('rl-hint', 'Dismiss');
  hint.setAttribute('aria-hidden', 'true');
  el.append(icon('close', 14), hint);
  return el;
}

/**
 * A status as the line shows it: on one line, and at most 40 characters, as the status tool allows.
 * A provider's longer status is cut, with an ellipsis.
 */
export function fitStatus(status: string): string {
  const line = status.replace(/\s+/g, ' ').trim();
  const chars = Array.from(line);
  if (chars.length <= LIMITS.status) return line;
  return `${chars
    .slice(0, LIMITS.status - 1)
    .join('')
    .trimEnd()}…`;
}

/** The home folder, which a folder is named from, as in `~/code/redlines`. */
const HOME = /^\/(?:Users|home)\/[^/]+(?=\/|$)/;
/** The most characters of a folder the question shows. */
const FOLDER_SHOWN = 32;

/** A folder named in a few words: from home, and a deep one by its start and its end. */
function shortFolder(folder: string): string {
  const path = folder.replace(HOME, '~');
  if (Array.from(path).length <= FOLDER_SHOWN) return path;
  const parts = path.split('/');
  const head = parts[0] === '' ? `/${parts[1] ?? ''}` : (parts[0] ?? '');
  const rest = parts.slice(parts[0] === '' ? 2 : 1);
  let tail = rest.pop() ?? '';
  for (let part = rest.pop(); part !== undefined; part = rest.pop()) {
    const longer = `${part}/${tail}`;
    if (Array.from(`${head}/…/${longer}`).length > FOLDER_SHOWN) break;
    tail = longer;
  }
  return `${head}/…/${tail}`;
}

/** Whether `message` starts with the agent's name, as "Claude isn't signed in." does. */
function startsWithName(message: string, name: string): boolean {
  return message.startsWith(name) && /^(?:$|[\s'’:,.])/.test(message.slice(name.length));
}

/**
 * The failures whose Sign In… started the agent's own sign-in, as Preferences said: it goes on
 * there, which follows it to the end, and what is left to do here is to try again (#1878).
 */
const signingIn = new WeakSet<LiveLine>();

/**
 * What a failure's one button is and does, for the actions this place has (#1878): to try again, or
 * to open Preferences › Agents, where the rest is put right. None for a failure that was no run
 * (`final`), or where this place can't do it. Once Sign In… has started the sign-in, it is Try
 * Again.
 */
function offerOf(
  line: LiveLine & { kind: 'failed' },
  actions: Pick<LiveLineActions, 'tryAgain' | 'openPreferences'>,
  started?: () => void,
): (FailureOffer & { run(): void }) | null {
  if (line.final === true) return null;
  const offer = failureOffer(line.cause);
  const { tryAgain, openPreferences } = actions;
  if (offer.step === 'try-again' || (offer.step === 'sign-in' && signingIn.has(line))) {
    return tryAgain ? { ...failureOffer(undefined), run: () => tryAgain() } : null;
  }
  const place = placeOf(offer.step, line.agent);
  if (!openPreferences) return null;
  return {
    ...offer,
    run: () => {
      const opened = openPreferences(place);
      // Try Again only once Preferences says it started the sign-in: an agent found signed in, or
      // one it can't sign in, is left with Sign In….
      if (offer.step !== 'sign-in' || !tryAgain || !opened) return;
      void opened.then(
        (begun) => {
          if (!begun) return;
          signingIn.add(line);
          started?.();
        },
        () => {},
      );
    },
  };
}

/** A failure's words, with a `command` in backticks as code. */
function withCode(text: string): Node[] {
  return text.split(/`([^`]+)`/).map((part, i) => {
    if (i % 2 === 0) return document.createTextNode(part);
    const code = document.createElement('code');
    code.textContent = part;
    return code;
  });
}

function statusText(status: string): HTMLSpanElement {
  const el = span('rl-live-line-text');
  setStatus(el, status);
  return el;
}

function setStatus(el: Element, status: string): void {
  el.textContent = fitStatus(status);
  // The whole status, a hover away when it is cut, or when the rail is too narrow for it.
  el.setAttribute('title', status.replace(/\s+/g, ' ').trim());
}

/** What the line holds, for each kind of line. Spaces keep the words apart for screen readers. */
function parts(line: LiveLine, actions: LiveLineActions, el: HTMLElement): (Node | string)[] {
  const dot = span('rl-live-line-dot');
  switch (line.kind) {
    case 'running':
      return [
        dot,
        span('rl-live-line-name', line.agentName),
        ' ',
        statusText(line.status),
        button('rl-note-button rl-live-line-stop', 'Stop', () => actions.stop()),
      ];
    case 'asking':
      return asking(line, actions, el);
    case 'failed': {
      const { agentName, message, logPath } = line;
      const text = span('rl-live-line-text');
      if (line.cause === 'no-agent') {
        // There is no agent to name: the agent asked for isn't there ("There is no agent named
        // claude here."), or none is set up.
        text.append(...withCode(message));
      } else {
        const named = startsWithName(message, agentName);
        text.append(
          span('rl-live-line-name', agentName),
          ...withCode(named ? message.slice(agentName.length) : ` ${message}`),
        );
      }
      const { showLog, askInstead } = actions;
      const next = span('rl-live-line-next');
      // The one button that does the next thing: what the failure's cause says it is.
      // Sign In… is Try Again once Preferences has started the sign-in: the same button, with
      // its words and what it does changed, so that the focus stays on it.
      let doIt: HTMLButtonElement | undefined;
      let offered = offerOf(line, actions, () => {
        const after = offerOf(line, actions);
        if (!after || !doIt) return;
        offered = after;
        doIt.textContent = after.label;
      });
      if (offered) doIt = button('rl-live-line-do', offered.label, () => offered?.run());
      if (doIt) next.append(doIt);
      // The agent that failed is never answered for: the line says so, and the person asks the
      // built-in agent if they want its answer (#1595).
      if (line.instead !== undefined && askInstead) {
        const { id, name } = line.instead;
        if (next.childNodes.length > 0) next.append(' ');
        next.append(button('rl-live-line-log', `Ask ${name} instead`, () => askInstead(id)));
      }
      if (logPath !== undefined && showLog) {
        if (next.childNodes.length > 0) next.append(' ');
        next.append(button('rl-live-line-log', 'Show log', () => showLog(logPath)));
      }
      if (next.childNodes.length > 0) text.append(' ', next);
      return [dot, text, dismissButton(() => actions.dismiss())];
    }
  }
}

/** The question's title: what is asked, and of whom. */
function askTitle({
  agentName,
  readLimit,
  readOnly,
  toolbox,
}: LiveLine & { kind: 'asking' }): string {
  // An agent with no toolbox is sent what it needs, in its prompt, and reads nothing itself here:
  // the thread of a comment, or for a question, which is in no thread, the question.
  if (toolbox === false) {
    return readOnly === true
      ? `Send this document and your question to ${agentName}?`
      : `Send this document and this thread to ${agentName}?`;
  }
  return readLimit === 'machine'
    ? `Allow ${agentName} to read files on this Mac?`
    : `Allow ${agentName} to read this folder?`;
}

/**
 * What the question means, in a sentence. A run changes this document; a question (`readOnly`)
 * changes nothing, or only suggests changes to its selection (`suggests`, #1593), for an agent that
 * is held to reading its folder. One that can't be held to it
 * (`readLimit` is 'machine': an agent the person added) is told as it is: its own settings decide
 * what it reads, and for a question it may also act on its own, which Redlines can't stop.
 */
function askNote({
  agentName,
  folder,
  readLimit,
  readOnly,
  suggests,
  toolbox,
}: LiveLine & { kind: 'asking' }): { text: string; stopAsking?: true } {
  // An agent with no toolbox is sent the document and the thread, and answers in a reply. What
  // Allow keeps is the folder, which it reads none of.
  if (toolbox === false) {
    const kept =
      folder === '' ? 'documents that aren’t in a folder yet' : 'documents in this folder';
    // A question, which is in no thread, is sent the document and the question, and answers in
    // place; a comment is sent the thread, and its answer is posted as a reply.
    if (readOnly === true) {
      return {
        text: `When you ask ${agentName}, it is sent the document and your question, which go to its OpenClaw Gateway, wherever that runs. Allow remembers it for ${kept}. It can’t change the document: what it says is shown as the answer. What else it can read is up to its own settings.`,
      };
    }
    return {
      text: `When you write ${agentName}’s name in a comment, it is sent the document and that comment thread, which go to its OpenClaw Gateway, wherever that runs. Allow remembers it for ${kept}. It can’t change the document: what it says is posted as a reply. What else it can read is up to its own settings.`,
    };
  }
  if (readLimit === 'machine') {
    const reads = `Redlines can’t keep ${agentName} to one folder: its own settings decide what it reads.`;
    return { text: readOnly === true ? `${reads} It may also act on its own.` : reads };
  }
  // An agent held to its folder: the answer is one for the folder, for every such agent (#1594), and
  // Preferences can answer for every folder at once.
  // A question that may suggest changes (#1593) says what it may do: they are suggestions, and
  // only in the selection.
  const changes =
    readOnly === true
      ? suggests === true
        ? `${agentName} reads files here to answer, and may suggest changes to your selection.`
        : `${agentName} reads files here to answer, and changes nothing.`
      : `${agentName} reads files here to answer, and changes only this document.`;
  return { text: `${changes} Your answer holds for every agent.`, stopAsking: true };
}

let askCount = 0;
/** Where the keyboard was before it came to a panel's buttons, for each panel. */
const cameFrom = new WeakMap<HTMLElement, Element>();

function block(className: string, text: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  return el;
}

/**
 * The first-run question, as the panel's children: the title, the folder (for an agent kept to
 * one), what it means, and the answers. It never takes the keyboard itself.
 */
function asking(
  line: LiveLine & { kind: 'asking' },
  actions: LiveLineActions,
  panel: HTMLElement,
): Node[] {
  const machine = line.readLimit === 'machine';
  const id = `rl-ask-${++askCount}`;
  const title = block('rl-ask-title', askTitle(line));
  title.id = `${id}-title`;
  const described: string[] = [];
  const children: Node[] = [title];
  // The answer is kept for the folder, and for an agent with no toolbox it is the only thing the
  // folder is for: say which, though the agent reads none of it.
  if (!machine || (line.toolbox === false && line.folder !== '')) {
    const folder = block('rl-ask-folder', shortFolder(line.folder));
    folder.id = `${id}-folder`;
    folder.title = line.folder;
    described.push(folder.id);
    children.push(folder);
  }
  // How to stop being asked is the app's own sentence, whose "Preferences › Agents" opens the pane
  // at Agents may read (#1879); the words before it may hold the agent's name, and are only text.
  const open = actions.openPreferences;
  const said = askNote(line);
  const note = block('rl-ask-note', said.text);
  if (said.stopAsking) {
    note.append(
      preferencesLinked(
        ' To stop being asked, set Agents may read in ',
        { pane: 'agents', setting: 'Agents may read' },
        '.',
        open &&
          ((target) => {
            void open(target.setting ? { setting: target.setting } : undefined);
          }),
        'rl-live-line-log',
      ),
    );
  }
  note.id = `${id}-note`;
  described.push(note.id);
  children.push(note);

  panel.setAttribute('aria-labelledby', title.id);
  panel.setAttribute('aria-describedby', described.join(' '));

  // An answer from the keyboard gives it back to where it was, else to the document, for the
  // button that had it is gone, and a Return must never land on the running line's Stop.
  const give = (answer: AgentScope | 'no') => {
    if (panel.contains(document.activeElement)) {
      const back = cameFrom.get(panel);
      if (back?.isConnected && !panel.contains(back) && back instanceof HTMLElement) back.focus();
      else actions.focusDocument?.();
    }
    cameFrom.delete(panel);
    actions.answer(answer);
  };
  const answers = document.createElement('div');
  answers.className = 'rl-ask-answers';
  answers.append(
    button('rl-ask-allow', 'Allow', () => give('folder')),
    // An agent that reads the whole machine can't be held to this document.
    ...(machine ? [] : [button('', 'Just This Document', () => give('document'))]),
    button('', 'Not Now', () => give('no')),
  );
  answers.addEventListener('focusin', (event) => {
    const from = event.relatedTarget;
    if (from instanceof Element && !panel.contains(from)) cameFrom.set(panel, from);
  });
  answers.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    give('no');
  });
  children.push(answers);
  return children;
}

function draw(el: HTMLElement, line: LiveLine, actions: LiveLineActions, look: LiveLineLook) {
  if (line.kind === 'asking') {
    // Redlines asking, not an agent speaking: no dot, no author color.
    el.className = 'rl-ask';
    el.setAttribute('role', 'group');
  } else {
    // Gray without a color of its own: never the color of the thread's note, which may be yours.
    el.className = `rl-live-line rl-live-line-${line.kind} ${look.color ?? 'rl-author-0'}`;
    el.setAttribute('role', 'status');
    el.removeAttribute('aria-labelledby');
    el.removeAttribute('aria-describedby');
  }
  el.replaceChildren(...parts(line, actions, el));
}

/** Draws a run's live line. */
export function renderLiveLine(
  line: LiveLine,
  actions: LiveLineActions,
  look: LiveLineLook = {},
): HTMLElement {
  addStyle();
  const el = document.createElement('div');
  draw(el, line, actions, look);
  return el;
}

/**
 * Changes a line drawn for `before` to show `line`. A new status changes only the text, so the dot
 * keeps its pulse, and Stop the pointer or the keyboard.
 */
function redraw(
  el: HTMLElement,
  before: LiveLine,
  line: LiveLine,
  actions: LiveLineActions,
  look: LiveLineLook,
): void {
  const text = el.querySelector('.rl-live-line-text');
  if (before.kind === 'running' && line.kind === 'running' && before.agent === line.agent && text) {
    setStatus(text, line.status);
  } else {
    draw(el, line, actions, look);
  }
}

/** A failure as a notification says it, where nothing else in view names the agent. */
function noticeText({ agentName, message }: LiveLine & { kind: 'failed' }): string {
  const plain = message.replace(/`([^`]+)`/g, '$1');
  return startsWithName(plain, agentName) ? plain : `${agentName}: ${plain}`;
}

/**
 * Whether `el` shows in the window: in the page, laid out, and not scrolled out of anything that
 * clips it. What clips it starts below its top padding: a title bar floating over the page keeps
 * its room there, and a note scrolled up into it is under the bar.
 */
export function shownInWindow(el: HTMLElement): boolean {
  if (!el.isConnected || el.getClientRects().length === 0) return false;
  const rect = el.getBoundingClientRect();
  let top = Math.max(rect.top, 0);
  let bottom = Math.min(rect.bottom, window.innerHeight);
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.overflowY === 'visible') continue;
    const clip = parent.getBoundingClientRect();
    top = Math.max(top, clip.top + (Number.parseFloat(style.paddingTop) || 0));
    bottom = Math.min(bottom, clip.bottom);
  }
  return bottom > top;
}

/** Runs `fn` once the rail has laid out what was just drawn. */
function afterLayout(fn: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => fn());
  else setTimeout(fn, 0);
}

/**
 * The live lines of a window's threads. Each change to a thread's line draws its note again. A
 * failure that the person can't see, and a question that waits where nobody sees it, because the
 * thread is scrolled away, shut in a dot or not drawn at all, are also told of in a notification,
 * which goes when the line does. A question in view is said once by a live region instead.
 */
export function createLiveLines(deps: LiveLinesDeps): LiveLines {
  const { runs } = deps;
  addStyle();
  const drawn = new Map<string, { el: HTMLElement; line: LiveLine }>();
  /** Lines already looked at for a notification, so that drawing one again tells of nothing. */
  const looked = new WeakSet<LiveLine>();
  const told = new Map<string, { line: LiveLine; close(): void }>();
  const inView = deps.inView ?? shownInWindow;
  const said = document.createElement('div');
  said.className = 'rl-live-line-said';
  said.setAttribute('aria-live', 'polite');
  document.body.append(said);
  /** The question the live region says. */
  let saying: { thread: string; line: LiveLine } | null = null;

  const actionsFor = (thread: string): LiveLineActions => ({
    answer: (answer) => runs.answerConsent(thread, answer),
    stop: () => runs.stop(thread),
    dismiss: () => runs.dismiss(thread),
    ...(deps.showLog ? { showLog: deps.showLog } : {}),
    ...(deps.openPreferences ? { openPreferences: deps.openPreferences } : {}),
    tryAgain: () => runs.retry(thread),
    ...(deps.focusDocument ? { focusDocument: deps.focusDocument } : {}),
  });

  /** The color the agent writes in, also before it has written anything in this document. */
  function look(agent: string): LiveLineLook {
    const me = deps.author.handle;
    const handle = agentHandle(agent, me);
    const parsed = deps.getParsed();
    const met = deps.getMet?.() ?? null;
    const picked = deps.author.color;
    let colors = assignColors(parsed, me, met, picked);
    if (!colors.has(handle)) {
      const people = [...parsed.ledger.people, { handle, name: '' }];
      colors = assignColors({ ...parsed, ledger: { ...parsed.ledger, people } }, me, met, picked);
    }
    return { color: `rl-author-${colors.get(handle) ?? 0}` };
  }

  /** Posts a notice for `line`, once, and keeps it until the thread's line changes. */
  function post(thread: string, line: LiveLine, notice: LiveLineNotice): void {
    if (!deps.notify) return;
    const shown = deps.notify(notice);
    told.set(thread, { line, close: () => shown.close() });
  }

  function tell(thread: string, line: LiveLine & { kind: 'failed' }): void {
    const { showLog } = deps;
    if (runs.line(thread) !== line) return;
    const el = drawn.get(thread)?.el;
    if (el && inView(el)) return;
    const { logPath } = line;
    // The notification has the line's own button, which does the next thing; a failure that offers
    // none has its log, if it has one.
    const offered = offerOf(line, actionsFor(thread));
    post(thread, line, {
      key: `live-line ${thread}`,
      kind: 'warning',
      text: noticeText(line),
      ...(offered
        ? { action: { label: offered.label, run: () => offered.run() } }
        : logPath !== undefined && showLog
          ? { action: { label: 'Show log', run: () => showLog(logPath) } }
          : {}),
    });
  }

  /** A question out of view waits where nobody sees it: tell of it, once. */
  function tellOfQuestion(thread: string, line: LiveLine & { kind: 'asking' }): void {
    if (runs.line(thread) !== line || told.get(thread)?.line === line) return;
    post(thread, line, {
      key: `live-line ${thread}`,
      kind: 'ask',
      text: `${line.agentName} is waiting for your answer.`,
      action: { label: 'Show', run: () => deps.showThread?.(thread) ?? false },
    });
  }

  /** Looks at a question once it is laid out: said if in view, else told of; never both. */
  function lookAtQuestion(thread: string, line: LiveLine & { kind: 'asking' }): void {
    if (runs.line(thread) !== line) return;
    const el = drawn.get(thread)?.el;
    if (!el || !inView(el)) return tellOfQuestion(thread, line);
    said.textContent = `${line.agentName} is waiting for your answer: ${askTitle(line)}`;
    saying = { thread, line };
  }

  runs.subscribe((thread) => {
    const line = runs.line(thread);
    // Gone, also with a document another took the place of: nothing of it is kept.
    if (line === null) drawn.delete(thread);
    const notice = told.get(thread);
    if (notice && notice.line !== line) {
      told.delete(thread);
      notice.close();
    }
    if (saying?.thread === thread && saying.line !== line) {
      said.textContent = '';
      saying = null;
    }
    deps.refresh(thread);
    if (line && !looked.has(line)) {
      if (line.kind === 'failed') {
        looked.add(line);
        afterLayout(() => tell(thread, line));
      } else if (line.kind === 'asking') {
        looked.add(line);
        afterLayout(() => lookAtQuestion(thread, line));
      }
    }
  });

  return {
    keepsShown: (thread) => runs.line(thread)?.kind === 'asking',
    footer(thread) {
      const line = runs.line(thread);
      if (!line) {
        drawn.delete(thread);
        return null;
      }
      const shown = drawn.get(thread);
      // The rail draws a note again for other reasons too, such as an agent's edit: the same line
      // keeps its buttons, so that one being pressed still gets the click.
      if (shown?.line === line) return shown.el;
      if (shown) {
        redraw(shown.el, shown.line, line, actionsFor(thread), look(line.agent));
        shown.line = line;
        return shown.el;
      }
      const el = renderLiveLine(line, actionsFor(thread), look(line.agent));
      drawn.set(thread, { el, line });
      return el;
    },
  };
}
