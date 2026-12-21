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
