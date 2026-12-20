// Links in an agent's answer (#1881), in Ask's bubble, a comment's replies and the chat: a Markdown
// link, `[words](address)`, and a web address written out are drawn as links. A web address opens
// in the browser (or the mail app, for `mailto:`); a file inside the document's project opens in
// Redlines, at the line if the link names one. Only `https:`, `http:` and `mailto:` addresses and
// files inside the project are links: anything else is drawn as the agent wrote it, as text. The
// address a link really goes to shows on hover, whatever its words say. The text is the agent's,
// so the DOM is built with `textContent` only.

/** Where a link goes: a web address, or a file named by its path (and a line in it). */
export type LinkTarget =
  { kind: 'web'; url: string } | { kind: 'file'; path: string; line?: number };

/** A file a link names, found inside the project. */
export interface FileTarget {
  /** The file as it really is: what the link shows on hover. */
  file: string;
  /** Opens it, at a line: a document in Redlines, another file as the app opens it from a link. */
  open(line?: number): void;
}

/** What draws a link and follows it. Without a part, the links it would draw are text. */
export interface LinkDeps {
  /** Opens a web address (`https:`, `http:` or `mailto:`) in the browser or the mail app. */
  openLink?: (url: string) => void;
  /** The file `path` names, inside the open document's project, or null when there is none. */
  findFile?: (path: string) => Promise<FileTarget | null>;
}

// What an address in a link may be: no white space or angle brackets, and parentheses only in
// pairs, as in `https://en.wikipedia.org/wiki/Markdown_(disambiguation)`.
const TARGET = String.raw`[^\s<>()]*(?:\([^\s<>()]*\)[^\s<>()]*)*`;

/** A Markdown link, `[words](address)` or `[words](<address>)`: two groups, the words and the address. */
export const MARKDOWN_LINK = String.raw`\[([^\]\n]+)\]\(<?(${TARGET})>?\)`;

/**
 * A web address written out: one group. Not in the middle of a word or of another address; what
 * ends a sentence after it (`.`, `,`, `)` with no `(` in the address) is taken off by `bareLink`.
 */
export const BARE_LINK = String.raw`(?<![\w/@.:-])((?:https?:\/\/|mailto:)[^\s<>()\[\]\`"]+(?:\([^\s<>()\`"]*\)[^\s<>()\[\]\`"]*)*)`;

/** What ends a sentence, or a bold or italic span, after an address, and isn't part of it. */
const TRAILING = /[.,;:!?'*_]+$/;

/** A written-out address as `BARE_LINK` matched it: the address, and what follows it that isn't. */
export function bareLink(matched: string): { url: string; rest: string } {
  const trailing = TRAILING.exec(matched)?.[0] ?? '';
  return { url: matched.slice(0, matched.length - trailing.length), rest: trailing };
}

const WEB = /^(?:https?:\/\/[^/?#\s]|mailto:[^\s])/i;
// A path that ends in a file name with an extension, then a line: `src/a.ts:42`, `a.ts#L42` or
// `a.ts#L42-L50` (the first line is the one opened), or `a.ts:42:7` (a column, which is ignored).
// No colon but a line's: an address with a scheme (`javascript:`, `file:`, `data:`) is no file. A
// space is one written `%20`: an address in a link has none of its own.
const FILE =
  /^((?:\.{1,2}\/|\/)?(?:[^\n:#?/]+\/)*[^\n:#?/]+\.[A-Za-z][A-Za-z0-9]*)(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)?$/;

/** Where a link's address goes, or null for one that isn't drawn as a link. */
export function linkTarget(address: string): LinkTarget | null {
  if (WEB.test(address)) {
    try {
      const url = new URL(address);
      if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:') {
        return { kind: 'web', url: address };
      }
    } catch {
      return null;
    }
    return null;
  }
  let path: string;
  try {
    path = decodeURI(address);
  } catch {
    return null;
  }
  const file = FILE.exec(path);
  if (!file) return null;
  const line = file[2] ?? file[3];
  return {
    kind: 'file',
    path: file[1] ?? path,
    ...(line === undefined ? {} : { line: Number(line) }),
  };
}

const STYLE_ID = 'rl-answer-link-style';
const STYLE = `
.rl-answer-link {
  color: inherit;
  text-decoration: underline;
  text-decoration-color: var(--rl-ink-3);
  text-underline-offset: 2px;
  cursor: pointer;
}
.rl-answer-link:hover { text-decoration-color: currentColor; }
`;

function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  document.head.append(style);
}

function anchor(
  words: string,
  address: string,
  follow: () => void,
  href = address,
): HTMLAnchorElement {
  addStyle();
  const link = document.createElement('a');
  link.className = 'rl-answer-link';
  link.href = href;
  // The words may say one address and the link go to another: the real one shows on hover.
  link.title = address;
  link.textContent = words;
  link.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    follow();
  });
  return link;
}

/**
 * The link for `words` going to `address`, as `deps` can follow it. A file's link is drawn as its
 * words first, and becomes a link once the file is found inside the project; one that isn't stays
 * text. `written` is what is drawn for an address that is no link: the link as the agent wrote it.
 */
export function linkNode(words: string, address: string, deps: LinkDeps, written = words): Node {
  const target = linkTarget(address);
  if (target === null) return document.createTextNode(written);
  if (target.kind === 'web') {
    const { openLink } = deps;
    if (!openLink) return document.createTextNode(words);
    return anchor(words, target.url, () => openLink(target.url));
  }
  const { findFile } = deps;
  const shown = document.createElement('span');
  shown.textContent = words;
  if (!findFile) return shown;
  void findFile(target.path)
    .then((found) => {
      if (found === null) return;
      shown.replaceWith(anchor(words, found.file, () => found.open(target.line), '#'));
    })
    .catch(() => {});
  return shown;
}
