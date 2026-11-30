// The acknowledgements: the notices of the software and word lists the app includes, which their
// licenses ask to be shown. About Redlines opens them in a read-only window of the app (#1597), as a
// Markdown document: a heading for each package, with what it is, and its license. The text file
// the app ships in its resources (`src-tauri/notices/third-party-notices.txt`) is the source; the
// document is made from it here, so that the two can't differ.

/** The window's name, and the document's title. */
export const ACKNOWLEDGEMENTS = 'Acknowledgements';

/** A line that sets a package's name apart in the notices file. */
const BANNER = /^={3,}\s*$/;

/** A package of the notices: what it is called, what it is, and its license as the file has it. */
interface Notice {
  name: string;
  /** What the package is, in a sentence; empty when the file says nothing. */
  about: string;
  license: string;
}

/** The sentence a package's description makes: its first letter capital, ended with a period. */
function sentence(about: string): string {
  const text = about.trim();
  if (text === '') return '';
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`;
}

/** The lines of a license without the blank ones around them; its own are the license's. */
function trimmed(lines: readonly string[]): string {
  let from = 0;
  let to = lines.length;
  while (from < to && lines[from]?.trim() === '') from++;
  while (to > from && lines[to - 1]?.trim() === '') to--;
  return lines.slice(from, to).join('\n');
}

/**
 * Reads the notices file: an introduction, then for each package a name between two banners
 * (`name version — what it is`) and its license. Anything before the first package is the
 * introduction.
 */
function readNotices(text: string): { introduction: string; notices: Notice[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const starts: number[] = [];
  for (let at = 0; at + 2 < lines.length; at++) {
    const title = lines[at + 1]?.trim() ?? '';
    if (BANNER.test(lines[at] ?? '') && title !== '' && BANNER.test(lines[at + 2] ?? '')) {
      starts.push(at);
      at += 2;
    }
  }
  const introduction = trimmed(lines.slice(0, starts[0] ?? lines.length));
  const notices = starts.map((start, index): Notice => {
    const title = lines[start + 1]?.trim() ?? '';
    const split = / — /.exec(title);
    return {
      name: split ? title.slice(0, split.index) : title,
      about: split ? title.slice(split.index + split[0].length) : '',
      license: trimmed(lines.slice(start + 3, starts[index + 1] ?? lines.length)),
    };
  });
  return { introduction, notices };
}

/**
 * Whether a license is plain paragraphs: every line starts with a letter, a parenthesis or a quotation
 * mark, so that none is indented, or starts as a list, a heading, a quote, a table or a fence would.
 * Markdown can set such a license as it is, joining its lines; any other is kept as written, in a
 * block.
 */
function isProse(license: string): boolean {
  return license.split('\n').every((line) => line.trim() === '' || /^[A-Za-z("'“‘]/.test(line));
}

/** What Markdown would read in a paragraph, written so that it is shown as it is. */
function escaped(text: string): string {
  return text.replace(/[\\`*_[\]<>&$~|]/g, '\\$&');
}

/** A license of plain paragraphs (`isProse`) as Markdown paragraphs: the lines of each join. */
function paragraphs(license: string): string {
  return license
    .split(/\n[ \t]*\n/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => line.trim())
        .join(' ')
        .trim(),
    )
    .filter((paragraph) => paragraph !== '')
    .map(escaped)
    .join('\n\n');
}

/** A fence longer than any run of backticks in `text`, so that no line of a license ends the block. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** `text` in a block of its own, as it is: Markdown would read a license's line breaks and indents. */
function block(text: string): string {
  const fence = fenceFor(text);
  return `${fence}\n${text}\n${fence}`;
}

/**
 * The notices as a Markdown document: a title, the introduction, and for each package a heading
 * with its name and version, a sentence on what it is, and its license, word for word: set as
 * paragraphs when it is plain ones, and otherwise in a block exactly as written. A text that doesn't
 * read as a list of packages is kept whole, in one block: no notice is lost.
 */
export function noticesAsMarkdown(text: string): string {
  const { introduction, notices } = readNotices(text);
  const parts = [`# ${ACKNOWLEDGEMENTS}`];
  if (notices.length === 0) {
    const whole = trimmed(text.replace(/\r\n?/g, '\n').split('\n'));
    if (whole !== '') parts.push(block(whole));
    return `${parts.join('\n\n')}\n`;
  }
  if (introduction !== '') parts.push(paragraphs(introduction));
  for (const { name, about, license } of notices) {
    parts.push(`## ${name}`);
    if (about !== '') parts.push(sentence(about));
    if (license !== '') parts.push(isProse(license) ? paragraphs(license) : block(license));
  }
  return `${parts.join('\n\n')}\n`;
}
