// micromark as the oracle of old text that is whole blocks (tests only, #2187). It reads micromark's
// own event stream, with GFM: each leaf (paragraph, heading, rule, code, fence, HTML, link
// definition, table) with its offsets and text, and the containers it is in (quotes, and lists
// with each item's number and the looseness micromark's compiler gives the list). It shares nothing
// with the block reader that `wholeBlocksOf` asks, nor with how the rule cuts its lines: a cut is
// whole blocks where it holds exactly some of the text's leaves, and between them nothing but
// white space, quote marks and the markers of items it holds whole. After the oracle of #2273's
// review.
import { compile, parse, postprocess, preprocess } from 'micromark';
import { gfmStrikethrough, gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough';
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table';
import { gfmTaskListItem, gfmTaskListItemHtml } from 'micromark-extension-gfm-task-list-item';

type Event = ReturnType<typeof postprocess>[number];
type Token = Event[1];

/** A container a leaf is in: a quote, or an item of an ordered or unordered list. */
export interface Container {
  kind: 'q' | 'o' | 'u';
  /** Which quote or item it is, in one reading. */
  id: number;
  /** An ordered item's number as shown. */
  number: number;
  /** For an item: whether its list is loose. */
  loose: boolean;
}

/** A leaf block as micromark reads it. */
export interface Leaf {
  kind: string;
  text: string;
  start: number;
  end: number;
  chain: Container[];
}

const LEAVES = new Set([
  'paragraph',
  'atxHeading',
  'setextHeading',
  'thematicBreak',
  'codeFenced',
  'codeIndented',
  'htmlFlow',
  'definition',
  'table',
]);
const PREFIXES = new Set(['blockQuotePrefix', 'listItemIndent', 'listItemPrefix']);

function events(doc: string): Event[] {
  const options = { extensions: [gfmTable(), gfmTaskListItem(), gfmStrikethrough()] };
  const read = postprocess(
    parse(options)
      .document()
      .write(preprocess()(doc, undefined, true)),
  );
  // The compiler marks each list loose or not (`_loose`).
  compile({
    allowDangerousHtml: true,
    htmlExtensions: [gfmTableHtml(), gfmTaskListItemHtml(), gfmStrikethroughHtml()],
  })(read);
  return read;
}

/** A reading's leaves, the offsets of its container prefixes, and its items' markers. */
export interface Reading {
  doc: string;
  leaves: Leaf[];
  /** Quote marks and item markers with the space after them. */
  prefixes: [number, number][];
  /** Each item's marker, by the item's id. */
  items: { from: number; to: number; id: number }[];
}

interface Open {
  kind: 'q' | 'o' | 'u';
  id: number;
  item: number;
  number: number;
  token: Token;
}

/** What micromark reads `doc` as. */
export function reading(doc: string): Reading {
  const leaves: Leaf[] = [];
  const prefixes: [number, number][] = [];
  const items: Reading['items'] = [];
  const stack: Open[] = [];
  let ids = 0;
  let leaf: { type: string; leaf: Leaf; parts: string[][]; seq?: number; info?: string } | null =
    null;
  let span: [number, number] | null = null;
  let depth = 0;
  let numbered: Open | null = null;
  for (const [kind, token] of events(doc)) {
    const type = token.type as string;
    if (PREFIXES.has(type) && kind === 'enter') {
      prefixes.push([token.start.offset, token.end.offset]);
    }
    if (leaf) {
      if (type === leaf.type) depth += kind === 'enter' ? 1 : -1;
      if (type === leaf.type && kind === 'exit' && depth === 0) {
        leaf.leaf.end = token.end.offset;
        finish(leaf, span, doc, prefixes);
        leaves.push(leaf.leaf);
        leaf = null;
        span = null;
        continue;
      }
      if (kind !== 'enter') continue;
      const text = doc.slice(token.start.offset, token.end.offset);
      if (type === 'atxHeadingSequence' && leaf.seq === undefined) leaf.seq = text.length;
      if (type === 'setextHeadingLineSequence') leaf.seq = text.startsWith('=') ? 1 : 2;
      if (type === 'codeFencedFenceInfo' || type === 'codeFencedFenceMeta') {
        leaf.info = (leaf.info ?? '') + text;
      }
      if (type === 'codeFlowValue' || type === 'htmlFlowData') leaf.parts.at(-1)!.push(text);
      if (type === 'lineEnding' && /^(?:codeFenced|codeIndented|htmlFlow)$/.test(leaf.type)) {
        leaf.parts.push([]);
      }
      if (type === 'atxHeadingText' || type === 'setextHeadingText') {
        span = [token.start.offset, token.end.offset];
      }
      continue;
    }
    if (type === 'blockQuote') {
      if (kind === 'enter') stack.push({ kind: 'q', id: ids++, item: 0, number: 0, token });
      else stack.pop();
    } else if (type === 'listOrdered' || type === 'listUnordered') {
      if (kind === 'enter') {
        const list = type === 'listOrdered' ? 'o' : 'u';
        stack.push({ kind: list, id: ids++, item: -1, number: 0, token });
      } else stack.pop();
    } else if (type === 'listItemPrefix' && kind === 'enter') {
      const list = stack.findLast((open) => open.kind !== 'q');
      if (list) {
        list.item++;
        list.id = ids++;
        if (list.item > 0) list.number++;
        numbered = list;
        items.push({ from: token.start.offset, to: token.end.offset, id: list.id });
      }
    } else if (type === 'listItemValue' && kind === 'enter' && numbered?.item === 0) {
      numbered.number = Number(doc.slice(token.start.offset, token.end.offset));
    } else if (LEAVES.has(type) && kind === 'enter') {
      const chain = stack.map(({ kind: k, id, number, token: t }) => ({
        kind: k,
        id,
        number,
        loose: k !== 'q' && !!t._loose,
      }));
      leaf = {
        type,
        leaf: { kind: type, text: '', start: token.start.offset, end: 0, chain },
        parts: [[]],
      };
      depth = 1;
    }
  }
  return { doc, leaves, prefixes, items };
}

/** A span's text without container prefixes, each line without its indentation. */
function stripped(doc: string, from: number, to: number, prefixes: [number, number][]): string {
  let text = '';
  for (let i = from; i < to; i++) {
    if (!prefixes.some(([a, b]) => i >= a && i < b)) text += doc[i];
  }
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/^[ \t]+/, ''))
    .join('\n')
    .replace(/[ \t\n]+$/, '');
}

