// An agent's answer as plain rendered Markdown, alike wherever it is shown (#1194, #1956): the
// chat's messages, Ask's bubble and what More opens of an agent's reply. Paragraphs, headings,
// bulleted and numbered lists, quotes, fenced code, tables, rules, and inline code, bold, italic and
// links. The text is the agent's, so the DOM is built with `textContent` only and never with
// markup, and a link is drawn only for a web address or a file in the project (links.ts, #1881),
// and never navigates the window.

import { BARE_LINK, MARKDOWN_LINK, bareLink, linkNode, type LinkDeps } from './links.ts';

export interface MarkdownDeps extends LinkDeps {
  /**
   * Draws a citation marker, `[n]` (Ask's, which shows a passage of the document), or returns null
   * for one that stays as written. Without it, a marker is text.
   */
  cite?: (n: number, written: string) => Node | null;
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

/**
 * Code, a link, an address written out, bold, italic, then a citation marker; the first that starts
 * earliest wins, so `[1](https://…)` is a link.
 */
const INLINE = new RegExp(
  [
    '`([^`\\n]+)`',
    MARKDOWN_LINK,
    BARE_LINK,
    String.raw`\*\*([^*\n]+)\*\*`,
    '__([^_\\n]+)__',
    String.raw`(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])`,
    String.raw`(?<![\w_])_([^_\s][^_\n]*?)_(?![\w_])`,
    String.raw`\[(\d{1,2})\]`,
  ].join('|'),
  'g',
);

function inline(into: HTMLElement, text: string, deps: MarkdownDeps): void {
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > at) into.append(text.slice(at, match.index));
    const [whole, code, label, address, bare, bold, bold2, italic, italic2, number] = match;
    if (code !== undefined) into.append(el('code', undefined, code));
    else if (label !== undefined && address !== undefined) {
      into.append(linkNode(label, address, deps, whole));
    } else if (bare !== undefined) {
      const { url, rest } = bareLink(bare);
      into.append(linkNode(url, url, deps), rest);
    } else if (number !== undefined) {
      into.append(deps.cite?.(Number(number), whole) ?? whole);
    } else {
      // Bold and italic words may hold a link, code or a citation.
      const span = el(bold !== undefined || bold2 !== undefined ? 'strong' : 'em');
      inline(span, bold ?? bold2 ?? italic ?? italic2 ?? '', deps);
      into.append(span);
    }
    at = match.index + whole.length;
  }
  if (at < text.length) into.append(text.slice(at));
}

// Every pattern here runs on text from a file (a reply's More), so none may backtrack on a long line
// (review of #2032): each either matches a run that a fixed character ends, or is tried once, at the
// start of a line whose white space at the end is already taken off. What a pattern can't do in one
// pass (the closing #s of a heading, a rule, a table's rule) is done with string operations.

/** A fence: its marker and the language after it, on a line with no white space at its end. */
const FENCE = /^ {0,3}(```+|~~~+)[ \t]*([\w+-]*)$/;
/** A heading: its #s, and its words, white space and closing #s still on them. */
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const BULLET = /^(\s*)[-*•+]\s+(.*)$/;
const NUMBERED = /^(\s*)(\d{1,6})[.)]\s+(.*)$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
/** One cell of a table's rule: dashes, with a colon at an end for the column's alignment. */
const RULE_CELL = /^:?-+:?$/;

/** A heading's words, without the run of #s that may close it (after a space) or white space. */
function headingWords(words: string): string {
  const text = words.trimEnd();
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end--;
  // `# a #` closes with a #; `# C#` doesn't: the #s are part of the last word.
  if (end === text.length || (end > 0 && text[end - 1] !== ' ' && text[end - 1] !== '\t')) {
    return text;
  }
  return text.slice(0, end).trimEnd();
}

/** Whether `line` is a rule: three or more of one of -, * or _, with spaces between them. */
function isRule(line: string): boolean {
  if (/^ {4}/.test(line)) return false;
  const marks = line.replace(/[ \t]/g, '');
  const mark = marks[0];
  if (marks.length < 3 || (mark !== '-' && mark !== '*' && mark !== '_')) return false;
  for (const each of marks) if (each !== mark) return false;
  return true;
}

