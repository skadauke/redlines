// @vitest-environment happy-dom
// Return twice (three times in a nested list) at the end of a list's last item, Track Changes on (#1961): the empty paragraph under
// the list, and what is typed there one insertion at the end of the last item, its Return's break a
// split (`* two<ins><split>⏎⏎x</ins>`), in every kind of list and container, at the end of the
// document or above a paragraph, with or without a final line break, and beside another person's
// pending change. A `*` bullet was taken for an emphasis delimiter beside the split, and the whole
// list was written as a replacement, the caret in front of its last bullet.
import { acceptAll, applyChanges, rejectAll } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { notation, runScript, scriptRows, type Script } from './script.ts';

/** The body of a file, without its ledger. */
const bodyOf = (file: string) => file.split('\n\n<!-- redlines')[0]!.split('\n<!-- redlines')[0]!;

const LISTS: [string, string][] = [
  ['a * list', '* one⏎* two'],
  ['a - list', '- one⏎- two'],
  ['a + list', '+ one⏎+ two'],
  ['a list numbered with dots', '1. one⏎2. two'],
  ['a list numbered with parentheses', '1) one⏎2) two'],
  ['a * task list', '* [ ] one⏎* [x] two'],
  ['a - task list', '- [ ] one⏎- [ ] two'],
  ['a loose * list', '* one⏎⏎* two'],
  ['a * list of one item', '* two'],
  ['a * list under a paragraph', 'Intro⏎⏎* one⏎* two'],
];

/** Each list at the top level and in a quote: the lines, and what the empty paragraph's lines are. */
const CONTAINERS: { name: string; wrap: (lines: string) => string; open: string }[] = [
  { name: 'at the top level', wrap: (lines) => lines, open: '⏎⏎' },
  {
    name: 'in a quote',
    wrap: (lines) =>
      lines
        .split('⏎')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('⏎'),
    open: '⏎>⏎>',
  },
];

interface Row {
  name: string;
  doc: string;
  /** The file after Return, Return and `x`. */
  file: string;
  /** The body with Track Changes off after the same keys: what accepting everything gives. */
  accepted: string;
  /** The body before the keys: what rejecting everything gives. */
  original: string;
  others?: string;
  /** How many Returns leave the list: one more for each level it is nested. Default 2. */
  returns?: number;
}

const ROWS: Row[] = LISTS.flatMap(([list, raw]) =>
  CONTAINERS.flatMap(({ name, wrap, open }) => {
    const lines = wrap(raw);
    return [
      // At the document's end, with a final line break and without; above a paragraph.
      { tail: '⏎', after: '' },
      { tail: '', after: '' },
      { tail: '⏎', after: `${wrap('')}⏎Next` },
    ].map(({ tail, after }) => {
      const where = after
        ? 'above a paragraph'
        : tail
          ? 'at the end'
          : 'at the end, no final line break';
      const rest = after ? `${tail}${after}` : tail;
      return {
        name: `${list} ${name}, ${where}`,
        doc: `${lines}‸${rest}`,
        file: `${lines}<ins><split>${open}x</ins>${after ? `${tail}${after}` : ''}`,
        accepted: `${lines}${open}x${rest}`,
        original: `${lines}${rest}`,
      };
    });
  }),
);
// Another person's pending change above the list: the ledger is there before the keys.
ROWS.push({
  name: 'a * list under another person’s insertion',
  doc: 'Intro <ins>words</ins>⏎⏎* one⏎* two‸⏎',
  others: 'bo',
  file: 'Intro <ins>words</ins>⏎⏎* one⏎* two<ins><split>⏎⏎x</ins>',
  accepted: 'Intro words⏎⏎* one⏎* two⏎⏎x⏎',
  original: 'Intro ⏎⏎* one⏎* two⏎',
});

// A list nested in an item: the second Return moves the empty item up a level, the third leaves.
for (const [name, lines, open] of [
  ['a * list nested in a - item', '- a⏎  * one⏎  * two', '⏎⏎'],
  ['a * list nested in a * item, no final line break', '* a⏎  * one⏎  * two', '⏎⏎'],
  ['a * list nested in an item in a quote', '> * a⏎>   * one⏎>   * two', '⏎>⏎>'],
] as const) {
  const tail = name.includes('no final') ? '' : '⏎';
  ROWS.push({
    name,
    doc: `${lines}‸${tail}`,
    returns: 3,
    file: `${lines}<ins><split>${open}x</ins>`,
    accepted: `${lines}${open}x${tail}`,
    original: `${lines}${tail}`,
  });
}

describe('Return twice at the end of a list, then a letter, Track Changes on (#1961)', () => {
  scriptRows(
    ROWS.map(({ name, doc, file, others, returns = 2 }): Script => ({
      name,
      doc,
      keys: [...Array<'Enter'>(returns).fill('Enter'), { type: 'x' }],
      tc: true,
      ...(others ? { others } : {}),
      expect: { file },
    })),
  );

  for (const { name, doc, accepted, original, others, returns = 2 } of ROWS) {
    const enters = Array<'Enter'>(returns).fill('Enter');
    it(`${name}: the caret in the empty paragraph, and each decision byte for byte`, () => {
      const run = (keys: Script['keys']) =>
        runScript({ name, doc, keys, tc: true, ...(others ? { others } : {}), expect: {} });
      // After the two Returns: the caret alone on the empty paragraph's line, under the list.
      const opened = run(enters);
      const line = opened.caret.split('⏎').find((text) => text.includes('‸'));
      expect(line?.replace(/^>/, ''), 'the caret').toBe('‸');
      const { file } = run([...enters, { type: 'x' }]);
      expect(notation(bodyOf(applyChanges(file, acceptAll(file)))), 'accepted').toBe(accepted);
      expect(notation(bodyOf(applyChanges(file, rejectAll(file)))), 'rejected').toBe(original);
    });
  }
});