function finish(
  open: { type: string; leaf: Leaf; parts: string[][]; seq?: number; info?: string },
  span: [number, number] | null,
  doc: string,
  prefixes: [number, number][],
): void {
  const leaf = open.leaf;
  const lines = () => open.parts.map((part) => part.join(''));
  switch (open.type) {
    case 'atxHeading':
    case 'setextHeading':
      leaf.kind = `h${open.seq ?? 1}`;
      leaf.text = span ? stripped(doc, span[0], span[1], prefixes).trim() : '';
      break;
    case 'thematicBreak':
      leaf.kind = 'rule';
      break;
    case 'codeFenced':
      leaf.kind = 'fence';
      leaf.text = [(open.info ?? '').trim(), ...lines().slice(1)].join('\n').replace(/\n+$/, '');
      break;
    case 'codeIndented':
      leaf.kind = 'code';
      leaf.text = lines().join('\n').replace(/\n+$/, '');
      break;
    case 'htmlFlow':
      leaf.kind = 'html';
      leaf.text = lines().join('\n');
      break;
    default:
      leaf.text = stripped(doc, leaf.start, leaf.end, prefixes);
  }
}

/**
 * The leaves the cut from `from` to `to` holds whole, or undefined where it isn't whole blocks: it
 * holds part of a leaf, or anything outside its leaves but white space, quote marks and the markers
 * of items it holds whole.
 */
