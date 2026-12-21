// What an agent's changes from an answer came to, in one quiet line under it (#1880): who changed
// the text, and Show, which goes to the change in the text, where its card in the margin is
// decided as anyone's change is. The chat never asks for the decision: the line says what happened,
// and later what became of it. Ask's bubble and the sidebar chat draw the same line.

import type { ChangeState } from './ask/decisions.ts';

const STYLE_ID = 'rl-change-line-style';
/** Show is a link in the line's words, underlined as an answer's links are. */
const STYLE = `
.rl-change-line-tail { white-space: nowrap; }
.rl-change-line-show {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  text-decoration-color: var(--rl-ink-3);
  text-underline-offset: 2px;
  cursor: pointer;
}
.rl-change-line-show:hover { text-decoration-color: currentColor; }
.rl-change-line-show:focus-visible { outline: 2px solid var(--rl-ink-2); outline-offset: 1px; border-radius: 2px; }
`;

function addStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  doc.head.append(style);
}

/** How many of an answer's changes are in each state, and whose they are. */
export interface ChangeCount {
  /** The agent that made them, as the interface names it. */
  agentName: string;
  pending: number;
  accepted: number;
  rejected: number;
  /** Gone from the text, and no one was seen to decide them. */
  gone: number;
}

/** The count of `states`, the state of each of an answer's changes. */
export function countChanges(agentName: string, states: readonly ChangeState[]): ChangeCount {
  const count: ChangeCount = { agentName, pending: 0, accepted: 0, rejected: 0, gone: 0 };
  for (const state of states) count[state] += 1;
  return count;
}

/** All of an answer's changes. */
export function totalOf({ pending, accepted, rejected, gone }: ChangeCount): number {
  return pending + accepted + rejected + gone;
}

/**
 * The line's words: "Claude changed the text" or "Claude made 3 changes" while none is decided,
 * "2 of Claude’s 3 changes are undecided" while some are, and then what became of them ("Claude’s
 * change was accepted").
 */
export function changeWords(count: ChangeCount): string {
  const { agentName: name, pending, accepted, rejected, gone } = count;
  const total = totalOf(count);
  if (pending === total) {
    return total === 1 ? `${name} changed the text` : `${name} made ${total} changes`;
  }
  if (pending > 0) return `${pending} of ${name}’s ${total} changes are undecided`;
  if (total === 1) {
    if (accepted === 1) return `${name}’s change was accepted`;
    if (rejected === 1) return `${name}’s change was rejected`;
    return `${name}’s change is no longer in the text`;
  }
  if (accepted === total) return `${name}’s ${total} changes were accepted`;
  if (rejected === total) return `${name}’s ${total} changes were rejected`;
  if (gone === total) return `${name}’s ${total} changes are no longer in the text`;
  const parts = [
    ...(accepted > 0 ? [`${accepted} accepted`] : []),
    ...(rejected > 0 ? [`${rejected} rejected`] : []),
    ...(gone > 0 ? [`${gone} no longer in the text`] : []),
  ];
  return `Of ${name}’s ${total} changes, ${parts.join(', ')}`;
}

/**
 * The line, in `className`'s place's own caption gray and size: its words, and while a change is
 * undecided and there is a way to it, Show, which `show` does (the next undecided change in the
 * text). Built with `textContent`.
 */
export function changeLine(
  count: ChangeCount,
  show: (() => void) | undefined,
  className: string,
): HTMLElement {
  addStyle(document);
  const line = document.createElement('div');
  line.className = `rl-change-line ${className}`;
  const words = changeWords(count);
  if (!(count.pending > 0 && show)) {
    line.append(document.createTextNode(words));
    return line;
  }
  // The dot keeps with the word before it where the line wraps, as in the chat's narrow column,
  // so that a wrap leaves Show to start the next line, never the dot.
  const split = words.lastIndexOf(' ');
  const tail = document.createElement('span');
  tail.className = 'rl-change-line-tail';
  tail.textContent = `${words.slice(split + 1)} ·`;
  line.append(
    document.createTextNode(words.slice(0, split + 1)),
    tail,
    document.createTextNode(' '),
  );
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rl-change-line-show';
  button.textContent = 'Show';
  button.setAttribute(
    'aria-label',
    count.pending === 1 ? 'Show the change in the text' : 'Show the next change in the text',
  );
  // The keyboard stays where it is until Show puts the caret in the text.
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', show);
  line.append(button);
  return line;
}
