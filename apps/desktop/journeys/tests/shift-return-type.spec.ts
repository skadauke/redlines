// What is typed right after ⇧↩, in the middle of a line and at its end, goes at the caret, and
// nothing else in the file moves (#2475's review: a head wrote `one\⏎ xtwo` for `one two`, the caret
// after `one`, ⇧↩ and x, where the line is `x two`, and with Track Changes on a substitution of the
// whole paragraph). No spec typed a letter right after ⇧↩ in the middle of a line. A letter, two
// letters and a space; in a paragraph, an item, a quote, a quoted item and a task item; Track Changes
// on and off. The file's body is asserted whole, its markers shortened (no ids, no payloads), with
// the caret as `‸` and a no-break space as `·`.

import { expect, test } from '../src/journey.ts';

/** A file's body with the caret at `head`, its markers shortened as the editor's scripts write them. */
function shortened(text: string, head: number): string {
  const body = (text.slice(0, head) + '‸' + text.slice(head)).split(/\n*<!-- redlines/)[0]!;
  const kinds = new Map<string, string>();
  return body
    .replace(
      /<!--(?:\/([a-z0-9]+)|(split|ins|del|sub|fmt) ([a-z0-9]+)(?: [^]*?)?)-->/g,
      (all, closer?: string, kind?: string, id?: string) => {
        if (closer !== undefined) return kinds.has(closer) ? `</${kinds.get(closer)}>` : all;
        if (kind === 'split') return '<split>';
        if (kind === 'del') return '<del>';
        kinds.set(id!, kind!);
        return `<${kind}>`;
      },
    )
    .replaceAll('\u00a0', '·')
    .replace(/\n+$/, '');
}