export function wholeLeaves(read: Reading, from: number, to: number): Leaf[] | undefined {
  const { doc } = read;
  if (from >= to) return undefined;
  const held = read.leaves.filter((leaf) => leaf.start < to && leaf.end > from);
  if (held.length === 0) return undefined;
  const inside = (leaf: Leaf) =>
    (leaf.start >= from || /^[ \t]*$/.test(doc.slice(leaf.start, from))) && leaf.end <= to;
  if (!held.every(inside)) return undefined;
  for (let i = from; i < to; i++) {
    if (held.some((leaf) => i >= leaf.start && i < leaf.end)) continue;
    if (/[ \t\r\n]/.test(doc[i]!)) continue;
    if (read.prefixes.some(([a, b]) => i >= a && i < b)) {
      const item = read.items.find((marker) => i >= marker.from && i < marker.to);
      if (!item) continue;
      // An item it holds whole, or an empty item (no leaf), whose marker is all of it.
      const own = read.leaves.filter((leaf) => leaf.chain.some((c) => c.id === item.id));
      if (own.every((leaf) => held.includes(leaf))) continue;
    }
    return undefined;
  }
  return held;
}

/** What the rule gave, a block as `wholeBlocksOf` returns it. */
interface Given {
  path: string;
  kind: string;
  text: string;
  loose?: boolean;
}

/**
 * Where what the rule gave differs from micromark's leaves: their kinds, containers and texts, and
 * each item's shown number and looseness. Undefined where they agree.
 */
export function differs(given: readonly Given[], held: readonly Leaf[]): string | undefined {
  const got = given
    .filter((block) => block.kind !== 'quote' && block.kind !== 'item')
    .map((block) => `${block.path.replace(/\d+/g, '')}|${block.kind}|${block.text}`);
  const want = held.map(
    (leaf) =>
      `${leaf.chain.map((c) => (c.kind === 'q' ? 'q' : 'i')).join('')}|${leaf.kind}|${leaf.text}`,
  );
  if (got.join('\n') !== want.join('\n')) return `leaves ${JSON.stringify({ got, want })}`;
  const markers = given
    .filter((block) => block.kind === 'item')
    .map(
      (block) =>
        `${/^\d/.test(block.text) ? String(parseInt(block.text, 10)) : 'u'}${block.loose ? 'L' : 'T'}`,
    );
  const seen = new Set<number>();
  const shown: string[] = [];
  for (const leaf of held) {
    for (const c of leaf.chain) {
      if (c.kind === 'q' || seen.has(c.id)) continue;
      seen.add(c.id);
      shown.push(`${c.kind === 'o' ? String(c.number) : 'u'}${c.loose ? 'L' : 'T'}`);
    }
  }
  return markers.join() === shown.join()
    ? undefined
    : `items ${JSON.stringify({ markers, shown })}`;
}

/** The 23 document shapes of #2201's third review, each between other blocks. */
export const SHAPES: Record<string, string> = {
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
  'a hard break of two spaces': 'Intro.\n\nLine one  \nLine two\n\nAfter.\n',
  'a backslash break': 'Intro.\n\nLine one\\\nLine two\n\nAfter.\n',
  tabs: 'Intro.\n\n-\tone\n-\ttwo\n\n\tcode\n\nAfter.\n',
  'a five-line paragraph':
    'Intro.\n\nOne line\ntwo line\nthree line\nfour line\nfive line.\n\nAfter.\n',
};

