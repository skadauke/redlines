// A deletion of all the text of an inline format (`**a**`, `~~a~~`, a code span) takes the format's
// delimiters too, from the outermost format it empties: what a fine write leaves, `****`, is no
// format and no text, and read again it is something else (#584). Who applies it: the editor's
// tracking filter, for a key (its own `emptiedFormats`), and the harness's library writer
// (`packages/collab-sim`), which gives `trackedEdits` what the editor's filter would. `trackedEdits`
// itself does not: it writes the edit it is given, and `formatting.test.ts` holds that a format
// change keeps its syntax when its word is deleted, so that accepting both reads as the newest view.
// An agent's `str_replace` (`suggestReplace`) applies it to the edits its comparison finds, since
// the old text it was given may be only the word inside the delimiters; the tests in the agent
// tools, the command line and the editor's `applyAgentEdit` hold it.

import { blankAfter, blankBefore } from './blank-lines.ts';
import { micromark } from 'micromark';
import { gfmStrikethrough, gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough';
import { newestView } from './views.ts';
import type { TextChange } from './types.ts';

/** The delimiters of an inline format, the longest first, and the element that micromark writes. */
const FORMATS: readonly (readonly [string, string])[] = [
  ['**', 'strong'],
  ['__', 'strong'],
  ['~~', 'del'],
  ['*', 'em'],
  ['_', 'em'],
  ['`', 'code'],
];

const OPTIONS = {
  extensions: [gfmStrikethrough()],
  htmlExtensions: [gfmStrikethroughHtml()],
};

/** Whether the delimiters stand against `view[from, to)` and make one format around exactly it. */
function wraps(view: string, from: number, to: number, tag: string): boolean {
  // The paragraph, between blank lines in LF and CRLF alike (#2553).
  const start = blankBefore(view, from)?.to ?? 0;
  const paragraph = view.slice(start, blankAfter(view, to)?.from ?? view.length);
  // The text as it reads on its own, inside a format of the kind.
  const inner = micromark(view.slice(from, to), OPTIONS).replace(/^<p>([^]*)<\/p>\n?$/, '$1');
  return micromark(paragraph, OPTIONS).includes(`<${tag}>${inner}</${tag}>`);
}

/** `text` without the markers of the insertions it holds whole: each opener and its closer. */
function withoutInsertions(text: string): string {
  const ids = [
    ...text.matchAll(/<!--ins ([bcdfghjkmnpqrstvwxz][bcdfghjkmnpqrstvwxz23456789]{3})-->/g),
  ];
  let out = text;
  for (const [marker, id] of ids) {
    if (id !== undefined && out.includes(`<!--/${id}-->`)) {
      out = out.replace(marker, '').replace(`<!--/${id}-->`, '');
    }
  }
  return out;
}

/**
 * Whether `text[from, to)` stands whole in the file: the newest view shows it as it is written, but
 * for the markers of the insertions it holds whole. A pending deletion's old text, another mark's
 * marker or a piece of a mark that reaches out of it say no; a plain HTML comment, which the newest
 * view keeps, says yes. The one test of both writers' `emptiedFormats` (the library's below and the
 * editor's tracking filter), so that the two take a format's delimiters alike (#584, hot/274/11).
 */
export function standsWhole(
  text: string,
  from: number,
  to: number,
  view: ReturnType<typeof newestView> = newestView(text),
): boolean {
  return (
    view.text.slice(view.map.fromSource(from), view.map.fromSource(to)) ===
    withoutInsertions(text.slice(from, to))
  );
}

/**
 * `edits` with each deletion that empties an inline format taking the format's delimiters too.
 * Only deletions of text that stands whole in the file, with the delimiters against it.
 */
export function emptiedFormats(text: string, edits: readonly TextChange[]): readonly TextChange[] {
  if (!edits.some((edit) => edit.insert === '' && edit.from < edit.to)) return edits;
  if (!/[*_~`]/.test(text)) return edits;
  let view: ReturnType<typeof newestView> | undefined;
  const widened = edits.map((edit) => {
    if (edit.insert !== '' || edit.from >= edit.to) return edit;
    let { from, to } = edit;
    for (let moved = true; moved;) {
      moved = false;
      for (const [delimiter, tag] of FORMATS) {
        const n = delimiter.length;
        if (text.slice(from - n, from) !== delimiter || text.slice(to, to + n) !== delimiter) {
          continue;
        }
        view ??= newestView(text);
        const vFrom = view.map.fromSource(from);
        const vTo = view.map.fromSource(to);
        // The text stands whole in the file, but for the markers of insertions inside it, which
        // the newest view doesn't show (the editor's filter asks the same, and the two write alike).
        if (!standsWhole(text, from, to, view)) continue;
        if (!wraps(view.text, vFrom, vTo, tag)) continue;
        from -= n;
        to += n;
        moved = true;
        break;
      }
    }
    return from === edit.from && to === edit.to ? edit : { ...edit, from, to };
  });
  // Edits that now overlap are one.
  const merged: TextChange[] = [];
  for (const edit of widened) {
    const previous = merged.at(-1);
    if (previous && edit.from < previous.to) {
      merged[merged.length - 1] = {
        ...previous,
        from: Math.min(previous.from, edit.from),
        to: Math.max(previous.to, edit.to),
        insert: previous.insert + edit.insert,
      };
    } else merged.push(edit);
  }
  return merged;
}