/** A table row's cells: split at each `|` that isn't escaped, the outer ones dropped. */
function cells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

/** Whether `line` and `next` start a table: a row of cells, then its rule, column for column. */
function startsTable(line: string, next: string | undefined): boolean {
  if (next === undefined || !line.includes('|') || !next.includes('-')) return false;
  if (!(next.includes('|') || line.trim().startsWith('|'))) return false;
  const rule = cells(next);
  return rule.every((cell) => RULE_CELL.test(cell)) && cells(line).length === rule.length;
}

/** Draws a table: its head, its rows (each as wide as the head), each column aligned as asked. */
function table(lines: readonly string[], deps: MarkdownDeps): HTMLElement {
  const [head = '', rule = '', ...rows] = lines;
  const columns = cells(head).length;
  const align = cells(rule).map((cell) =>
    cell.startsWith(':') && cell.endsWith(':')
      ? 'center'
      : cell.endsWith(':')
        ? 'right'
        : cell.startsWith(':')
          ? 'left'
          : '',
  );
  const row = (line: string, tag: 'th' | 'td') => {
    const tr = el('tr');
    const found = cells(line);
    for (let i = 0; i < columns; i++) {
      const cell = el(tag);
      if (align[i]) cell.style.textAlign = align[i] ?? '';
      inline(cell, found[i] ?? '', deps);
      tr.append(cell);
    }
    return tr;
  };
  const made = el('table');
  const thead = el('thead');
  thead.append(row(head, 'th'));
  made.append(thead);
  if (rows.length > 0) {
    const tbody = el('tbody');
    for (const line of rows) tbody.append(row(line, 'td'));
    made.append(tbody);
  }
  // Wider than the bubble or the sidebar, it scrolls sideways in place of the page.
  const wrap = el('div', 'rl-md-table');
  wrap.append(made);
  return wrap;
}

/** Draws `text` as an agent's answer, in a block with the classes `rl-md` and `className`. */
export function renderMarkdown(
  text: string,
  deps: MarkdownDeps = {},
  className = 'rl-chat-md',
): HTMLElement {
  addMarkdownStyle();
  const root = el('div', `rl-md ${className}`);
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length === 0) return;
    const p = el('p');
    inline(p, paragraph.join(' '), deps);
    root.append(p);
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const fence = FENCE.exec(line.trimEnd());
    if (fence) {
      flush();
      const marker = fence[1] ?? '```';
      const code: string[] = [];
      for (i++; i < lines.length && !(lines[i] ?? '').trimStart().startsWith(marker); i++) {
        code.push(lines[i] ?? '');
      }
      const pre = el('pre');
      pre.append(el('code', undefined, code.join('\n')));
      root.append(pre);
      continue;
    }
    if (line.trim() === '') {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const level = Math.min(6, (heading[1] ?? '#').length);
      const h = el('div', `rl-md-h rl-chat-h rl-md-h${Math.min(level, 3)}`);
      h.setAttribute('role', 'heading');
      h.setAttribute('aria-level', String(level));
      inline(h, headingWords(heading[2] ?? ''), deps);
      root.append(h);
      continue;
    }
    if (startsTable(line, lines[i + 1])) {
      flush();
      const rows = [line, lines[i + 1] ?? ''];
      for (i += 2; i < lines.length && (lines[i] ?? '').includes('|'); i++) {
        rows.push(lines[i] ?? '');
      }
      i--;
      root.append(table(rows, deps));
      continue;
    }
    if (isRule(line)) {
      flush();
      root.append(el('hr'));
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length; i++) {
        const q = QUOTE.exec(lines[i] ?? '');
        if (!q) break;
        quoted.push(q[1] ?? '');
      }
      i--;
      const block = el('blockquote');
      inline(block, quoted.join(' ').trim(), deps);
      root.append(block);
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const list = el(bullet ? 'ul' : 'ol');
      if (numbered && Number(numbered[2]) !== 1) list.setAttribute('start', numbered[2] ?? '1');
      for (; i < lines.length; i++) {
        const next = lines[i] ?? '';
        const item = (bullet ? BULLET : NUMBERED).exec(next);
        if (item) {
          const li = el('li');
          inline(li, (bullet ? item[2] : item[3]) ?? '', deps);
          list.append(li);
        } else if (next.trim() !== '' && /^\s+\S/.test(next) && list.lastElementChild) {
          // A wrapped line of the item above.
          const li = list.lastElementChild as HTMLElement;
          li.append(' ');
          inline(li, next.trim(), deps);
        } else break;
      }
      i--;
      root.append(list);
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return root;
}

