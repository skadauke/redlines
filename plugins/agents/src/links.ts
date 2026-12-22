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

/**
 * A Markdown link, `[words](address)` or `[words](<address>)`: two groups, the words and the address.
 * The words hold no bracket, so that a long line of `[a` is read once (review of #2032).
 */
export const MARKDOWN_LINK = String.raw`\[([^\[\]\n]+)\]\(<?(${TARGET})>?\)`;

/**
 * A web address written out: one group. Not in the middle of a word or of another address; what
 * ends a sentence after it (`.`, `,`, `)` with no `(` in the address) is taken off by `bareLink`.
 */
export const BARE_LINK = String.raw`(?<![\w/@.:-])((?:https?:\/\/|mailto:)[^\s<>()\[\]\`"]+(?:\([^\s<>()\`"]*\)[^\s<>()\[\]\`"]*)*)`;

/** What ends a sentence, or a bold or italic span, after an address, and isn't part of it. */
const TRAILING = ".,;:!?'*_";

/**
 * A written-out address as `BARE_LINK` matched it: the address, and what follows it that isn't.
 * Taken off from the end, not by a pattern: one anchored at the end tries again from every mark
 * in a long run of them (review of #2032).
 */
export function bareLink(matched: string): { url: string; rest: string } {
  let end = matched.length;
  while (end > 0 && TRAILING.includes(matched[end - 1] ?? '')) end--;
  return { url: matched.slice(0, end), rest: matched.slice(end) };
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
.rl-answer-link:focus-visible { outline: 2px solid var(--rl-ink-2); outline-offset: 1px; border-radius: 2px; }
.rl-answer-link-host { color: var(--rl-ink-2); }
`;

function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  document.head.append(style);
}

/** The characters that turn text's direction around, which could make an address read backwards. */
const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * An address as a person is shown it, on hover: a web address in the form the browser opens (the
 * host in punycode, so that a look-alike of another alphabet doesn't read as Latin, and other
 * letters escaped), and never a control that turns the text around.
 */
export function shownAddress(address: string): string {
  let shown = address;
  if (WEB.test(address)) {
    try {
      shown = new URL(address).href;
    } catch {
      // As written, without its controls.
    }
  }
  return shown.replace(BIDI_CONTROLS, '');
}

/**
 * A link that only `follow` follows. It has no `href`: an answer is an agent's text, and an address
 * on the link would let a middle click, a ⌘-click, Open Link or a drag take the window there
 * (review of #1957). It is a link to the keyboard and VoiceOver all the same, and Return follows it.
 */
function anchor(words: string, address: string, follow: () => void, host?: string): HTMLElement {
  addStyle();
  const link = document.createElement('a');
  link.className = 'rl-answer-link';
  link.setAttribute('role', 'link');
  link.tabIndex = 0;
  link.dataset['address'] = address;
  // The words may say one address and the link go to another: the real one shows on hover, as
  // the browser would open it (review of #1957).
  link.title = shownAddress(address);
  // Nor do the words turn around, to read as an address they aren't (review of #2032).
  link.textContent = words.replace(BIDI_CONTROLS, '');
  // Words that look like an address of another host say where the link goes, in sight.
  if (host !== undefined) {
    const shown = document.createElement('span');
    shown.className = 'rl-answer-link-host';
    shown.textContent = ` (${host})`;
    link.append(shown);
  }
  const go = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    follow();
  };
  link.addEventListener('click', go);
  // A middle click follows it as a click does; no other button does anything.
  link.addEventListener('auxclick', (event) => {
    if (event.button === 1) go(event);
    else event.preventDefault();
  });
  link.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') go(event);
  });
  link.addEventListener('dragstart', (event) => event.preventDefault());
  return link;
}

/**
 * The host the link goes to, where its words look like an address of another host
 * (`[https://good.example](https://evil.example/p)`): else undefined.
 */
function otherHost(words: string, url: string): string | undefined {
  // As they are drawn: a control that turns them around is taken out (review of #2032).
  const said = words.replace(BIDI_CONTROLS, '').trim();
  if (!/^(?:[a-z][\w+.-]*:\/\/|www\.)\S+$/i.test(said)) return undefined;
  try {
    const wordsHost = new URL(/^www\./i.test(said) ? `https://${said}` : said).host;
    const host = new URL(url).host;
    return host !== '' && wordsHost.toLowerCase() !== host.toLowerCase() ? host : undefined;
  } catch {
    return undefined;
  }
}

/** How long a file found, or not, is taken as it was: an answer drawn again asks again no sooner. */
const FOUND_FOR_MS = 10_000;
/** The most paths kept for each way of finding them. */
const FOUND_KEPT = 200;
const found = new WeakMap<
  (path: string) => Promise<FileTarget | null>,
  Map<string, { at: number; file: Promise<FileTarget | null> }>
>();

/**
 * `findFile(path)`, asked once in `FOUND_FOR_MS` for each path: every link to a file asks the host,
 * which looks at the disk, and an answer is drawn again as it streams (review of #1957).
 */
function findOnce(
  findFile: (path: string) => Promise<FileTarget | null>,
  path: string,
): Promise<FileTarget | null> {
  let kept = found.get(findFile);
  if (!kept) {
    kept = new Map<string, { at: number; file: Promise<FileTarget | null> }>();
    found.set(findFile, kept);
  }
  const now = Date.now();
  const had = kept.get(path);
  if (had && now - had.at < FOUND_FOR_MS) return had.file;
  if (kept.size >= FOUND_KEPT) {
    for (const [one, { at }] of kept) if (now - at >= FOUND_FOR_MS) kept.delete(one);
    if (kept.size >= FOUND_KEPT) kept.delete(kept.keys().next().value ?? '');
  }
  const file = findFile(path).catch(() => null);
  kept.set(path, { at: now, file });
  return file;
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
    return anchor(words, target.url, () => openLink(target.url), otherHost(words, target.url));
  }
  const { findFile } = deps;
  const shown = document.createElement('span');
  shown.textContent = words;
  if (!findFile) return shown;
  void findOnce(findFile, target.path).then((file) => {
    if (file === null) return;
    shown.replaceWith(anchor(words, file.file, () => file.open(target.line)));
  });
  return shown;
}
