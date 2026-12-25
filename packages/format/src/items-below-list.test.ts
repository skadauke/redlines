// Items written one blank line below a list are the list's replacement (format §3.12, #2215): an
// insertion's opener alone on its line between them would end the list for a reader that doesn't
// know the markers.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';
import { drainWidenings, readsOtherAsIs } from './widen.ts';

const ctx = { author: { handle: 'ada', name: 'Ada' }, time: '2026-10-31T09:00Z' };
const cases: [string, string][] = [
  ['- one\n- two\n\n\n\npara\n', '- pqa\n- pqb'],
  ['- one\n- two\n\n\n', '- pqa\n- pqb'],
  ['- one\n- two\n\n', '- pqa\n- pqb'],
  ['1. one\n2. two\n\n\n\npara\n', '1. pqa\n2. pqb'],
  ['- one\r\n- two\r\n\r\n\r\n\r\npara\r\n', '- pqa\r\n- pqb'],
];

describe('items written a blank line below a list', () => {
  for (const [text, insert] of cases) {
    it(JSON.stringify(text), () => {
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const at = text.indexOf(`${eol}${eol}`) + 2 * eol.length;
      const edit = { from: at, to: at, insert };
      const file = applyChanges(text, trackedEdits(text, [edit], ctx).changes);
      expect(file).toContain('<!--sub ');
      expect(readsOtherAsIs(file), 'the file reads as its newest view').toBe(false);
      const made = applyChanges(text, [edit]).replace(/\s+$/, '');
      expect(newestView(file).text.replace(/\s+$/, '')).toBe(made);
      const accepted = applyChanges(file, acceptAll(file));
      expect(newestView(accepted).text.replace(/\s+$/, '')).toBe(made);
      expect(newestView(applyChanges(file, rejectAll(file))).text).toBe(text);
    });
  }
});

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:00Z}\n-->\n';

/** Bo's marks with their text: what a write must leave as they were. */
const bos = (file: string) =>
  [...file.matchAll(/<!--(?:ins|del|sub|hl|cmt) k3x9[^]*?<!--\/k3x9-->/g)].map((m) => m[0]);

describe('the replacement is the list’s last item, never the block after it', () => {
  // Bo's mark in the paragraph or heading after the list stays his (#2319's review, critical 1).
  for (const after of [
    'para <!--ins k3x9-->bo<!--/k3x9--> after',
    '# Head <!--ins k3x9-->bo<!--/k3x9-->',
    'para after',
  ]) {
    it(after, () => {
      const text = `- one\n- two\n\n\n\n${after}\n${after.includes('k3x9') ? LEDGER : ''}`;
      const at = text.indexOf('\n\n') + 2;
      const file = applyChanges(
        text,
        trackedEdits(text, [{ from: at, to: at, insert: '- pqa\n- pqb' }], ctx).changes,
      );
      const body = file.split('\n<!-- redlines')[0]!;
      // The last item and the blank lines are replaced; the block after is as it was.
      expect(body).toMatch(
        /^- one\n- <!--sub [a-z0-9]{4} two\\n\\n-->\n {2}two\n\n- pqa\n- pqb<!--\/[a-z0-9]{4}-->\n\n/,
      );
      expect(body, 'the block after as it was').toContain(`\n\n${after}`);
      expect(bos(file)).toEqual(bos(text));
      expect(readsOtherAsIs(file)).toBe(false);
    });
  }
});

describe('lines indented under code are no list: the items are not this case', () => {
  it('items below indented code', () => {
    const text = 'para\n\n    code\n\n\n\nafter\n';
    const at = text.indexOf('code\n\n') + 6;
    let file = text;
    try {
      file = applyChanges(
        text,
        trackedEdits(text, [{ from: at, to: at, insert: '3. pqa\n4. pqb' }], ctx).changes,
      );
    } catch {
      // refused: as before
    }
    expect(file, 'no replacement of the code').not.toMatch(/<!--sub [a-z0-9]{4}  {3}code/);
  });
});

