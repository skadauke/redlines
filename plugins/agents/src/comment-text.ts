// What a comment's note shows of its text (spec: How agents write, The file sidebar): an agent's
// longer message folded behind More, and a path or `path:line` naming a real file inside the
// project as a link, which opens it or says the app doesn't. In an agent's comment, a Markdown link
// and a web address written out are links too (links.ts, #1881). None of it is written to the file:
// the fold is per-person state and a link is worked out when the comment is shown. The text is
// untrusted, so the DOM is built with `textContent` only.

import { foldComment } from '@redlines/agent-tools';
import type { Person } from '@redlines/format';
import {
  BARE_LINK,
  MARKDOWN_LINK,
  bareLink,
  linkNode,
  type FileTarget,
  type LinkDeps,
} from './links.ts';
import { renderMarkdown } from './markdown.ts';

interface Citation {
  /** Where the citation starts and ends in the text, the line number included. */
  from: number;
  to: number;
  path: string;
  line?: number;
}

// A path made of names, with an optional `./`, `../` or `/` in front. Not after a character that
// would make it the middle of something else, such as a URL or an address.
const CITATION =
  /(?<![\w/:.@~-])((?:\.{1,2}\/|\/)?(?:[\w@+~-][\w.@+~-]*\/)*[\w@+~-][\w.@+~-]*)(?::(\d+))?/g;
// A file name ends in a dot and a word that starts with a letter, so `e.g.` and `1.5` are not files.
const EXTENSION = /\.[A-Za-z][A-Za-z0-9]+$/;

/** The files a text names: `importer.ts:42`, `docs/format.md`, `src/a.ts:3`. */
export function findCitations(text: string): Citation[] {
  const found: Citation[] = [];
  for (const match of text.matchAll(CITATION)) {
    const name = match[1] ?? '';
    // A full stop at the end of a sentence is not part of the name, and then no line follows it.
    const path = name.replace(/\.+$/, '');
    if (!EXTENSION.test(path)) continue;
    const line = match[2] !== undefined && path === name ? Number(match[2]) : undefined;
    const to = match.index + path.length + (line === undefined ? 0 : match[0].length - name.length);
    found.push({ from: match.index, to, path, ...(line === undefined ? {} : { line }) });
  }
  return found;
}

/** `path` with `.` and `..` worked out, or null when `..` climbs out of the top. */
function normalize(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return `/${parts.join('/')}`;
}

/**
 * The places a cited path may be, in the order to look: next to the document, then at the project
 * root. Only a place inside the project is one: `../../etc/passwd` and a path outside it have none.
 */
export function resolveCitation(path: string, documentFolder: string, root: string): string[] {
  const top = normalize(root);
  if (top === null) return [];
  const prefix = top === '/' ? '/' : `${top}/`;
  const bases = path.startsWith('/') ? [''] : [documentFolder, root];
  const places: string[] = [];
  for (const base of bases) {
    const place = normalize(path.startsWith('/') ? path : `${base}/${path}`);
    if (place !== null && place.startsWith(prefix) && !places.includes(place)) places.push(place);
  }
  return places;
}

export interface CommentTextDeps {
  /** Opens a web address an agent's comment links to, in the browser. Without it, it is text. */
  openLink?: (url: string) => void;
  /** The open document's path, or null for one not saved yet. */
  documentPath(): string | null;
  /** The project folder of a document: the folder a link may open files in. */
  projectFolder(documentPath: string): Promise<string | null>;
  /** The file as it really is, links followed. Rejects for a file that is not there. */
  realPath(path: string): Promise<string>;
  /**
   * How a file named by a citation opens: `window` for a document, in a new window; `default` for
   * an image or a PDF, in its default app; `none` for any other file, which the app doesn't open,
   * and whose link says so (`cannotOpen`).
   */
  opensIn(path: string): 'window' | 'default' | 'none';
  /** Opens a file in a new window, at a line. */
  open(path: string, line?: number): void;
  /** Opens an image or a PDF, inside the project folder `root`, in its default app. */
  openDefault(path: string, root: string): void;
  /** Says that the app doesn't open the file at `path`, whose link the person followed (`none`). */
  cannotOpen(path: string): void;
}

