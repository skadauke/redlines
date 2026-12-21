// The places of option B's tables of boundaries (#1898, the engine study's section 5): a kind of
// block, the container it stands in, and where the caret is in it, each a value of a short list.
// `documentAt` writes the document of a place, in the script notation of `script.ts`, so that a
// row of a table names its place and says only what the key does there. Not part of the package.

/** The kinds of block a row's caret is in. */
export const KINDS = ['paragraph', 'heading', 'bullet', 'numbered', 'task'] as const;
export type Kind = (typeof KINDS)[number];

/** Where the block stands: at the top level, in a list item (one level down), or in a quote. */
export const CONTAINERS = ['top', 'item', 'quote'] as const;
export type Container = (typeof CONTAINERS)[number];

/** Where the caret is in the block's text, or that the block has none. */
export const PLACES = ['start', 'middle', 'end', 'empty'] as const;
export type Place = (typeof PLACES)[number];

/** The text of every block a row's caret is in, and the caret's place in it. */
const TEXT = 'apples pears';
const caretAt: Record<Exclude<Place, 'empty'>, string> = {
  start: '‸apples pears',
  middle: 'apples ‸pears',
  end: 'apples pears‸',
};

/** The block's lines and its neighbors, at the top level: the caret's block is the second. */
function topLevel(kind: Kind, text: string): string[] {
  switch (kind) {
    case 'paragraph':
      return ['First.', '', text, '', 'Last.'];
    case 'heading':
      return ['First.', '', `## ${text}`, '', 'Last.'];
    case 'bullet':
      return ['- first', `- ${text}`, '- last'];
    case 'numbered':
      return ['1. first', `2. ${text}`, '3. last'];
    case 'task':
      return ['- [ ] first', `- [ ] ${text}`, '- [ ] last'];
  }
}

/**
 * The document of a place, in the script notation (`⏎` a line break, `‸` the caret), ending with a
 * line break: the block with a block of its kind before and after it (an item between two items),
 * at the top level, in the second item of a list (indented under its marker), or in a quote.
 * An empty block's line keeps its syntax and has no text; an empty paragraph has no form in the
 * file, so `empty` of a paragraph is undefined, as is an empty heading's line, which no row holds.
 */
export function documentAt(kind: Kind, container: Container, place: Place): string | undefined {
  if (place === 'empty' && (kind === 'paragraph' || kind === 'heading')) return undefined;
  const text = place === 'empty' ? '‸' : caretAt[place];
  let lines = topLevel(kind, text);
  // An empty item's line is its marker alone, with no space after it.
  if (place === 'empty') lines = lines.map((line) => line.replace(/ ‸$/, '‸'));
  if (container === 'item') {
    lines = ['- outer', ...lines.map((line) => (line === '' ? '' : `  ${line}`)), '- after'];
  } else if (container === 'quote') {
    lines = lines.map((line) => (line === '' ? '>' : `> ${line}`));
  }
  return `${lines.join('⏎')}⏎`;
}

/** A place, as a row names it, and as a test names it. */
export interface At {
  kind: Kind;
  container: Container;
  place: Place;
}

export const nameOf = ({ kind, container, place }: At) =>
  `${place === 'empty' ? 'an empty' : `the ${place} of a`} ${kind}${container === 'top' ? '' : ` in ${container === 'item' ? 'a list item' : 'a quote'}`}`;

export { TEXT };
