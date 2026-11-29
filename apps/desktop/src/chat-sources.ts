// A chat answer's source in another file (#1381): `[2] notes/plan.md: "the words"`. The file is
// looked for as a comment's file link is (`resolveCitation`: beside the document, then at the
// project's root, and only inside the project, links followed). A document opens in a new window at
// the passage's line; an image or a PDF opens in its own app; anything else opens nowhere. Whatever
// can't be done is said plainly, and a passage that isn't in the file is never a silent wrong place:
// the file opens at its top, and the window says the passage wasn't found.

import { findQuote, resolveCitation } from '@redlines/agents';
import { NOT_A_DOCUMENT } from './host.ts';

export interface ChatFileDeps {
  /** The open document's path, or null for one not saved yet. */
  documentPath(): string | null;
  /** The project folder of a document, or null where it has none (too broad). */
  projectFolder(documentPath: string): Promise<string | null>;
  /** The file as it really is, links followed; rejects for one that isn't there. */
  realPath(path: string): Promise<string>;
  /** How a file opens: in a window, in its own app, or not at all. */
  opensIn(path: string): 'window' | 'default' | 'none';
  /** Lets the window read and open a document of the project; rejects with a line to show. */
  allowDocument(path: string): Promise<void>;
  read(path: string): Promise<string>;
  /** Opens a document in a new window, at a line (1 is the first). */
  openInNewWindow(path: string, line?: number): unknown;
  /** Opens an image or a PDF in its own app; rejects with a line to show. */
  openDefault(path: string, root: string): Promise<void>;
  notice(message: string): void;
}

/** The name of a path, as a line says it. */
const nameOf = (path: string) => `“${path.slice(path.lastIndexOf('/') + 1)}”`;

/** The line (1 is the first) that `at` is on in `text`. */
function lineAt(text: string, at: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

/** The file `file` names, really inside the document's project, and the project's folder. */
async function locate(
  deps: ChatFileDeps,
  file: string,
): Promise<{ path: string; root: string } | string> {
  const document = deps.documentPath();
  if (document === null) return `Save this document to open ${nameOf(file)} beside it.`;
  const root = await deps.projectFolder(document).catch(() => null);
  if (root === null) return `Couldn’t open ${nameOf(file)}: this document has no project folder.`;
  const real = await deps.realPath(root).catch(() => root);
  const inside = real === '/' ? '/' : `${real}/`;
  const folder = document.slice(0, Math.max(document.lastIndexOf('/'), 0));
  for (const place of resolveCitation(file, folder, root)) {
    const path = await deps.realPath(place).catch(() => null);
    if (path !== null && path.startsWith(inside)) return { path, root: real };
  }
  return `Couldn’t find ${nameOf(file)} in this document’s project.`;
}

/** Opens the passage `quote` of the file `file` names, or says why it can't. */
export async function openPassageFile(
  deps: ChatFileDeps,
  file: string,
  quote: string,
): Promise<void> {
  // A path from an agent's answer: nothing with a NUL, and nothing from a home folder (`~`).
  if (file.includes('\0') || file.startsWith('~')) {
    return deps.notice(`Couldn’t find ${nameOf(file)} in this document’s project.`);
  }
  const found = await locate(deps, file);
  if (typeof found === 'string') return deps.notice(found);
  const { path, root } = found;
  const opens = deps.opensIn(path);
  if (opens === 'none') return deps.notice(`Couldn’t open ${nameOf(path)}. ${NOT_A_DOCUMENT}`);
  if (opens === 'default') {
    return deps.openDefault(path, root).catch((error: unknown) => {
      deps.notice(error instanceof Error ? error.message : String(error));
    });
  }
  let text: string;
  try {
    await deps.allowDocument(path);
    text = await deps.read(path);
  } catch (error) {
    return deps.notice(typeof error === 'string' ? error : `Couldn’t open ${nameOf(path)}.`);
  }
  const at = findQuote(text, quote);
  if (at === null) {
    deps.notice(`That passage is no longer in ${nameOf(path)}, so it opens at the top.`);
    deps.openInNewWindow(path);
    return;
  }
  deps.openInNewWindow(path, lineAt(text, at.from));
}