const STYLE_ID = 'rl-md-style';

// One look for an answer wherever it is (#1956). Lengths are multiplied by `--rl-md-scale`: 1 in the
// sidebar's chat, and the notes' scale in Ask's bubble and a reply, which follow the text size.
export const MARKDOWN_STYLE = `
.rl-qa-answer .rl-md, .rl-comment-more.rl-md { --rl-md-scale: var(--rl-note-scale, 1); }
.rl-md { overflow-wrap: anywhere; }
.rl-md > :first-child { margin-top: 0; }
.rl-md > :last-child { margin-bottom: 0; }
.rl-md p { margin: 0 0 calc(8px * var(--rl-md-scale, 1)); }
.rl-md ul, .rl-md ol { margin: 0 0 calc(8px * var(--rl-md-scale, 1)); padding-left: calc(20px * var(--rl-md-scale, 1)); }
.rl-md li { margin: 0 0 calc(3px * var(--rl-md-scale, 1)); }
.rl-md code { padding: 0 3px; border-radius: 4px; background: var(--rl-pressed); font-family: var(--rl-font-mono); font-size: var(--rl-size-ui-small); }
.rl-qa-answer .rl-md code, .rl-comment-more.rl-md code { font-size: var(--rl-size-ui-small-scaled); }
.rl-md pre { margin: 0 0 calc(8px * var(--rl-md-scale, 1)); padding: calc(8px * var(--rl-md-scale, 1)) calc(10px * var(--rl-md-scale, 1)); overflow-x: auto; border-radius: 8px; background: var(--rl-pressed); overflow-wrap: normal; }
.rl-md pre code { padding: 0; background: transparent; }
.rl-md blockquote { margin: 0 0 calc(8px * var(--rl-md-scale, 1)); padding-left: calc(10px * var(--rl-md-scale, 1)); border-left: 2px solid var(--rl-rule); color: var(--rl-ink-2); }
.rl-md hr { margin: calc(10px * var(--rl-md-scale, 1)) 0; border: 0; border-top: 1px solid var(--rl-rule); }
.rl-md a { color: inherit; text-decoration: underline; text-decoration-color: var(--rl-ink-3); text-underline-offset: 2px; }
.rl-md-h { margin: calc(10px * var(--rl-md-scale, 1)) 0 calc(4px * var(--rl-md-scale, 1)); font-weight: 700; }
.rl-md > .rl-md-h:first-child { margin-top: 0; }
.rl-md-table { margin: 0 0 calc(8px * var(--rl-md-scale, 1)); max-width: 100%; overflow-x: auto; }
.rl-md table { border-collapse: collapse; overflow-wrap: normal; }
.rl-md th, .rl-md td { padding: calc(3px * var(--rl-md-scale, 1)) calc(8px * var(--rl-md-scale, 1)); border-bottom: 1px solid var(--rl-rule); text-align: left; vertical-align: top; }
.rl-md th { font-weight: 700; border-bottom-color: var(--rl-ink-3); }
.rl-md th:first-child, .rl-md td:first-child { padding-left: 0; }
.rl-md tr:last-child td { border-bottom: 0; }
`;

/** Puts the answers' look in the page, once. */
function addMarkdownStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = MARKDOWN_STYLE;
  document.head.append(style);
}