/** The 27 shapes of #2273's review. */
export const MORE: Record<string, string> = {
  'nested three deep': '- a\n  - b\n    - c\n    - d\n  - e\n- f\n\nAfter.\n',
  'loose by the cut': '- a\n- b\n\n- c\n- d\n\nAfter.\n',
  'ordered from 3': 'Intro.\n\n3. three\n4. four\n5. five\n\nAfter.\n',
  'ordered all ones': '1. a\n1. b\n1. c\n\nAfter.\n',
  'item two paragraphs': '- one\n\n  two para\n\n  three para\n- next\n',
  'quote in item': '- item\n\n  > quoted\n  > more\n\n- next\n',
  'item in quote': '> - a\n> - b\n>\n> para\n\nAfter.\n',
  'lazy lines around': '> a\nlazy1\n> b\n\n- item\nlazy2\n\npara\n',
  'setext underlines': 'Intro.\n\nTitle\n---\nNext para\n===\n\nAfter\n',
  'atx closing': '# Title #\n## Two ##   \npara\n### ###\n',
  fences: 'p\n\n```\na\n\nb\n```\n~~~\nx\n~~~\nafter\n',
  'unclosed fence': 'p\n\n```\na\nb\n',
  'indented code': 'para\n    not code\n\n    code\n\n- item\n\n      item code\n',
  'html kinds':
    '<div>\na\n</div>\npara\n\n<!-- c\n\nd -->\nnext\n\n<pre>\nx\n\ny\n</pre>\n\n<span>\nz\n',
  'link refs': '[a]: /x\n\nSee [a].\n\npara\n[b]\n\n[b]: /y\n',
  'gfm table': 'Intro.\n| A | B |\n|---|---|\n| 1 | 2 |\nafter row\n\nAfter.\n',
  'grid table': '+---+---+\n| a | b |\n+===+===+\n| 1 | 2 |\n+---+---+\n\nAfter.\n',
  'rule vs setext': 'Para\n---\n\n---\n\nPara two\n***\n- - -\n',
  'front matter': '---\ntitle: x\nauthor: y\n---\n\n# H\n\nBody.\n',
  ledger: 'Body one.\n\nBody two.\n\n<!-- redlines\nversion: 1\nauthors:\n  ada: Ada\n-->\n',
  markers:
    'Intro.\n\n<!--ins k3x9-->New para.<!--/k3x9-->\n\n<!--del a1b2 Old para.\n\n-->\nTail <!--sub c3d4 old-->new<!--/c3d4--> end.\n\n<!--comment e5f6 note-->text<!--/e5f6-->\n\nAfter.\n',
  'opener alone':
    'Intro.\n\n<!--sub gw5z - Harbor log\n  ---\n-->\nHarbor log\n---\n<!--/gw5z-->\nAfter the log.\n',
  'blank lines only': 'a\n\n\n\nb\n',
  'quote nested': '> > deep\n> back\n>\n> > again\n\nout\n',
  'item numbers loose': '1. a\n\n2. b\n3. c\n',
  'empty items': '- a\n-\n- b\n',
  'paragraph then items': 'para\n- x\n2. y\n1. z\n',
};

/** Where a cut may start or end on each line: its start, middle and end, after its quote marks,
 * after an item's marker, after its indentation, and the text's start and end. */
export function places(text: string): number[] {
  const found = new Set<number>([0, text.length]);
  let from = 0;
  for (const line of text.split('\n')) {
    const content = line.endsWith('\r') ? line.length - 1 : line.length;
    found
      .add(from)
      .add(from + content)
      .add(from + Math.floor(content / 2));
    found.add(from + /^[ >]*/.exec(line)![0].length);
    found.add(from + /^[ >]*(?:[-*+]|\d+[.)])? */.exec(line)![0].length);
    found.add(from + /^[ \t]*/.exec(line)![0].length);
    from += line.length + 1;
  }
  return [...found].filter((at) => at <= text.length).sort((a, b) => a - b);
}

/** A text with LF, with CRLF, and with the two mixed. */
export function variants(doc: string): string[] {
  let i = 0;
  return [doc, doc.replace(/\n/g, '\r\n'), doc.replace(/\n/g, () => (i++ % 2 ? '\r\n' : '\n'))];
}