interface CommentTextEntry {
  /** The comment's or reply's id, which More is remembered by. */
  id?: string;
  by: string;
  text: string;
  /** Asks the rail to lay itself out again: the note's size changed. */
  resized?(): void;
}

const STYLE_ID = 'rl-comment-text-style';
const STYLE = `
.rl-citation {
  color: inherit;
  text-decoration: underline;
  text-decoration-color: var(--rl-rule);
  text-underline-offset: 2px;
  cursor: pointer;
}
.rl-citation:hover { text-decoration-color: currentColor; }
.rl-citation:focus-visible { outline: 2px solid var(--rl-ink-2); outline-offset: 1px; border-radius: 2px; }
.rl-more {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--rl-ink-2);
  font: inherit;
  cursor: pointer;
}
.rl-more:hover { color: var(--rl-ink); }
.rl-comment-more { display: block; margin-top: 0.6em; }
`;

function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  document.head.append(style);
}

/** Which More are open, for as long as the window is: per person, and never saved. */
const opened = new Set<string>();

/** A project as the window sees it: its folder, and the folder as it really is. */
interface Project {
  root: string;
  real: string;
}

/** The project found for a document, kept a while so that each note doesn't ask again. */
const projects = new Map<string, { at: number; project: Promise<Project | null> }>();
const PROJECT_KEPT_MS = 10_000;

function projectOf(deps: CommentTextDeps, documentPath: string): Promise<Project | null> {
  const known = projects.get(documentPath);
  if (known && Date.now() - known.at < PROJECT_KEPT_MS) return known.project;
  const project = deps
    .projectFolder(documentPath)
    .then(async (root) => (root === null ? null : { root, real: await deps.realPath(root) }))
    .catch(() => null);
  projects.set(documentPath, { at: Date.now(), project });
  return project;
}

/** Where a citation's file is, and how it opens: only a file really inside the project has one. */
interface Target {
  file: string;
  root: string;
  opensIn: 'window' | 'default' | 'none';
}

async function findFiles(deps: CommentTextDeps, citations: Citation[]): Promise<(Target | null)[]> {
  const documentPath = deps.documentPath();
  if (documentPath === null) return citations.map(() => null);
  const project = await projectOf(deps, documentPath);
  if (project === null) return citations.map(() => null);
  const folder = documentPath.slice(0, Math.max(documentPath.lastIndexOf('/'), 0));
  const inside = project.real === '/' ? '/' : `${project.real}/`;
  return Promise.all(
    citations.map(async ({ path }): Promise<Target | null> => {
      for (const place of resolveCitation(path, folder, project.root)) {
        // The file as it really is: a link inside the project that points out is not inside it.
        const file = await deps.realPath(place).catch(() => null);
        if (file === null || !file.startsWith(inside)) continue;
        return { file, root: project.real, opensIn: deps.opensIn(file) };
      }
      return null;
    }),
  );
}

/** Opens a file a link found, as the app opens a file from a link. */
function follow(deps: CommentTextDeps, { file, root, opensIn }: Target, line?: number): void {
  if (opensIn === 'window') deps.open(file, line);
  else if (opensIn === 'default') deps.openDefault(file, root);
  // A file the app doesn't open opens nothing, from here or anywhere: not even in another app.
  else deps.cannotOpen(file);
}

/**
 * The files an answer's links name (#1881), found as a comment's citations are: inside the open
 * document's project, as they really are, and opened as a comment's citation opens them.
 */
export function fileLinks(deps: CommentTextDeps): Required<Pick<LinkDeps, 'findFile'>> {
  return {
    findFile: async (path): Promise<FileTarget | null> => {
      const [target] = await findFiles(deps, [{ from: 0, to: 0, path }]);
      if (!target) return null;
      return { file: target.file, open: (line) => follow(deps, target, line) };
    },
  };
}

/** A link written in an agent's comment: where it is in the text, and what draws it. */
interface Written {
  from: number;
  to: number;
  node(): Node;
}

const WRITTEN = new RegExp(`${MARKDOWN_LINK}|${BARE_LINK}`, 'g');

