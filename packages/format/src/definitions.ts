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
  /** A backslash escapes ASCII punctuation alone: before a line break or a letter it is itself. */
  const escapes = (at: number) => s[at] === '\\' && /[!-/:-@[-`{-~]/.test(s[at + 1] ?? '');
  if (s[i] !== '[') return undefined;
  if (s[i + 1] === '^') return /^\[\^[^\]\s]+\]:/.test(s.slice(i)) ? lineAfter(i) : undefined;
  const label = /^\[((?:[^[\]\\]|\\.){1,999})\]:/.exec(s.slice(i));
  if (!label || (label[1] ?? '').trim() === '') return undefined;
  i += label[0].length;
  gap();
  const address = i;
  if (s[i] === '<') {
    for (i++; i < s.length && s[i] !== '>'; i += escapes(i) ? 2 : 1) {
      if (s[i] === '\n' || s[i] === '<') return undefined;
    }
    if (s[i] !== '>') return undefined;
    i++;
  } else {
    let depth = 0;
    // No space and no control character.
    for (; i < s.length && s.charCodeAt(i) > 0x20 && s.charCodeAt(i) !== 0x7f; i++) {
      if (escapes(i)) i++;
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

/** A line that ends the paragraph above it, so that the next line may start a definition: a
 * heading or a thematic break. */
const ENDS_ABOVE = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:[-*_][ \t]*){3,}$)/;

/** The most lines around an edit that `onDefinitionLines` reads for the block that holds it. */
const NEAR_LINES = 64;

/** `line` without its markers and its container's prefix: quote marks, list markers, indentation. */
function contentOf(line: string): string {
  return line
    .replace(/\r$/, '')
    .replace(/<!--[^]*?-->/g, '')
    .replace(/^(?:[ \t]*>)*(?:[ \t]*(?:[-+*]|\d{1,9}[.)])(?=[ \t]))*/, '');
}

/**
 * Which of `lines` are lines of a link reference definition as the newest view reads them: without
 * their markers and their containers' prefixes. The first line is read as a block's start.
 */
function definitionLines(lines: readonly string[]): boolean[] {
  const shown = lines.map(contentOf);
  const blank = (i: number) => /^[ \t]*$/.test(shown[i] ?? '');
  const of = lines.map(() => false);
  // A fence's code holds no definition.
  let fence: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(shown[i] ?? '')?.[1];
    if (fence !== undefined) {
      if (open !== undefined && open[0] === fence[0] && open.length >= fence.length) {
        fence = undefined;
      }
      continue;
    }
    if (open !== undefined) {
      fence = open;
      continue;
    }
    const starts =
      (i === 0 || blank(i - 1) || ENDS_ABOVE.test(shown[i - 1] ?? '')) &&
      STARTS_DEFINITION.test(shown[i] ?? '');
    if (!starts) continue;
    let end = i;
    while (end < lines.length && !blank(end)) end++;
    // (A paragraph's lines go on whatever their indentation: CommonMark leaves it out.)
    const joined = `${shown
      .slice(i, end)
      .map((line) => line.trimStart())
      .join('\n')}\n`;
    let consumed = 0;
    for (
      let next = definitionAt(joined, 0);
      next !== undefined;
      next = definitionAt(joined, next)
    ) {
      if (joined.startsWith('[^', consumed)) break;
      consumed = next;
    }
    const taken = joined.slice(0, consumed).split('\n').length - 1;
    for (let j = i; j < i + taken; j++) of[j] = true;
    i += Math.max(0, taken - 1);
  }
  return of;
}

/** Whether the last line of `text` is a line of a link reference definition, as its newest view
 * reads it: its address or its title on a line of its own as well as its first line. A marker after
 * it would leave the definition none (format §3.2, rule 9). */
export function endsInDefinition(text: string): boolean {
  if (!text.includes(']:')) return false;
  return definitionLines(text.split('\n')).at(-1) === true;
}

/**
 * The link reference definitions of `body` outside `from` to `to`, as lines of their own without
 * their containers' prefixes, or '' where there are none: a stretch of the body read alone, with
 * them after it, resolves the references in it as the whole body does (CommonMark takes a label's
 * first definition, so one in the stretch goes first). A line that holds a marker is no definition
 * in the file, and is left out.
 */
export function definitionsOutside(body: string, from: number, to: number): string {
  if (!body.includes(']:')) return '';
  const found: string[] = [];
  for (const [start, end] of [
    [0, from],
    [to, body.length],
  ] as const) {
    const part = body.slice(start, end);
    if (!part.includes(']:')) continue;
    const lines = part.split('\n');
    const of = definitionLines(lines);
    lines.forEach((line, i) => {
      if (of[i] && !line.includes('<!--')) found.push(contentOf(line).trimStart());
    });
  }
  return found.join('\n');
}

/** The body of `text`, without its ledger. */
function bodyLines(text: string): string[] {
  const ledger = text.lastIndexOf('\n<!-- redlines');
  return (ledger === -1 ? text : text.slice(0, ledger)).split('\n');
}

/**
 * How many lines of the body of `text` are lines of a link reference definition as its newest view
 * reads them (without the markers) and hold a marker: each leaves the definition no definition in
 * the file (format §3.2, rule 9), and what uses its label with no address (#1997).
 */
export function markedDefinitionLines(text: string): number {
  const lines = bodyLines(text);
  const of = definitionLines(lines);
  return lines.filter((line, i) => of[i] && line.includes('<!--')).length;
}

/**
 * Whether an edit is on the lines of a link reference definition as the newest view reads them
 * (format §3.2, rule 9), its line break included, or types one: a marker there leaves it no
 * definition, and every link and picture that uses its label with no address (#1997). Such an
 * edit's write is read for markers on them (`markedDefinitionLines`).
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
    // The block that holds the edit: back to a blank line, and on to one.
    const end = text.lastIndexOf('\n<!-- redlines');
    const body = end === -1 ? text.length : end;
    let from = text.lastIndexOf('\n', edit.from - 1) + 1;
    for (let n = 0; n < NEAR_LINES && from > 0; n++) {
      const above = text.lastIndexOf('\n', from - 2) + 1;
      if (/^[ \t]*$/.test(contentOf(text.slice(above, from - 1)))) break;
      from = above;
    }
    let to = text.indexOf('\n', edit.to);
    for (let n = 0; n < NEAR_LINES && to !== -1 && to < body; n++) {
      const next = text.indexOf('\n', to + 1);
      const line = text.slice(to + 1, next === -1 ? body : next);
      if (/^[ \t]*$/.test(contentOf(line))) break;
      to = next;
    }
    if (to === -1 || to > body) to = body;
    const lines = text.slice(from, to).split('\n');
    const of = definitionLines(lines);
    let at = from;
    return lines.some((line, i) => {
      const start = at;
      at += line.length + 1;
      return of[i] && edit.from <= start + line.length && start <= edit.to;
    });
  });
}
