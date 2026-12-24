// #2445: a list item's line that the item's list reads as a lazy line of a paragraph, as CommonMark
// does, stays one inside the item. The item's lines are read again with its indentation taken off,
// and a numbered line four columns or more in (`  1. a⏎      + b⏎    3. c`: in no item, and too far
// in to start a list) became `3. c`, a list of its own, where micromark and the editor's parser read
// it as part of `b`. A write then put its opener on that line.

import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { parse } from './parse.ts';
import { unitsOf, type Unit } from './widen-units.ts';

const shape = (unit: Unit): string =>
  `${unit.kind}${unit.children.length ? `(${unit.children.map(shape).join(' ')})` : ''}`;
const read = (text: string) => unitsOf(text, parse(text)).map(shape).join(' ');
/** How many list items micromark reads. */
const items = (text: string) => micromark(text).split('<li>').length - 1;

describe('#2445: a lazy line in a list item stays one in the item', () => {
  for (const number of ['2.', '3.', '10.', '2)', '9)', '1.', '-', '*']) {
    it(`${number}`, () => {
      for (const [text, blocks] of [
        // The issue's shape: in no item, four columns in.
        [`  1. a\n      + b\n    ${number} c\n`, 'list(item(block list(item(block))))'],
        [`   - b\n    ${number} c\n`, 'list(item(block))'],
        [
          `1. a\n   - b\n       ${number === '1.' || number.length === 1 ? 'x' : number} c\n`,
          'list(item(block list(item(block))))',
        ],
        [`>    - b\n>     ${number} c\n`, 'quote(list(item(block)))'],
        [`- a\n\n     - b\n      ${number} c\n`, 'list(item(block list(item(block))))'],
      ] as const) {
        expect(read(text), JSON.stringify(text)).toBe(blocks);
        expect(items(text), JSON.stringify(text)).toBe(blocks.split('item').length - 1);
      }
    });
  }

  it('where the line starts a list, it is one, as before', () => {
    for (const [text, blocks] of [
      ['- b\n3. c\n', 'list(item(block)) list(item(block))'],
      ['- b\n\n3. c\n', 'list(item(block)) list(item(block))'],
      ['1. a\n3. c\n', 'list(item(block) item(block))'],
      ['1. a\n   - b\n   3. c\n', 'list(item(block list(item(block)) list(item(block))))'],
    ] as const) {
      expect(read(text), JSON.stringify(text)).toBe(blocks);
      expect(items(text), JSON.stringify(text)).toBe(blocks.split('item').length - 1);
    }
  });
});