// Bo's change in the list (#2320) or in the quote's next block (#2329): the list's or the quote's
// replacement would fold it into Ada's old text. Before the ask, a write that leaves his change
// outside hers: the list's last item replaced, where his stands apart from it, or the pasted
// blocks as an insertion after the list's last item. Each is held to the gate: his marks as they
// were in every state, the file reads as its newest view, that view reads as the paste, and
// rejecting gives the start back.
describe('blocks pasted below a list that holds another person’s change (#2320, #2329)', () => {
  const ladder = '- one <!--ins k3x9-->other<!--/k3x9-->\n- two\n\n\n\npara\n' + LEDGER;
  const rows: [string, string, string, 'item' | 'after' | 'stretch' | 'asked'][] = [
    ['the last item replaced', ladder, '- pqa\n- pqb', 'item'],
    ['a task list, the last item replaced', ladder, '- [ ] pqa\n- [x] pqb', 'item'],
    ['another marker: an insertion after the list', ladder, '* pqa\n* pqb', 'after'],
    ['a paragraph in the item: after the list', ladder, '- pqa\n\n  pqd', 'after'],
    ['a line break at the end: after the list', ladder, '- pqa\n- pqb\n', 'after'],
    ['CRLF: after the list', ladder.replace(/\n/g, '\r\n'), '* pqa\r\n* pqb', 'after'],
    // An insertion would leave the empty quote line the items were pasted on under them, and
    // micromark would read the items above as a loose list: the quote's own blank stretch is
    // replaced instead, with the items, and nothing more (#2435's review).
    [
      'his change in the quote’s next block, two items: the blank stretch replaced',
      '> - one\n> - two\n>\n> \n>\n> para <!--del k3x9 bo--> after\n' + LEDGER,
      '* pqa\n> * pqb',
      'stretch',
    ],
    // Three items: the blank stretch replaced, one mark beside his deletion (#2435's review, round
    // 3), where the writer's form with a split for each item was more marks than are read.
    [
      'his change in the quote’s next block, three items: the blank stretch replaced',
      '> * item 0 words\n> * item 1 words\n> * item 2 words\n> * item 3 words\n>\n> \n>\n> para <!--del k3x9 bo--> after\n' +
        LEDGER,
      '* pq0\n> * pq1\n> * pq2',
      'stretch',
    ],
  ];
  for (const [name, text, insert, wanted] of rows) {
    it(name, () => {
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const at = /> \n/.test(text)
        ? text.indexOf(`>${eol}> ${eol}`) + 3 + eol.length
        : text.indexOf(`${eol}${eol}`) + 2 * eol.length;
      const edit = { from: at, to: at, insert };
      if (wanted === 'asked') {
        expect(() => trackedEdits(text, [edit], ctx)).toThrow(EditError);
        return;
      }
      const file = applyChanges(text, trackedEdits(text, [edit], ctx).changes);
      const body = file.split(`${eol}<!-- redlines`)[0]!;
      if (wanted === 'item') {
        expect(body).toMatch(/^- one <!--ins k3x9-->other<!--\/k3x9-->\r?\n- <!--sub /);
      } else if (wanted === 'stretch') {
        // Only the quote's blank stretch under the list is in the replacement's old text.
        expect(body).toMatch(/(two|item 3 words)<!--sub [a-z0-9]{4} \\n>\\n> -->/);
        expect(readsOtherAsIs(file)).toBe(false);
      } else {
        expect(body).not.toContain('<!--sub ');
        expect(body).toMatch(/(two|item 3 words)<!--ins [a-z0-9]{4}-->/);
      }
      expect(bos(file), 'his marks as they were').toEqual(bos(text));
      expect(readsOtherAsIs(file), 'the file reads as its newest view').toBe(false);
      const ada = (mark: { entry: { by: string } }) => mark.entry.by === 'ada';
      const accepted = applyChanges(file, acceptAll(file, ada));
      const rejected = applyChanges(file, rejectAll(file, ada));
      expect(bos(accepted), 'accepted, his as they were').toEqual(bos(text));
      const bodyOf = (s: string) => s.split(/\r?\n<!-- redlines/)[0];
      expect(bodyOf(rejected), 'rejected, the start').toBe(bodyOf(text));
      const read = (s: string) => newestView(s).text.replace(/\s+/g, ' ').trim();
      expect(read(accepted).replace(/ /g, ''), 'accepted, the paste').toBe(
        read(applyChanges(text, [edit])).replace(/ /g, ''),
      );
    });
  }
});