// [shape, the caret mid-line or at the end, what is typed, the body with Track Changes off and on]
type Row = [string, 'mid' | 'end', string, string, string];
const ROWS: Row[] = [
  ['one two', 'mid', 'x', 'one\\⏎x‸ two', 'one<ins><split>\\⏎x‸</ins> two'],
  ['one two', 'mid', 'xy', 'one\\⏎xy‸ two', 'one<ins><split>\\⏎xy‸</ins> two'],
  ['one two', 'mid', ' ', 'one\\⏎ ‸ two', '<sub>⏎⏎one\\⏎ ‸ two</sub>'],
  ['one two', 'end', 'x', 'one two\\⏎x‸', 'one two<ins><split>\\⏎x‸</ins>'],
  ['one two', 'end', 'xy', 'one two\\⏎xy‸', 'one two<ins><split>\\⏎xy‸</ins>'],
  ['one two', 'end', ' ', 'one two\\⏎ ‸', '<sub>⏎⏎one two\\⏎ ‸</sub>'],
  ['- one two', 'mid', 'x', '- one\\⏎  x‸ two', '- one<ins><split>\\⏎  x‸</ins> two'],
  ['- one two', 'mid', 'xy', '- one\\⏎  xy‸ two', '- one<ins><split>\\⏎  xy‸</ins> two'],
  ['- one two', 'mid', ' ', '- one\\⏎   ‸ two', '- <sub>⏎  one\\⏎   ‸ two</sub>'],
  ['- one two', 'end', 'x', '- one two\\⏎  x‸', '- one two<ins><split>\\⏎  x‸</ins>'],
  ['- one two', 'end', 'xy', '- one two\\⏎  xy‸', '- one two<ins><split>\\⏎  xy‸</ins>'],
  ['- one two', 'end', ' ', '- one two\\⏎   ‸', '<sub>⏎- one two\\⏎   ‸</sub>'],
  ['> one two', 'mid', 'x', '> one\\⏎> x‸ two', '> one<ins><split>\\⏎> x‸</ins> two'],
  ['> one two', 'mid', 'xy', '> one\\⏎> xy‸ two', '> one<ins><split>\\⏎> xy‸</ins> two'],
  ['> one two', 'mid', ' ', '> one\\⏎>  ‸ two', '> <sub>⏎>⏎> one\\⏎>  ‸ two</sub>'],
  ['> one two', 'end', 'x', '> one two\\⏎> x‸', '> one two<ins><split>\\⏎> x‸</ins>'],
  ['> one two', 'end', 'xy', '> one two\\⏎> xy‸', '> one two<ins><split>\\⏎> xy‸</ins>'],
  ['> one two', 'end', ' ', '> one two\\⏎>  ‸', '> one two<ins><split>\\⏎> ‸·</ins>'],
  ['> - one two', 'mid', 'x', '> - one\\⏎>   x‸ two', '> - one<ins><split>\\⏎>   x‸</ins> two'],
  ['> - one two', 'mid', 'xy', '> - one\\⏎>   xy‸ two', '> - one<ins><split>\\⏎>   xy‸</ins> two'],
  ['> - one two', 'mid', ' ', '> - one\\⏎>    ‸ two', '> - one<sub><split>\\⏎>    ‸ two</sub>'],
  ['> - one two', 'end', 'x', '> - one two\\⏎>   x‸', '> - one two<ins><split>\\⏎>   x‸</ins>'],
  ['> - one two', 'end', 'xy', '> - one two\\⏎>   xy‸', '> - one two<ins><split>\\⏎>   xy‸</ins>'],
  ['> - one two', 'end', ' ', '> - one two\\⏎>    ‸', '<sub>⏎⏎> - one two\\⏎>    ‸</sub>'],
  ['- [ ] one two', 'mid', 'x', '- [ ] one\\⏎  x‸ two', '- [ ] one<ins><split>\\⏎  x‸</ins> two'],
  [
    '- [ ] one two',
    'mid',
    'xy',
    '- [ ] one\\⏎  xy‸ two',
    '- [ ] one<ins><split>\\⏎  xy‸</ins> two',
  ],
  ['- [ ] one two', 'mid', ' ', '- [ ] one\\⏎   ‸ two', '- [ ] <sub>⏎  one\\⏎   ‸ two</sub>'],
  ['- [ ] one two', 'end', 'x', '- [ ] one two\\⏎  x‸', '- [ ] one two<ins><split>\\⏎  x‸</ins>'],
  [
    '- [ ] one two',
    'end',
    'xy',
    '- [ ] one two\\⏎  xy‸',
    '- [ ] one two<ins><split>\\⏎  xy‸</ins>',
  ],
  ['- [ ] one two', 'end', ' ', '- [ ] one two\\⏎   ‸', '<sub>⏎- [ ] one two\\⏎   ‸</sub>'],
];

/**
 * Wrong at the Epic's head (#2574): in a quoted item, with Track Changes on, ⇧↩ mid-line writes a
 * replacement of the text it carries down, not an insertion. Held as expected failures until #2574
 * is fixed. (#2559, the letter after the carried space in a quote, is fixed.)
 */
const KNOWN = (shape: string, where: string, text: string, tracking: boolean) =>
  shape.startsWith('> - ') && where === 'mid' && text !== ' ' && tracking;

const typed = (text: string) => (text === ' ' ? 'a space' : `"${text}"`);

test.describe('typing right after ⇧↩ @blocks', () => {
  for (const [shape, where, text, off, on] of ROWS) {
    for (const tracking of [false, true]) {
      test(`${shape}, ${where === 'mid' ? 'mid-line' : 'at the end'}, ${typed(text)}, Track Changes ${tracking ? 'on' : 'off'}`, async ({
        start,
      }) => {
        test.fail(KNOWN(shape, where, text, tracking), '#2574');
        const doc = `## Head\n\n${shape}\n\nAfter.\n`;
        const j = await start({ doc, tracking, view: 'redlines' });
        const at = doc.indexOf(shape) + (where === 'mid' ? shape.indexOf(' two') : shape.length);
        await j.place(at);
        await j.press('Shift+Enter');
        await j.type(text);
        const { head } = await j.caret();
        const want = `## Head\n\n${(tracking ? on : off).replaceAll('⏎', '\n')}\n\nAfter.`;
        expect(shortened(await j.cmText(), head)).toBe(want);
      });
    }
  }
});
