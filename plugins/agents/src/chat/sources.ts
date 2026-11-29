// The passages a chat answer cites (#1381): its `[1]` markers and its Sources lines are links. A click
// on one in this document scrolls the document to the passage and selects it, found as the Ask
// bubble finds it (`quoteFinder`); one in another file opens that file, in Redlines at the passage
// when it is a document, or else says plainly why it can't. A passage that is no longer there is
// never a link that goes somewhere wrong: its line says it can't be found. The text is the agent's,
// so the DOM is built with `textContent` only.

import type { Source } from '../ask/answer.ts';

/** What the chat does with a citation; the host gives it (`ChatOptions.passages`). */
export interface ChatPassages {
  /** Whether the passage `quote` is in the open document now. */
  has(quote: string): boolean;
  /** Selects the passage `quote` in the open document and scrolls to it; false when it isn't there. */
  show(quote: string): boolean;
  /**
   * Opens the passage `quote` in the file `file` names (as the answer writes it, from the
   * document's folder), or says why it can't: the file isn't in the project, isn't a document, or
   * the passage isn't in it.
   */
  openFile?(file: string, quote: string): void;
}

/** Said where a passage in this document can't be found. */
export const NOT_FOUND = 'can’t be found in the document now';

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

/** The passage, on one line, cut for the column. */
function shortQuote(quote: string): string {
  const flat = quote.replace(/\s+/g, ' ').trim();
  return flat.length > 120 ? `${flat.slice(0, 119).trimEnd()}…` : flat;
}

/** A citation's link, or null where it goes nowhere: its passage isn't in the document. */
type Go = (() => void) | null;

/**
 * What each source does on a click: shows its passage here, opens its file, or nothing. A passage
 * here that has gone since the answer was drawn says so in its line when it is clicked.
 */
function goings(
  sources: readonly Source[],
  passages: ChatPassages,
  lost: (n: number) => void,
): Map<number, Go> {
  const going = new Map<number, Go>();
  for (const source of sources) {
    const { n, quote, file } = source;
    if (file !== undefined) {
      going.set(n, passages.openFile ? () => passages.openFile?.(file, quote) : null);
    } else if (passages.has(quote)) {
      going.set(n, () => {
        if (!passages.show(quote)) lost(n);
      });
    } else going.set(n, null);
  }
  return going;
}

/** A button for a link in the chat, which takes no focus from the composer on a press. */
function linkButton(className: string, text: string, go: () => void): HTMLButtonElement {
  const button = el('button', className, text);
  button.type = 'button';
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', go);
  return button;
}

/** Marks a source's line as lost: its passage can't be found. */
function markLost(row: HTMLElement, label: string): void {
  row.className = 'rl-chat-source rl-chat-source-lost';
  row.replaceChildren(label, el('span', 'rl-chat-source-note', ` — ${NOT_FOUND}`));
}

/** Markers `[n]` in the text nodes of `root`, outside code and links. */
const MARKER = /\[(\d{1,3})\]/g;

/**
 * Makes the `[n]` markers of an answer's prose, drawn in `body`, and its Sources list into links.
 * Answers the list's element, or null when there are no sources.
 */
export function linkSources(
  body: HTMLElement,
  sources: readonly Source[],
  passages: ChatPassages | undefined,
): HTMLElement | null {
  if (sources.length === 0) return null;
  const list = el('div', 'rl-chat-sources');
  const rows = new Map<number, { row: HTMLElement; label: string }>();
  const markers = new Map<number, HTMLElement[]>();
  const lost = (n: number) => {
    const row = rows.get(n);
    if (row) markLost(row.row, row.label);
    for (const marker of markers.get(n) ?? []) {
      marker.replaceWith(el('span', 'rl-chat-cite-lost', marker.textContent ?? ''));
    }
  };
  const going = passages ? goings(sources, passages, lost) : new Map<number, Go>();
  for (const { n, quote, file } of sources) {
    const label = `[${n}] ${file !== undefined ? `${file}: ` : ''}“${shortQuote(quote)}”`;
    const go = going.get(n) ?? null;
    const row = el('div', 'rl-chat-source');
    rows.set(n, { row, label });
    if (go) {
      const link = linkButton('rl-chat-source-link', label, go);
      link.setAttribute(
        'aria-label',
        file !== undefined ? `Open passage ${n} in ${file}` : `Show passage ${n}`,
      );
      row.append(link);
    } else if (passages && file === undefined) markLost(row, label);
    else row.append(label);
    list.append(row);
  }
  // The markers in the prose, but not in code or in a link.
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('code, pre, a, button')) continue;
    if (MARKER.test(node.nodeValue ?? '')) texts.push(node as Text);
    MARKER.lastIndex = 0;
  }
  for (const node of texts) {
    const text = node.nodeValue ?? '';
    const parts: (string | HTMLElement)[] = [];
    let at = 0;
    for (const match of text.matchAll(MARKER)) {
      const n = Number(match[1]);
      const go = going.get(n);
      if (!rows.has(n)) continue;
      parts.push(text.slice(at, match.index));
      const marker = go
        ? linkButton('rl-chat-cite', match[0], go)
        : el('span', 'rl-chat-cite-lost', match[0]);
      if (go) marker.setAttribute('aria-label', `Show passage ${n}`);
      markers.set(n, [...(markers.get(n) ?? []), marker]);
      parts.push(marker);
      at = match.index + match[0].length;
    }
    if (parts.length === 0) continue;
    parts.push(text.slice(at));
    node.replaceWith(...parts);
  }
  return list;
}
