// File › Render with Quarto… (#1605): the document rendered by `quarto render` to HTML or PDF as it
// reads now, with its pending changes accepted: a clean copy of its text, never the file with its
// marks (the app writes the copy beside the document, runs Quarto on it, names the result after the
// document and opens it: src-tauri/src/quarto.rs). The page asks which format in a sheet, shows that
// it is working, and shows Quarto's own words in a sheet where it fails.

import { newestView } from '@redlines/format';
import type { Host } from './host.ts';

/** Whether a document can be rendered by Quarto: a saved `.qmd` or `.Rmd` file. */
export const isQuartoFile = (path: string | null): path is string =>
  path !== null && /\.(?:qmd|rmd)$/i.test(path);

/** What `renderWithQuarto` needs from the window. */
export interface RenderParts {
  host: Pick<Host, 'askQuartoFormat' | 'renderWithQuarto' | 'tellQuartoFailed'>;
  /** The document's path and name, and its text as the file has it, marks and ledger in it. */
  path: string;
  name: string;
  text: string;
  /** Shows that Quarto is working, until the card is closed (a notification: it never interrupts). */
  working: () => { close(): void };
  /** Says a short thing that needs no answer. */
  say: (words: string) => void;
}

/**
 * Asks for the format, renders, and says how it went: nothing for Cancel, a card while Quarto works,
 * a sheet with Quarto's words where it fails, and a line where it made the file (which the app has
 * opened).
 */
export async function renderWithQuarto(parts: RenderParts): Promise<void> {
  const { host, path, name } = parts;
  const { askQuartoFormat, renderWithQuarto: render, tellQuartoFailed } = host;
  if (!askQuartoFormat || !render || !tellQuartoFailed) return;
  const format = await askQuartoFormat(name);
  if (format === null) return;
  // The text as it reads now: every change accepted, no marker, no ledger. Quarto would read the
  // markers as the comments they are, but a change inside a chunk, or a ledger, is not its business.
  const clean = newestView(parts.text).text;
  const card = parts.working();
  try {
    const rendered = await render(path, clean, format);
    if (rendered.path === null) await tellQuartoFailed(name, rendered.log);
    else parts.say(`Rendered “${name}” as ${format === 'html' ? 'HTML' : 'a PDF'}.`);
  } finally {
    card.close();
  }
}