describe('the unit told for items below a list (#2319 review, round 2)', () => {
  it('is the list item, not a paragraph', () => {
    const text = '- one\n- two\n\n\n\npara after\n';
    const at = text.indexOf('\n\n\n') + 2;
    drainWidenings();
    trackedEdits(text, [{ from: at, to: at, insert: '- pqa\n- pqb' }], {
      author: { handle: 'ada', name: 'Ada' },
      time: '2026-10-31T09:00Z',
    });
    expect(drainWidenings().map((unit) => unit.kind)).toEqual(['item']);
  });
});

describe('one item a blank line below a long list (#2434)', () => {
  // Its checks read the list's first item and its last few, with no marker in the items between,
  // and leave out the text above and below past a blank line: the write is the one a short list
  // gets, at the list's last item, and placed back in the whole text.
  const items = (n: number, line: (i: number) => string, eol = '\n') =>
    Array.from({ length: n }, (_, i) => line(i + 1)).join(eol);
  const bulleted = items(60, (i) => `- item ${i}`);
  const cases: [string, string, string][] = [
    [
      'text above and below',
      `Title.\n\nIntro.\n\n${bulleted}\n\n\n\nPara after.\n\nMore after.\n`,
      '- pqa',
    ],
    ['numbers', `Intro.\n\n${items(60, (i) => `${i}. item ${i}`)}\n\n\n\nAfter.\n`, '61. pqa'],
    [
      'in a quote',
      `Intro.\n\n${items(60, (i) => `> - item ${i}`)}\n>\n> \n>\n> After.\n\nOut.\n`,
      '- pqa',
    ],
    [
      'CRLF',
      `Intro.\r\n\r\n${items(60, (i) => `- item ${i}`, '\r\n')}\r\n\r\n\r\n\r\nAfter.\r\n`,
      '- pqa',
    ],
    [
      'a fence with a blank line above',
      `\`\`\`\na\n\nb\n\`\`\`\n\n${bulleted}\n\n\n\nAfter.\n`,
      '- pqa',
    ],
    [
      'Bo’s change below',
      `Intro.\n\n${bulleted}\n\n\n\nAfter.\n\nPara <!--ins k3x9-->bo<!--/k3x9--> here.\n${LEDGER}`,
      '- pqa',
    ],
  ];
  for (const [name, text, insert] of cases) {
    it(name, () => {
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const quoted = name === 'in a quote';
      const gap = quoted ? `${eol}>${eol}> ` : `${eol}${eol}`;
      const end = text.indexOf(gap, text.indexOf('item 60'));
      const at = end + gap.length;
      const done = trackedEdits(text, [{ from: at, to: at, insert }], ctx);
      // Every change at or after the end of the list's last item.
      for (const change of done.changes) expect(change.from).toBeGreaterThanOrEqual(end);
      const file = applyChanges(text, done.changes);
      expect(file).toMatch(
        /item 60<!--ins (\w+)--><!--split \w+-->(\r?\n>?){2} ?[-\d.]+ pqa<!--\/\1-->/,
      );
      expect(readsOtherAsIs(file), 'the file reads as its newest view').toBe(false);
      const blanks = (s: string) => s.replace(/((?:\r?\n>?[ ]?)+)(?=\r?\n)/g, '').trim();
      const made = applyChanges(text, [{ from: at, to: at, insert }]);
      expect(blanks(newestView(file).text)).toBe(blanks(newestView(made).text));
      // Ada's rejected: the start, Bo's change as it was.
      const ada = (mark: { entry: { by: string } }) => mark.entry.by === 'ada';
      expect(newestView(applyChanges(file, rejectAll(file, ada))).text).toBe(newestView(text).text);
      if (text.includes('k3x9')) expect(bos(file)).toEqual(bos(text));
    });
  }

  it('keeps the write it had where too much is left to read', () => {
    // Items that each hold a comment are read in full: past the bound, the item is written as before.
    const text = `${items(3000, (i) => `- item <!-- note --> ${i}`)}\n\n\n\nAfter.\n`;
    const at = text.indexOf('\n\n') + 2;
    const file = applyChanges(
      text,
      trackedEdits(text, [{ from: at, to: at, insert: '- pqa' }], ctx).changes,
    );
    expect(file).not.toContain('<!--split');
    expect(newestView(applyChanges(file, rejectAll(file))).text).toBe(text);
  });
});