/** The Markdown links and web addresses in `text`. */
function writtenLinks(text: string, deps: LinkDeps): Written[] {
  const found: Written[] = [];
  for (const match of text.matchAll(WRITTEN)) {
    const [whole, label, address, bare] = match;
    if (label !== undefined && address !== undefined) {
      found.push({
        from: match.index,
        to: match.index + whole.length,
        node: () => linkNode(label, address, deps, whole),
      });
    } else if (bare !== undefined) {
      const { url } = bareLink(bare);
      found.push({
        from: match.index,
        to: match.index + url.length,
        node: () => linkNode(url, url, deps),
      });
    }
  }
  return found;
}

/** The link of a citation whose file is known, which opens it. */
function citationLink(
  words: string,
  target: Target,
  citation: Citation,
  deps: CommentTextDeps,
): HTMLAnchorElement {
  // No `href`, as an answer's links have none (#1957): only a click or Return follows it.
  const link = document.createElement('a');
  link.className = 'rl-citation';
  link.setAttribute('role', 'link');
  link.tabIndex = 0;
  link.title = target.file;
  link.textContent = words;
  const go = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    follow(deps, target, citation.line);
  };
  link.addEventListener('click', go);
  link.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') go(event);
  });
  link.addEventListener('dragstart', (event) => event.preventDefault());
  return link;
}

/**
 * The citations in the text of `root`, drawn Markdown, made links once their files are found: in
 * each run of text that isn't already a link or a button. Resolves to whether any was.
 */
async function linkCitations(
  root: HTMLElement,
  deps: CommentTextDeps,
  measured: (change: () => void) => void,
): Promise<boolean> {
  const runs: { node: Text; citations: Citation[] }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('a, button')) continue;
    const citations = findCitations(node.textContent ?? '');
    if (citations.length > 0) runs.push({ node: node as Text, citations });
  }
  if (runs.length === 0) return false;
  const files = await findFiles(
    deps,
    runs.flatMap(({ citations }) => citations),
  );
  if (files.every((file) => file === null)) return false;
  measured(() => {
    let index = 0;
    for (const { node, citations } of runs) {
      const text = node.textContent ?? '';
      const parts: (string | Node)[] = [];
      let at = 0;
      for (const citation of citations) {
        const target = files[index++];
        if (!target) continue;
        parts.push(text.slice(at, citation.from));
        parts.push(citationLink(text.slice(citation.from, citation.to), target, citation, deps));
        at = citation.to;
      }
      if (at > 0) {
        parts.push(text.slice(at));
        node.replaceWith(fragment(parts));
      }
    }
  });
  return true;
}

/**
 * `parts` in one fragment. Not spread into one call: a text of many links has more parts than a
 * call takes arguments (review of #2032).
 */
function fragment(parts: (string | Node)[]): DocumentFragment {
  const made = document.createDocumentFragment();
  for (const part of parts) made.append(part);
  return made;
}

/** What More opens of an agent's reply, once drawn, and the note it is in now. */
interface DrawnMore {
  el: HTMLElement;
  entry: CommentTextEntry;
}

/** The most replies' More kept drawn. */
const MORE_KEPT = 50;
/** By the comment and its text: a note is drawn again for every edit, its More only once. */
const drawnMore = new Map<string, DrawnMore>();

/**
 * What More opens of an agent's reply, drawn as the chat draws an answer (#1956), its paths made
 * links once their files are found. It is drawn when it is first opened, and not again while its
 * text is the same (review of #2032): its text comes from the file, and a note is drawn again for
 * every edit.
 */
function moreOf(
  key: string,
  more: string,
  entry: CommentTextEntry,
  deps: CommentTextDeps,
): HTMLElement {
  const id = `${key}\0${more}`;
  const kept = drawnMore.get(id);
  if (kept) {
    // The newest is kept longest, and the note it goes into now is the one to measure again.
    drawnMore.delete(id);
    drawnMore.set(id, kept);
    kept.entry = entry;
    return kept.el;
  }
  const el = renderMarkdown(
    more,
    { ...(deps.openLink ? { openLink: deps.openLink } : {}), ...fileLinks(deps) },
    'rl-comment-more',
  );
  const drawn: DrawnMore = { el, entry };
  drawnMore.set(id, drawn);
  if (drawnMore.size > MORE_KEPT) drawnMore.delete(drawnMore.keys().next().value ?? '');
  void linkCitations(el, deps, (change) => {
    // The rail measures again only if the links changed the note's size.
    const note = el.parentElement;
    const before = note?.offsetHeight;
    change();
    if (note && note.offsetHeight !== before) drawn.entry.resized?.();
  });
  return el;
}

