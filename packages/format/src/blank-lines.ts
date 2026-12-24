// Blank lines between blocks, in LF and CRLF files alike: the line break that ends a line, a line of
// spaces and tabs at most, and its line break. A search for `\n\n` misses every one in a CRLF file
// (`\r\n\r\n`) and in a file whose blank lines hold spaces, and then reads from the file's start or
// to its end, which costs a whole-file read on every key.

/** A blank line: `from` is where the line break in front of it starts, `to` is past its own. */
export interface BlankLine {
  from: number;
  to: number;
}

const AT = /\n[ \t]*\r?\n/y;

function blankAt(text: string, k: number): BlankLine | undefined {
  AT.lastIndex = k;
  const found = AT.exec(text);
  if (!found) return undefined;
  return { from: text[k - 1] === '\r' ? k - 1 : k, to: k + found[0].length };
}

/** The last blank line whose line break in front of it is at `at` or before; undefined if none. */
export function blankBefore(text: string, at: number): BlankLine | undefined {
  for (let k = text.lastIndexOf('\n', at); k >= 0; k = text.lastIndexOf('\n', k - 1)) {
    const blank = blankAt(text, k);
    if (blank) return blank;
    if (k === 0) break;
  }
  return undefined;
}

/** The first blank line whose line break in front of it is at `at` or after; undefined if none. */
export function blankAfter(text: string, at: number): BlankLine | undefined {
  for (let k = text.indexOf('\n', Math.max(0, at)); k >= 0; k = text.indexOf('\n', k + 1)) {
    const blank = blankAt(text, k);
    if (blank) return blank;
  }
  return undefined;
}