/** The checks of a write below a list that holds Bo's change: his marks as they were, the file read
 * as its newest view, Accept of Ada's the paste, Reject of hers the start. */
function writtenBesideBo(text: string, edit: { from: number; to: number; insert: string }) {
  const done = trackedEdits(text, [edit], ctx);
  const file = applyChanges(text, done.changes);
  expect(bos(file), 'his marks as they were').toEqual(bos(text));
  expect(readsOtherAsIs(file), 'the file reads as its newest view').toBe(false);
  const ada = (mark: { entry: { by: string } }) => mark.entry.by === 'ada';
  const accepted = applyChanges(file, acceptAll(file, ada));
  const rejected = applyChanges(file, rejectAll(file, ada));
  expect(bos(accepted), 'accepted, his as they were').toEqual(bos(text));
  const bodyOf = (s: string) => s.split(/\r?\n<!-- redlines/)[0];
  expect(bodyOf(rejected), 'rejected, the start').toBe(bodyOf(text));
  const read = (s: string) => newestView(s).text.replace(/\s+/g, '');
  expect(read(accepted), 'accepted, the paste').toBe(read(applyChanges(text, [edit])));
  return { done, body: bodyOf(file)! };
}

describe('a paste below a long list that holds another person’s change (#2320’s review)', () => {
  // The write is worked out on the list's first items and its last few, and the text near it: it
  // is the write a short list gets, at the list's end, and costs what that costs.
  const list = (n: number, eol = '\n', quote = '') =>
    Array.from(
      { length: n },
      (_, i) => `${quote}- item ${i === 1 ? '<!--ins k3x9-->bo<!--/k3x9--> ' : ''}${i + 1}`,
    ).join(eol);
  const docs: [string, string, string][] = [
    ['text above and below', `Title.\n\nIntro.\n\n${list(500)}\n\n\n\npara\n\nmore\n`, '\n\n'],
    ['CRLF', `Intro.\r\n\r\n${list(500, '\r\n')}\r\n\r\n\r\n\r\npara\r\n`, '\r\n\r\n'],
    ['in a quote', `Intro.\n\n${list(500, '\n', '> ')}\n>\n> \n>\n> para\n`, '\n>\n> '],
  ];
  for (const [name, start, gap] of docs) {
    for (const [insert, wanted] of [
      ['- pqa\n- pqb', 'item'],
      ['* pqa\n* pqb', 'after'],
      ['- pqa\n- pqb\n', 'after'],
    ] as const) {
      if (name === 'in a quote' && insert !== '* pqa\n* pqb') continue;
      it(`${name} ← ${JSON.stringify(insert)}`, () => {
        const text = start + LEDGER.replace(/\n/g, gap.startsWith('\r') ? '\r\n' : '\n');
        const end = text.indexOf(gap, text.indexOf('item 500'));
        const at = end + gap.length;
        const eol = gap.startsWith('\r') ? '\r\n' : '\n';
        const put = name === 'in a quote' ? insert.replace('\n', '\n> ') : insert;
        if (name === 'in a quote') {
          // As for a short list: the quote's own blank stretch under the list replaced with the
          // items, and nothing more (#2435's review).
          const { done, body } = writtenBesideBo(text, { from: at, to: at, insert: put });
          const last = text.lastIndexOf('\n', end - 1) + 1;
          for (const change of done.changes) expect(change.from).toBeGreaterThanOrEqual(last);
          expect(body).toMatch(/item 500<!--sub [a-z0-9]{4} \\n>\\n> -->/);
          return;
        }
        const { done, body } = writtenBesideBo(text, {
          from: at,
          to: at,
          insert: put.replace(/\n/g, eol),
        });
        // Nothing above the list's last item is touched.
        const last = text.lastIndexOf(`${eol}`, end - 1) + eol.length;
        for (const change of done.changes) expect(change.from).toBeGreaterThanOrEqual(last);
        if (wanted === 'item') expect(body).toContain('- <!--sub ');
        else expect(body).toMatch(/item 500<!--ins [a-z0-9]{4}-->/);
      });
    }
  }
});

