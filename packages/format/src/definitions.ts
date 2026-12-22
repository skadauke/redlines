// Link reference definitions as CommonMark reads them: what ends one, for the rules that keep every
// marker off a definition's lines (format §3.2) and keep formatting from touching them (§2.6).

/**
 * Where a link reference definition that starts at `start` of `s` ends, past its line break, as
 * CommonMark reads one: a label, a colon, an address (in angle brackets, or with no space in it),
 * and a title in quotes or parentheses if there is one, each part on its line or the next, and
 * nothing after it on its line. A footnote definition is its first line. Undefined where none is.
 */
export function definitionAt(s: string, start: number): number | undefined {
  let i = start;
  const lineAfter = (at: number) => {
    const newline = s.indexOf('\n', at);
    return newline === -1 ? s.length : newline + 1;
  };
  const endsLine = (at: number) => /^[ \t]*(?:\n|$)/.test(s.slice(at));
  /** Spaces, and one line break among them; whether there were any. */
  const gap = () => {
    const from = i;
    while (s[i] === ' ' || s[i] === '\t') i++;
    if (s[i] === '\n') {
      i++;
      while (s[i] === ' ' || s[i] === '\t') i++;
    }
    return i > from;
  };
  if (s[i] !== '[') return undefined;
  if (s[i + 1] === '^') return /^\[\^[^\]\s]+\]:/.test(s.slice(i)) ? lineAfter(i) : undefined;
  const label = /^\[((?:[^[\]\\]|\\.){1,999})\]:/.exec(s.slice(i));
  if (!label || (label[1] ?? '').trim() === '') return undefined;
  i += label[0].length;
  gap();
  const address = i;
  if (s[i] === '<') {
    for (i++; i < s.length && s[i] !== '>'; i += s[i] === '\\' ? 2 : 1) {
      if (s[i] === '\n' || s[i] === '<') return undefined;
    }
    if (s[i] !== '>') return undefined;
    i++;
  } else {
    let depth = 0;
    // No space and no control character.
    for (; i < s.length && s.charCodeAt(i) > 0x20 && s.charCodeAt(i) !== 0x7f; i++) {
      if (s[i] === '\\') i++;
      else if (s[i] === '(') depth++;
      else if (s[i] === ')' && depth-- === 0) break;
    }
    if (i === address || depth > 0) return undefined;
  }
  const end = i;
  if (gap()) {
    const close = { '"': '"', "'": "'", '(': ')' }[s[i] ?? ''];
    if (close !== undefined) {
      let j = i + 1;
      for (; j < s.length && s[j] !== close; j += s[j] === '\\' ? 2 : 1) {
        if (close === ')' && s[j] === '(') break;
        if (s[j] === '\n' && endsLine(j + 1)) break;
      }
      if (s[j] === close && endsLine(j + 1)) return lineAfter(j + 1);
    }
  }
  // With no title, or one with more after it, the address ends the definition, and its line.
  return endsLine(end) ? lineAfter(end) : undefined;
}

/** A line that starts a link reference definition (not a footnote's), read without its container's
 * prefix and its markers. */
const STARTS_DEFINITION = /^ {0,3}\[(?!\^)(?:[^\]\\\r\n]|\\.)+\]:/;

/** The lines of a definition after its first: its address and its title, each on a line of its own. */
const DEFINITION_LINES = 3;

/** `line` without its markers and its container's prefix: quote marks, list markers, indentation. */
function contentOf(line: string): string {
  return line
    .replace(/<!--[^]*?-->/g, '')
    .replace(/^(?:[ \t]*>)*(?:[ \t]*(?:[-+*]|\d{1,9}[.)])(?=[ \t]))*[ \t]?/, '');
}

/**
 * Whether an edit is on the lines of a link reference definition (format §3.2, rule 9), or brings
 * one in: a line it touches starts one, or one of the few lines above it in its block does (the
 * address and the title may stand on lines of their own), or the text it types does. A marker on a
 * definition's lines leaves it no definition, and every link and picture that uses its label with
 * no address (#1997): such an edit's fine write is read as the newest view, and the unit that holds
 * it is replaced where it reads otherwise. A cheap test: true says only that the write is read.
 */
export function onDefinitionLines(
  text: string,
  edits: readonly { from: number; to: number; insert: string }[],
): boolean {
  return edits.some((edit) => {
    if (edit.insert.split('\n').some((line) => STARTS_DEFINITION.test(contentOf(line)))) {
      return true;
    }
    if (!text.includes(']:')) return false;
    let start = text.lastIndexOf('\n', edit.from - 1) + 1;
    const end = text.indexOf('\n', edit.to);
    const lines = text.slice(start, end === -1 ? text.length : end).split('\n');
    if (lines.some((line) => STARTS_DEFINITION.test(contentOf(line)))) return true;
    for (let n = 0; n < DEFINITION_LINES && start > 0; n++) {
      start = text.lastIndexOf('\n', start - 2) + 1;
      const line = contentOf(text.slice(start, text.indexOf('\n', start)));
      if (/^[ \t\r>]*$/.test(line)) return false;
      if (STARTS_DEFINITION.test(line)) return true;
    }
    return false;
  });
}
