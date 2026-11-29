// What a compact card shows of its newest reply (#1377): one line of plain text, not Markdown. A
// reply's first prose line with its markup taken away, past a code block or a list's marker, so that
// "```ts", "- first item" or "[the docs](https://…)" never show as they are written.

/** A line that opens or closes fenced code. */
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/**
 * The first line of `text` worth reading as prose, as plain text: blank lines and fenced code are
 * passed over (the code's first line is the answer only when there is nothing else), and a
 * heading's, list item's, task's or quote's marker is taken off, and so is inline markup.
 */
export function replyPreview(text: string): string {
  const lines = text.split(/\r\n?|\n/);
  let fence: string | null = null;
  let code: string | null = null;
  for (const line of lines) {
    const opens = FENCE.exec(line);
    if (fence !== null) {
      if (opens && opens[1]![0] === fence[0] && opens[1]!.length >= fence.length) fence = null;
      else if (code === null && line.trim()) code = line.trim();
      continue;
    }
    if (opens) {
      fence = opens[1]!;
      continue;
    }
    const prose = plainLine(line);
    if (prose) return prose;
  }
  return code ?? '';
}

/** A line of Markdown as plain text: its block markers and inline markup taken away. */
function plainLine(line: string): string {
  let out = line.trim();
  // A block's markers, any number of them: quotes, a heading, a list item, a task's box.
  for (;;) {
    const next = out
      .replace(/^>\s?/, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^(?:[-*+]|\d{1,9}[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s+/, '');
    if (next === out) break;
    out = next.trimStart();
  }
  return inline(out).replace(/\s+/g, ' ').trim();
}

/** Inline Markdown as its text: links and pictures by their words, code, emphasis and tags. */
function inline(text: string): string {
  // Escaped characters are kept aside first, so that `\*` is a star and never emphasis.
  const kept: string[] = [];
  const held = text.replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, (_m, c: string) => {
    kept.push(c);
    return `\uE000${kept.length - 1}\uE001`;
  });
  return (
    held
      // Pictures and links: their words.
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, '$1')
      // Autolinks and HTML tags.
      .replace(/<(https?:[^>\s]+)>/g, '$1')
      .replace(/<\/?[A-Za-z][^>]*>/g, '')
      // Code spans keep their text.
      .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1/g, (_m, _f: string, code: string) => code.trim())
      // Emphasis, strong and struck text.
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
      .replace(/\*(?=\S)([\s\S]*?\S)\*/g, '$1')
      // Underscores only at a word's edges: `file_name_here` is a name, not emphasis.
      .replace(/(?<![\p{L}\p{N}])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}])/gu, '$1')
      .replace(/(?<![\p{L}\p{N}])_(?=\S)([\s\S]*?\S)_(?![\p{L}\p{N}])/gu, '$1')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
      .replace(/\uE000(\d+)\uE001/g, (_m, n: string) => kept[Number(n)] ?? '')
  );
}

/** The end of the first sentence of `text`, after its `.`, `!` or `?`; -1 when there is none. */
export function firstSentenceEnd(text: string): number {
  const found = /[.!?](?=\s|$)/.exec(text);
  return found ? found.index + 1 : -1;
}