/** `text` in `into`, with its written links, and a link for each citation whose file is known. */
function fill(
  into: HTMLElement,
  text: string,
  written: Written[],
  citations: Citation[],
  files: (Target | null)[],
  deps: CommentTextDeps,
): void {
  const links: { from: number; to: number; node(): Node }[] = [...written];
  citations.forEach((citation, i) => {
    const target = files[i];
    if (target === null || target === undefined) return;
    const node = () => citationLink(text.slice(citation.from, citation.to), target, citation, deps);
    links.push({ from: citation.from, to: citation.to, node });
  });
  links.sort((a, b) => a.from - b.from);
  const parts: (string | Node)[] = [];
  let at = 0;
  for (const link of links) {
    parts.push(text.slice(at, link.from), link.node());
    at = link.to;
  }
  parts.push(text.slice(at));
  into.replaceChildren(fragment(parts));
}

/** A piece of a comment's text: its first paragraph, or what More opens. */
interface Piece {
  el: HTMLElement;
  text: string;
  written: Written[];
  citations: Citation[];
}

/** A piece of `text`, its written links drawn: the paths that aren't in one may be citations. */
function piece(el: HTMLElement, text: string, agent: boolean, deps: CommentTextDeps): Piece {
  const written = agent
    ? writtenLinks(text, {
        ...(deps.openLink ? { openLink: deps.openLink } : {}),
        ...fileLinks(deps),
      })
    : [];
  const inLink = (c: Citation) => written.some(({ from, to }) => c.from < to && c.to > from);
  const citations = findCitations(text).filter((c) => !inLink(c));
  if (written.length > 0) fill(el, text, written, [], [], deps);
  else el.textContent = text;
  return { el, text, written, citations };
}

/**
 * What a note shows of a comment's text. For an agent's comment it is the first paragraph and a
 * quiet More that opens the rest in place; a person's comment is always whole. A path that names a
 * file inside the project is drawn plain first, and becomes a link once the file is found.
 */
export function renderCommentText(
  entry: CommentTextEntry,
  person: Person | undefined,
  deps: CommentTextDeps,
): HTMLElement {
  addStyle();
  const { shown, more } =
    person?.agent === true ? foldComment(entry.text) : { shown: entry.text, more: null };
  const root = document.createElement('span');
  root.className = 'rl-comment-text';
  const agent = person?.agent === true;
  const first = document.createElement('span');
  root.append(first);
  const pieces = [piece(first, shown, agent, deps)];

  // What More opens of an agent's reply is drawn as Markdown when it is opened (`moreOf`). Its
  // first line stays as typed, as a person's comment does.
  if (more !== null) {
    const open = opened;
    // By the comment, not by the call: a note is drawn again for every edit.
    const key = `${deps.documentPath() ?? ''}\0${entry.id ?? `${entry.by}\0${entry.text}`}`;
    let rest: HTMLElement | null = null;
    if (!agent) {
      rest = document.createElement('span');
      rest.className = 'rl-comment-more';
      pieces.push(piece(rest, more, agent, deps));
    }
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'rl-more';
    const draw = () => {
      toggle.textContent = open.has(key) ? 'Less' : 'More';
      if (open.has(key)) {
        rest ??= moreOf(key, more, entry, deps);
        root.append(rest);
      } else rest?.remove();
    };
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      if (open.has(key)) open.delete(key);
      else open.add(key);
      draw();
      entry.resized?.();
    });
    root.append(' ', toggle);
    draw();
  }

  const all = pieces.flatMap(({ citations }) => citations);
  if (all.length > 0) {
    void findFiles(deps, all).then((files) => {
      if (files.every((file) => file === null)) return;
      const before = root.offsetHeight;
      let index = 0;
      for (const { el, text, written, citations } of pieces) {
        fill(el, text, written, citations, files.slice(index, index + citations.length), deps);
        index += citations.length;
      }
      // The rail measures again only if the links changed the note's size.
      if (root.offsetHeight !== before) entry.resized?.();
    });
  }
  return root;
}
