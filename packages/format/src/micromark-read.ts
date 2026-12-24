// What micromark, with GFM, reads a Markdown text as: the reading that decides whether a file reads
// as its newest view does to a Markdown reader (format §12).

import { micromark } from 'micromark';
import {
  gfmAutolinkLiteral,
  gfmAutolinkLiteralHtml,
} from 'micromark-extension-gfm-autolink-literal';
import { gfmStrikethrough, gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough';
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table';
import { gfmTaskListItem, gfmTaskListItemHtml } from 'micromark-extension-gfm-task-list-item';
import { isPandoc } from './dialect.ts';
import { divFenceLines, fencesJudged } from './div-ends.ts';

/**
 * `source` as the judge reads it (format §12): in a file of the pandoc dialect, a closed div's fence
 * lines are lines of their own, as pandoc reads them, and not lines of the paragraph around them, as
 * micromark would. Each fence's colons and attributes are read as a thematic break, which ends the
 * paragraph above it and takes no line below it; its line keeps its quote markers and white space,
 * so that it stays in the quote and the list item it is in (#2268). In a GitHub file a `:::` line
 * is text.
 */
export function asJudged(source: string): string {
  if (!isPandoc() || !fencesJudged()) return source;
  const fences = divFenceLines(source).sort((a, b) => b.from - a.from);
  let text = source;
  for (const fence of fences) {
    const colons = text.indexOf(':', fence.from);
    text = `${text.slice(0, colons)}***${text.slice(fence.to)}`;
  }
  return text;
}

/** The HTML that micromark, with GFM, reads `source` as, with comments and white space folded. */
export function readHtml(source: string): string {
  return micromark(asJudged(source), {
    allowDangerousHtml: true,
    extensions: [gfmAutolinkLiteral(), gfmStrikethrough(), gfmTable(), gfmTaskListItem()],
    htmlExtensions: [
      gfmAutolinkLiteralHtml(),
      gfmStrikethroughHtml(),
      gfmTableHtml(),
      gfmTaskListItemHtml(),
    ],
  })
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .trim();
}

/** As `readHtml`, with the line breaks in a paragraph kept, which another reading of the same
 * words can put a space for (`2.⏎Zed` against `2. Zed`): only what shows nowhere is dropped, the
 * comments, white space at a line's end, the line break after an item's opener and blank lines.
 * Stricter than `readHtml`, for a write that must read as its newest view line for line. */
export function readHtmlLines(source: string): string {
  return micromark(asJudged(source), {
    allowDangerousHtml: true,
    extensions: [gfmAutolinkLiteral(), gfmStrikethrough(), gfmTable(), gfmTaskListItem()],
    htmlExtensions: [
      gfmAutolinkLiteralHtml(),
      gfmStrikethroughHtml(),
      gfmTableHtml(),
      gfmTaskListItemHtml(),
    ],
  })
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+(?=<\/|\n|$)/g, '')
    .replace(/(<li>)\n+/g, '$1')
    .replace(/\n\s*\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** As `readHtml`, in plain CommonMark with GFM: no dialect's judge, which reads a lazy line in a
 * div as ending it (#2386's review). */
export function readHtmlPlain(source: string): string {
  return micromark(source, {
    allowDangerousHtml: true,
    extensions: [gfmAutolinkLiteral(), gfmStrikethrough(), gfmTable(), gfmTaskListItem()],
    htmlExtensions: [
      gfmAutolinkLiteralHtml(),
      gfmStrikethroughHtml(),
      gfmTableHtml(),
      gfmTaskListItemHtml(),
    ],
  })
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .trim();
}

/** The tags of HTML blocks, after which a line break that follows `<li>` is the structure's. */
const BLOCK_TAGS =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul';
const AFTER_LI_OPENER = new RegExp(
  `(<li>)\\n+(?!<[!?]|</?(?:${BLOCK_TAGS})[\\s>/]|</?[a-z][\\w-]*(?:\\s[^>]*)?>[ \\t]*(?:\\n|$|</li>))`,
  'gi',
);

/**
 * The HTML that micromark, with GFM's tables and strikethrough, reads `source` as, with its line
 * breaks, as the oracle of the suites reads it (format §12): only the comments and the white space
 * Markdown never shows are left out, with the line break after the opener of an item's text on a
 * line of its own (§3.3), which shows nowhere.
 */
export function readHtmlExactly(source: string): string {
  return micromark(asJudged(source), {
    allowDangerousHtml: true,
    extensions: [gfmStrikethrough(), gfmTable()],
    htmlExtensions: [gfmStrikethroughHtml(), gfmTableHtml()],
  })
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+(?=<\/|\n|<br \/>)/g, '')
    .replace(AFTER_LI_OPENER, '$1')
    .replace(/\n\s*\n/g, '\n')
    .trim();
}
