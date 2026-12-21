// File › Export to Word…: the document as a .docx, through a save panel (the host writes it), and a
// notification that says what Word can't hold, never a dialog. `@redlines/word` is loaded when this
// runs, so the window that never exports never loads it (and the editor never imports it).
// Import comes here too, as "Open .docx…" into a new unsaved document, once the reader lands.

import type { Host } from './host.ts';
import { basename, dirname } from './host.ts';
import { markdownDialect } from './file-names.ts';
import { PASSING_MS } from './ui/notifications.ts';
import type { NotificationOptions } from './ui/notifications.ts';

interface WordExportParts {
  host: Pick<Host, 'exportWord' | 'reveal'>;
  /** The document's text, with its marks. */
  text: string;
  /** The document's name, as its title shows it (`Plan.md`), or Untitled. */
  name: string;
  /** The document's file, if it has one. */
  path: string | null;
  show(options: NotificationOptions): void;
  /**
   * The bytes of the picture the document links at `src`, or undefined when the app may not read it
   * (the host's rules: only a file inside the document's folder for pictures) or it isn't there.
   */
  images?: (src: string) => Promise<Uint8Array | undefined>;
  /**
   * The text of a file the document names, its bibliography or its style, by the path it writes, or
   * undefined when the app may not read it (named-files.ts) or it isn't there.
   */
  files?: (path: string) => Promise<string | undefined>;
  /** Whether Finder is there to show the file in (the app, not a tab). */
  canReveal: boolean;
}

/** The name the save panel starts with: the document's, with `.docx`. */
export function wordName(name: string): string {
  return `${name.replace(/\.(md|markdown|mdx|txt|qmd|rmd)$/i, '')}.docx`;
}

/** Exports the document; resolves to the saved file's name, or null when the person cancelled. */
export async function exportToWord(parts: WordExportParts): Promise<string | null> {
  const { exportDocx } = await import('@redlines/word');
  // What the export leaves out is what it says it left out: a picture it read is no longer missing.
  const report: { kind: string; message: string }[] = [];
  // A .qmd or .Rmd file's cross-references are Quarto's, even in a part with no other Quarto (#1709).
  const dialect = markdownDialect(parts.path ?? parts.name);
  const bytes = await exportDocx(parts.text, {
    report,
    ...(dialect ? { dialect } : {}),
    ...(parts.images ? { images: parts.images } : {}),
    ...(parts.files ? { files: parts.files } : {}),
  });
  const saved = await parts.host.exportWord(
    bytes,
    wordName(parts.name),
    parts.path ? dirname(parts.path) : null,
  );
  if (saved === null) return null;
  const left = report.map((entry) => entry.message);
  parts.show({
    key: 'word-export',
    // What Word can't hold stays until it is read, as a warning; a plain success passes by, as news.
    kind: left.length === 0 ? 'news' : 'warning',
    text: [`Exported to “${basename(saved)}”.`, ...left].join(' '),
    ...(parts.canReveal
      ? {
          action: {
            label: 'Show in Finder',
            run: (card) => {
              card.close();
              // A file Finder can't show (moved since) is said, never an error in the page.
              parts.host.reveal(saved).catch((error: unknown) => {
                console.error('Could not show the exported file in Finder', error);
                parts.show({
                  key: 'word-export',
                  kind: 'refusal',
                  text: `Couldn’t show “${basename(saved)}” in Finder.`,
                  timeout: PASSING_MS,
                });
              });
            },
          },
        }
      : {}),
    ...(left.length === 0 ? { timeout: PASSING_MS } : {}),
  });
  return saved;
}