describe('blocks pasted below a definition or a table that holds his change (#2320’s review)', () => {
  // An insertion after a definition's line or a table's row can't be written (a marker there ends
  // it): the blocks without their last line break, where they were put.
  for (const above of [
    '[a]: /x "o ne"\n\n[b]: /y "t <!--ins k3x9-->bo<!--/k3x9--> wo"',
    '| a |\n| - |\n| t <!--ins k3x9-->bo<!--/k3x9--> wo |',
  ]) {
    it(above.split('\n')[0]!, () => {
      const text = `${above}\n\n\n\nen d\n${LEDGER}`;
      const at = text.indexOf('\n\n\n') + 2;
      writtenBesideBo(text, { from: at, to: at, insert: '- pqa\n- pqb\n' });
    });
  }
});

describe('blocks pasted on the empty line right under a block that holds his change (#2320)', () => {
  // The replacement of the block and the one after would fold his change in: an insertion after the
  // block's last line, his change outside it.
  for (const above of [
    '- o ne\n- t wo<!--del k3x9 xx-->',
    '* o ne\n* t wo<!--del k3x9 xx-->',
    '1. o ne\n2. t wo<!--del k3x9 xx-->',
    'o ne t wo<!--del k3x9 xx-->',
  ]) {
    it(above.split('\n')[0]!, () => {
      const text = `${above}\n\n\n\nen d\n${LEDGER}`;
      const at = above.length + 1;
      const { body } = writtenBesideBo(text, { from: at, to: at, insert: '* pqa\n* pqb' });
      // His deletion stays outside what is written: a replacement takes only the line break after
      // it, as the Epic writes it.
      expect(body).toMatch(/<!--del k3x9 xx-->(<!--sub [a-z0-9]{4} \\n-->|<!--ins )/);
    });
  }
});

describe.runIf(process.env.REDLINES_COST === 'check')(
  'the cost of a paste below a list that holds his change (#2320’s review)',
  () => {
    // Bo's insertion in item 2, and items of another marker pasted a blank line below: 5,000 items
    // cost what 50 do.
    const median = (n: number) => {
      const items = Array.from(
        { length: n },
        (_, i) => `- item ${i === 1 ? '<!--ins k3x9-->bo<!--/k3x9--> ' : ''}${i + 1}`,
      ).join('\n');
      const text = `${items}\n\n\n\npara\n${LEDGER}`;
      const at = text.indexOf('\n\n\n\npara') + 2;
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        trackedEdits(text, [{ from: at, to: at, insert: '* pqa\n* pqb' }], ctx);
        times.push(performance.now() - t0);
      }
      return times.sort((a, b) => a - b)[2]!;
    };
    it('5,000 items cost what 50 do', () => {
      const short = median(50);
      expect(median(5000)).toBeLessThan(3 * short + 30);
    }, 120_000);
  },
);
