// An answer as the bubble shows it: the prose, in Markdown drawn as the chat draws it (markdown.ts,
// #1956), and its citations as links to the passages of the document. The text is the agent's,
// so the DOM is built with `textContent` only. A citation whose words are no longer in the document, or
// never were, is plain text and no link, and says so to a screen reader as well as to the eye. A link
// is drawn only for a web address or a file in the project (links.ts, #1881).

import type { LinkDeps } from '../links.ts';
import { renderMarkdown } from '../markdown.ts';
import { parseAnswer } from './answer.ts';

interface AnswerDeps extends LinkDeps {
  /** Whether the passage `quote` is in the document now: a citation to it is a link. */
  has(quote: string): boolean;
  /** Shows the passage `quote` in the document. */
  show(quote: string): void;
}

/** The most characters of a source's words the list shows. */
const SOURCE_SHOWN = 90;

/** Said to a screen reader where a passage that isn't in the document is shown. */
const NOT_FOUND = '(not found in the document)';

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

/** `quote` on one line, cut for the list. */
function shown(quote: string): string {
  const flat = quote.replace(/\s+/g, ' ').trim();
  return flat.length > SOURCE_SHOWN ? `${flat.slice(0, SOURCE_SHOWN - 1).trimEnd()}…` : flat;
}

/**
 * A citation marker `[n]` in the prose: a link to its passage when the passage is in the document,
 * text that says it isn't when it isn't, and as written for a number no source has.
 */
function citation(
  n: number,
  written: string,
  sources: ReadonlyMap<number, string>,
  deps: AnswerDeps,
): Node {
  const quote = sources.get(n);
  if (quote === undefined) return document.createTextNode(written);
  if (!deps.has(quote)) return el('span', 'rl-qa-lost', written);
  const cite = el('button', 'rl-qa-cite', written);
  cite.type = 'button';
  cite.setAttribute('aria-label', `Show passage ${n}`);
  cite.addEventListener('mousedown', (event) => event.preventDefault());
  cite.addEventListener('click', () => deps.show(quote));
  return cite;
}

/** Draws an answer's prose and its sources. */
export function renderAnswer(text: string, deps: AnswerDeps): HTMLElement {
  const { body, sources } = parseAnswer(text);
  // A passage in another file has no link here: its marker is plain text.
  const byNumber = new Map(
    sources.filter(({ file }) => file === undefined).map(({ n, quote }) => [n, quote]),
  );
  const root = el('div', 'rl-qa-answer');
  // The prose as every answer is drawn (#1956), its markers linked to their passages.
  root.append(
    renderMarkdown(
      body,
      { ...deps, cite: (n, written) => citation(n, written, byNumber, deps) },
      'rl-qa-prose',
    ),
  );
  if (sources.length > 0) {
    const list = el('div', 'rl-qa-sources');
    for (const { n, quote, file } of sources) {
      const label = `[${n}] ${file !== undefined ? `${file}: ` : ''}“${shown(quote)}”`;
      const row = el('div', 'rl-qa-source');
      // A passage in another file is named, and opened from the chat (#1381), not from here.
      if (file !== undefined) row.append(label);
      else if (deps.has(quote)) {
        const link = el('button', 'rl-qa-cite', label);
        link.type = 'button';
        link.addEventListener('mousedown', (event) => event.preventDefault());
        link.addEventListener('click', () => deps.show(quote));
        row.append(link);
      } else {
        row.className = 'rl-qa-source rl-qa-lost';
        row.title = 'This passage is not in the document';
        // The row isn't focusable, and a title isn't read to everyone: the cue is in its text too.
        row.append(label, ' ', el('span', 'rl-qa-sr', NOT_FOUND));
      }
      list.append(row);
    }
    root.append(list);
  }
  return root;
}
