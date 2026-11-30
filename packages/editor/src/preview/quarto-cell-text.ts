// A table cell's text as the table draws it, for the card of a table reference (#1679): the marks of
// emphasis, code, links and formulas gone, an escape as the character it escapes, and the marker of a
// change and the text a deletion keeps in its payload not there. Emphasis is read as CommonMark reads
// it: an `_` opens or closes only at the edge of a word, so `snake_case_name` stays whole.

/** A character of the private use area stands for text that no mark may touch. */
const HOLD_FROM = 0xe000;
const HELD = /[-]/g;

/** The index of the bracket that closes the one at `open`, counting the ones inside, or -1. */
function closing(text: string, open: number, up: string, down: string): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === up) depth++;
    else if (text[i] === down && --depth === 0) return i;
  }
  return -1;
}

/** A link's, an image's or a span's text, where `[text](address)` or `[text]{attributes}` stands. */
function unlinked(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const char = text[i]!;
    if (char === '!' && text[i + 1] === '[') {
      i++;
      continue;
    }
    if (char !== '[') {
      out += char;
      i++;
      continue;
    }
    const end = closing(text, i, '[', ']');
    const next = end < 0 ? '' : (text[end + 1] ?? '');
    const tail =
      next === '('
        ? closing(text, end + 1, '(', ')')
        : next === '{'
          ? text.indexOf('}', end + 1)
          : -1;
    if (tail < 0) {
      out += char;
      i++;
      continue;
    }
    out += unlinked(text.slice(i + 1, end));
    i = tail + 1;
  }
  return out;
}

/** The emphasis, strong and strikethrough marks around a run, nested ones too. */
function unemphasized(text: string): string {
  let now = text;
  for (let pass = 0; pass < 4; pass++) {
    const before = now;
    now = now
      .replace(/(\*\*|\*|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
      .replace(/(?<![\p{L}\p{N}])(__|_)(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}])/gu, '$2');
    if (now === before) break;
  }
  return now;
}

/** The end of the code span whose opening fence of `run` backticks is at `from`, or -1. */
function spanEnd(source: string, from: number, run: number): number {
  const fence = new RegExp('(?<!`)`{' + run + '}(?!`)', 'g');
  fence.lastIndex = from + run;
  const found = fence.exec(source);
  return found ? found.index : -1;
}

/**
 * `written`, the source of a table cell, as the table draws its text. Everything that is read
 * literally (an escape, code, a formula) is set aside first, so that no mark reads into it.
 */
export function cellText(written: string): string {
  const held: string[] = [];
  const hold = (literal: string) => {
    held.push(literal);
    return String.fromCodePoint(HOLD_FROM + held.length - 1);
  };
  const source = written.replace(/<!--[^]*?-->/g, '');
  let setAside = '';
  for (let i = 0; i < source.length;) {
    const char = source[i]!;
    if (char === '\\' && /[!-/:-@[-`{-~]/.test(source[i + 1] ?? '')) {
      setAside += hold(source[i + 1]!);
      i += 2;
      continue;
    }
    if (char === '`') {
      let run = 1;
      while (source[i + run] === '`') run++;
      const end = spanEnd(source, i, run);
      if (end < 0) {
        setAside += hold('`'.repeat(run));
        i += run;
        continue;
      }
      // A table's cell takes `\|` for `|` even in code.
      let inner = source
        .slice(i + run, end)
        .replace(/\\\|/g, '|')
        .replace(/\s+/g, ' ');
      if (/^ .*[^ ].* $/.test(inner)) inner = inner.slice(1, -1);
      setAside += hold(inner);
      i = end + run;
      continue;
    }
    if (char === '$') {
      const rest = source.slice(i);
      const found = /^\$\$([^$]+?)\$\$/.exec(rest) ?? /^\$(?=\S)([^$]*?\S)\$(?!\d)/.exec(rest);
      if (found) {
        setAside += hold(found[1]!.trim());
        i += found[0].length;
        continue;
      }
    }
    setAside += char;
    i++;
  }
  return unemphasized(unlinked(setAside))
    .replace(HELD, (mark) => held[mark.codePointAt(0)! - HOLD_FROM] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whether a cell's source holds a deletion that leaves it with no text. */
export function deletedAway(written: string): boolean {
  return written.includes('<!--del ') && cellText(written) === '';
}
