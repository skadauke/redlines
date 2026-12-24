// #2445: a list item's line that the item's list reads as a lazy line of a paragraph, as CommonMark
// does, stays one inside the item. The item's lines are read again with its indentation taken off,
// and a numbered line four columns or more in (`  1. a⏎      + b⏎    3. c`: in no item, and too far
// in to start a list) became `3. c`, a list of its own, where micromark and the editor's parser read
// it as part of `b`. A write then put its opener on that line.

import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { pendingInTheWay } from './track.ts';
import { parse } from './parse.ts';
import { ada, context, file, problemsOf } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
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

describe('#2445: other lines that look like a block’s start, read as lazy lines in the item', () => {
  it('`#`, `>`, a fence and a tag four columns in go on the paragraph', () => {
    for (const line of ['# cd ef', '> cd ef', '``` cd', '<div> cd']) {
      const text = `1.   pa ra\n    ${line}\n`;
      expect(read(text), JSON.stringify(text)).toBe('list(item(block))');
      expect(items(text), JSON.stringify(text)).toBe(1);
    }
  });

  it('under a table’s row or a heading, no lazy line: read in the item as before', () => {
    for (const [text, blocks] of [
      [
        '1.   | a | b |\n     | - | - |\n     | x | y |\n    - c\n',
        'list(item(block list(item(block))))',
      ],
      ['1.   a\n     - # h\n    2. c\n', 'list(item(block list(item(block)) list(item(block))))'],
    ] as const) {
      expect(read(text), JSON.stringify(text)).toBe(blocks);
    }
  });
});

describe('#2445: a write on such a line takes no other person’s mark in', () => {
  const write = (body: string, marks: Record<string, string>) => {
    const text = file(body.replace('‸', ''), marks);
    const at = body.indexOf('‸');
    const { changes } = trackedEdits(
      text,
      [{ from: at, to: at, insert: 'x' }],
      context(ada, ['zbb9', 'zcb9']),
    );
    return applyChanges(text, changes).split('\n<!-- redlines')[0];
  };

  it('the line alone is replaced, as before: Bo’s substitution above stays his', () => {
    expect(write('1.   pa ra\n    ‸# cd ef\n', {})).toBe(
      '1.   pa ra\n    <!--sub zbb9 # cd ef-->\n    x# cd ef<!--/zbb9-->\n\n',
    );
    expect(
      write('1.   pa <!--sub q7mt old-->new<!--/q7mt--> ra\n    ‸# cd ef\n', { q7mt: 'bo' }),
    ).toBe(
      '1.   pa <!--sub q7mt old-->new<!--/q7mt--> ra\n    <!--sub zbb9 # cd ef-->\n    x# cd ef<!--/zbb9-->\n\n',
    );
  });

  // Bo's marks far from the edit, a block before and a block after it: the write keeps them and
  // their entries in the ledger (#2598's rule: a mark without its entry reads as nobody's).
  it('Bo’s marks a block before and a block after keep their entries', () => {
    const far = (line: string) =>
      `Bo <!--ins k3x9-->far<!--/k3x9--> above.\n\n1.   pa ra\n    ${line}\n\nBelow <!--del w2rf gone-->here.\n`;
    for (const line of ['‸# cd ef', '‸> cd ef', '‸2. cd ef', '# cd‸ ef']) {
      const body = far(line);
      const text = file(body.replace('‸', ''), { k3x9: 'bo', w2rf: 'bo' });
      const at = body.indexOf('‸');
      const { changes } = trackedEdits(
        text,
        [{ from: at, to: at, insert: 'x' }],
        context(ada, ['zbb9', 'zcb9']),
      );
      // First, the file before the edit holds both of his marks, with their entries, and no
      // problem: a far mark that isn't one would prove nothing.
      const start = parse(text);
      expect(problemsOf(start), line).toEqual([]);
      for (const id of ['k3x9', 'w2rf']) {
        expect(start.marks.find((mark) => mark.id === id)?.entry.by, `${line} ${id}`).toBe('bo');
      }
      const after = parse(applyChanges(text, changes));
      expect(problemsOf(after), line).toEqual([]);
      for (const id of ['k3x9', 'w2rf']) {
        expect(after.marks.find((mark) => mark.id === id)?.entry.by, `${line} ${id}`).toBe('bo');
      }
      expect(after.marks.filter((mark) => mark.entry.by === 'ada').length, line).toBeGreaterThan(0);
    }
  });

  it('where only the paragraph’s replacement would do, and it holds Bo’s mark: his to accept', () => {
    for (const [body, marks] of [
      ['1.   pa ra\n    ‸2. cd <!--ins k3x9-->bo<!--/k3x9--> ef\n', { k3x9: 'bo' }],
      ['1.   pa <!--sub q7mt old-->new<!--/q7mt--> ra\n    ‸2. cd ef\n', { q7mt: 'bo' }],
      // At the top level too, where the line was read as the paragraph's before.
      ['pa <!--sub q7mt old-->new<!--/q7mt--> ra\n‸2. cd ef\n', { q7mt: 'bo' }],
    ] as const) {
      let error: unknown;
      try {
        write(body, marks);
      } catch (thrown) {
        error = thrown;
      }
      expect(error, body).toBeInstanceOf(EditError);
      expect(pendingInTheWay(error as EditError), body).toBe(true);
    }
  });
});
