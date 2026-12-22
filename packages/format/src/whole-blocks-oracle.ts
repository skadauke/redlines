// micromark as the oracle of old text that is whole blocks (tests only, #2187): it reads the document
// whole and in three pieces (before the cut, the cut, after it), and compares the leaves of its HTML
// (paragraphs, headings, rules, code, tables and HTML), each with the kinds of containers it is in.
// It knows nothing of the block reader, which `wholeBlocks` asks.
import { readHtml } from './micromark-read.ts';

/** The 23 document shapes of #2201's third review, each a whole document. */
export const SHAPES: Readonly<Record<string, string>> = {
  'before an ATX heading': 'Intro line.\nOld text here.\n\n## Heading\n\nAfter.\n',
  'an ATX heading with no blank line': 'Old text here.\n## Heading\nAfter.\n',
  'before a setext heading': 'Intro.\n\nOld text here.\n\nHeading\n-------\n\nAfter.\n',
  'a setext heading with no blank line': 'Intro.\nHeading\n=======\nAfter.\n',
  'a bullet list': 'Intro.\n\n- one\n- two\n- three\n\nAfter.\n',
  'an ordered list': 'Intro.\n\n1. one\n2. two\n3. three\n\nAfter.\n',
  'a fence': 'Intro.\n\n```js\nlet a = 1;\nlet b = 2;\n```\n\nAfter.\n',
  'a table': 'Intro.\n\n| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n\nAfter.\n',
  'a thematic break': 'Intro.\n\n***\n\nAfter one.\nAfter two.\n',
  'the start of a quote': 'Intro.\n> A quoted remark here.\n> More of it.\n\nAfter.\n',
  'the end of a quote': 'Intro.\n\n> A quoted remark here.\n\nMy reply to it.\n\nAfter.\n',
  'a lazy quote line': 'Intro.\n\n> q one\nlazy line\n> q two\n\nAfter.\n',
  'an HTML block': 'Intro.\n\n<div>\n<p>inside</p>\n</div>\n\nAfter.\n',
  'the end of the file, with its line break': 'One.\n\nTwo.\n\nLast.\n',
  'the end of the file, without one': 'One.\n\nTwo.\n\nLast.',
  'a start in an item': '- item one goes\n  on here\n- item two\n\nAfter.\n',
  'a start in a quote': '> q one\n>\n> q two\n> q three\n\nAfter.\n',
  'nested lists': '- one\n  - one a\n  - one b\n- two\n\nAfter.\n',
  'an item with a paragraph of its own': '- item one\n\n  item para\n- item two\n\nAfter.\n',
  'a hard break of two spaces': 'Intro.\n\nFirst line  \nsecond line\n\nAfter.\n',
  'a backslash break': 'Intro.\n\nFirst line\\\nsecond line\n\nAfter.\n',
  tabs: 'Intro.\n\n-\tone\n-\ttwo\n\n\tcode\n\nAfter.\n',
  'a five-line paragraph':
    'Intro.\n\nOne line\ntwo line\nthree line\nfour line\nfive line.\n\nAfter.\n',
};

/** A leaf of micromark's HTML: the containers it is in, its kind and its HTML. */
export function leaves(html: string): string[] {
  const found: string[] = [];
  const stack: string[] = [];
  let loose = '';
  const flush = () => {
    if (loose.trim()) found.push(`${stack.join('')}|p|${loose.trim()}`);
    loose = '';
  };
  const tokens = html.match(/<[^>]*>|[^<]+/g) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const tag = /^<(\/?)([a-z0-9]+)/i.exec(token);
    const name = tag?.[2]?.toLowerCase();
    if (name === 'blockquote' || name === 'li') {
      flush();
      if (tag![1]) stack.pop();
      else stack.push(name === 'li' ? 'i' : 'q');
      continue;
    }
    if (name === 'ul' || name === 'ol') {
      flush();
      continue;
    }
    if (name && !tag![1] && /^(p|h[1-6]|pre|table|hr|div)$/.test(name)) {
      flush();
      if (name === 'hr') {
        found.push(`${stack.join('')}|hr|`);
        continue;
      }
      // The leaf runs to its closing tag, at the same depth of its own name.
      let depth = 1;
      let inner = '';
      for (i++; i < tokens.length; i++) {
        const t = tokens[i]!;
        if (new RegExp(`^<${name}[\\s>]`, 'i').test(t)) depth++;
        if (new RegExp(`^</${name}>`, 'i').test(t) && --depth === 0) break;
        inner += t;
      }
      found.push(`${stack.join('')}|${name === 'p' ? 'p' : name}|${inner.trim()}`);
      continue;
    }
    loose += token;
  }
  flush();
  return found;
}

/** The cut on whole lines: from the start of `from`'s line, after only quote marks and spaces,
 * to the end of `to`'s line, after only spaces; undefined for any other cut. */
export function cutLines(text: string, from: number, to: number): [number, number] | undefined {
  if (from >= to) return undefined;
  const start = text.lastIndexOf('\n', from - 1) + 1;
  if (!/^[ >]*$/.test(text.slice(start, from))) return undefined;
  if (text[to - 1] === '\n') return [start, to];
  const lineEnd = text.indexOf('\n', to);
  if (!/^[ \r]*$/.test(text.slice(to, lineEnd < 0 ? undefined : lineEnd))) return undefined;
  return [start, lineEnd < 0 ? text.length : lineEnd + 1];
}

/** Whether micromark reads the cut as whole blocks: the document's leaves are the pieces'. */
export function oracle(
  text: string,
  from: number,
  to: number,
  read = leaves(readHtml(text)),
): boolean {
  const cut = cutLines(text, from, to);
  if (!cut) return false;
  const [start, end] = cut;
  const own = leaves(readHtml(text.slice(start, end)));
  if (own.length === 0) return false;
  const pieces = [
    ...leaves(readHtml(text.slice(0, start))),
    ...own,
    ...leaves(readHtml(text.slice(end))),
  ];
  return read.length === pieces.length && read.every((leaf, i) => leaf === pieces[i]);
}

/** Every line's start, its end and its middle: the places a cut may start or end. */
export function places(text: string): number[] {
  const found = new Set<number>([0, text.length]);
  let from = 0;
  for (const line of text.split('\n')) {
    const content = line.endsWith('\r') ? line.length - 1 : line.length;
    found
      .add(from)
      .add(from + content)
      .add(from + Math.floor(content / 2));
    // After a line's quote marks, where a replacement in a quote starts.
    found.add(from + /^[ >]*/.exec(line)![0].length);
    from += line.length + 1;
  }
  return [...found].filter((at) => at <= text.length).sort((a, b) => a - b);
}
