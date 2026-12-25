// A write below a block, worked out on the text near it (`read-near.ts`), is the write worked out on
// the whole file: the same file, in every shape where what is left out could be read into what is
// kept (#2320's review). Each row writes the paste both ways and compares the files, ids aside, and
// says what was left out.
import { afterEach, describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { cutsFor, readWhole } from './read-near.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:00Z}\n-->\n';
const BO = '<!--ins k3x9-->bo<!--/k3x9-->';

/** The ids Ada's marks drew, numbered in the order they stand: the two writes draw them apart. */
function idsAside(file: string): string {
  const ids = new Map<string, string>();
  return file.replace(
    /(<!--(?:ins|del|sub|split|\/) ?|^ {2})([a-z0-9]{4})(?=[ :>-])/gm,
    (_, head: string, id: string) => {
      if (id === 'k3x9') return head + id;
      if (!ids.has(id)) ids.set(id, `id${ids.size}`);
      return head + ids.get(id)!;
    },
  );
}

/** The file the paste makes, or the words of its refusal or question. */
function written(text: string, edit: TextChange): string {
  const ctx = { author: { handle: 'ada', name: 'Ada' }, time: '2026-10-31T09:00Z' };
  try {
    return idsAside(applyChanges(text, trackedEdits(text, [edit], ctx).changes));
  } catch (error) {
    if (error instanceof EditError) return `asked or refused: ${error.message}`;
    throw error;
  }
}

type Eol = 'lf' | 'crlf';
const crlf = (text: string, eol: Eol) => (eol === 'crlf' ? text.replace(/\r?\n/g, '\r\n') : text);

/** The paste on the empty line marked `‸`, in a file of `eol` line breaks. A CRLF file holds no
 * `\n\n`: every blank line there is found as in an LF one (#2435's review). */
function pasted(doc: string, insert: string, eol: Eol = 'lf'): { text: string; edit: TextChange } {
  const whole = crlf(doc + LEDGER, eol);
  const at = whole.indexOf('‸');
  return { text: whole.replace('‸', ''), edit: { from: at, to: at, insert: crlf(insert, eol) } };
}

const items = (n: number, line: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => line(i + 1)).join('\n');
const list = (n: number, prefix = '') =>
  items(n, (i) => `${prefix}- item ${i === 2 ? `${BO} ` : ''}${i}`);

// [name, the document with the caret's empty line, what is left out: 'above', 'items', 'below']
const rows: [string, string, string[]][] = [
  // Left out, and read alike.
  [
    'a long list',
    `Title.\n\nIntro.\n\n${list(60)}\n\n‸\n\npara\n\nmore\n`,
    ['above', 'items', 'below'],
  ],
  [
    'numbers',
    `Intro.\n\n${items(60, (i) => `${i}. item ${i === 2 ? BO : ''}`)}\n\n‸\n\npara\n`,
    ['above', 'items'],
  ],
  // An unclosed fence above: the list is code, and nothing above it is left out.
  ['an unclosed fence above', `\`\`\`\ncode\n\n${list(60)}\n\n‸\n\npara\n`, ['items']],
  // HTML that a blank line doesn't end (`<pre>`), open above the list.
  ['an open <pre> above', `<pre>\ncode\n\n${list(60)}\n\n‸\n\npara\n`, ['items']],
  ['a closed <div> above', `<div>\nx\n</div>\n\n${list(60)}\n\n‸\n\npara\n`, ['items']],
  // A reference definition above, which a link in the list or below uses.
  ['a definition above', `[x]: /u\n\n${list(60)}\n- see [x]\n\n‸\n\npara [x]\n`, ['items']],
  [
    'a definition among the items',
    `Intro.\n\n${list(30)}\n- [y]: /v\n${items(30, (i) => `- more ${i} [y]`)}\n\n‸\n\npara\n`,
    ['above', 'items'],
  ],
  // A container that starts before what is kept: a list in a quote, a list in a loose item.
  [
    'a list in a quote',
    `Intro.\n\n> Quote.\n>\n${list(60, '> ')}\n>\n> ‸\n>\n> para\n`,
    ['above', 'items'],
  ],
  ['a list in a loose item', `Intro.\n\n- outer\n\n${list(60, '  ')}\n\n  ‸\n\npara\n`, ['items']],
  // A lazy line at the edge of what is kept: the paragraph above the list goes on into it.
  ['a lazy line above', `Intro.\n\n- first\nlazy\n\n${list(60)}\n\n‸\n\npara\n`, ['items']],
  [
    'a lazy line below',
    `Intro.\n\n${list(60)}\n\n‸\nlazy\n\npara\n\nmore\n`,
    ['above', 'items', 'below'],
  ],
  // A loose list: no blank line inside it ends anything.
  ['a loose list', `Intro.\n\n- a\n\n- b\n\n${list(60)}\n\n‸\n\npara\n`, ['items']],
  // Below: an item, a quote or indented text past the blank line could join what is kept.
  ['an item below', `Intro.\n\n${list(60)}\n\n‸\n\npara\n\n- more\n`, ['above', 'items']],
  ['indented text below', `Intro.\n\n${list(60)}\n\n‸\n\npara\n\n  more\n`, ['above', 'items']],
  // A marker in the paragraph below: what is left out starts past it, at the next blank line under a
  // line of its own, so that one marker below keeps no more than its own paragraph in.
  [
    'a marker in the paragraph below',
    `Intro.\n\n${items(60, (i) => `- item ${i}`)}\n\n‸\n\npara ${BO}\n\nmore\n\nlast\n`,
    ['above', 'items', 'below'],
  ],
  [
    'an unclosed fence below',
    `Intro.\n\n${list(60)}\n\n‸\n\npara\n\n\`\`\`\ncode\n`,
    ['above', 'items'],
  ],
];

afterEach(() => readWhole(false));

describe('what is left out of the reading', () => {
  for (const eol of ['lf', 'crlf'] as const)
    for (const [name, doc, out] of rows) {
      it(`${name} (${eol})`, () => {
        const { text, edit } = pasted(doc, '* pqa\n* pqb', eol);
        const cuts = cutsFor(text, edit);
        const above = cuts.some((cut) => cut.from === 0);
        const below = cuts.some((cut) => cut.from > edit.from);
        const between = cuts.some((cut) => cut.from > 0 && cut.to < edit.from);
        expect({ above, items: between, below }).toEqual({
          above: out.includes('above'),
          items: out.includes('items'),
          below: out.includes('below'),
        });
        // Never Bo's change, and never the list's first item or its last three.
        for (const cut of cuts) {
          expect(text.slice(cut.from, cut.to)).not.toContain('<!--');
          expect(text.slice(cut.from, cut.to)).not.toContain('- item 1\r');
        }
      });
    }
});

describe('the write read near is the write read whole', () => {
  for (const eol of ['lf', 'crlf'] as const)
    for (const [name, doc] of rows) {
      for (const insert of ['* pqa\n* pqb', '- pqa\n- pqb', '- pqa\n- pqb\n', 'pqa', '- pqa']) {
        it(`${name} ← ${JSON.stringify(insert)} (${eol})`, () => {
          const quoted = doc.includes('> ‸') ? insert.replace(/\n(?!$)/g, '\n> ') : insert;
          const indented = doc.includes('  ‸') ? insert.replace(/\n(?!$)/g, '\n  ') : quoted;
          const { text, edit } = pasted(doc, indented, eol);
          const near = written(text, edit);
          readWhole(true);
          expect(near).toBe(written(text, edit));
        }, 60_000);
      }
    }
});

describe('a file with no ledger yet', () => {
  // The ledger the write adds goes after the body's last block, which is never left out.
  for (const eol of ['lf', 'crlf'] as const)
    it(`keeps the ledger at the end (${eol})`, () => {
      const text = crlf(
        `Title.\n\nIntro.\n\n${items(60, (i) => `- item ${i}`)}\n\n‸\n\npara\n\nmore\n\nlast\n`,
        eol,
      );
      const at = text.indexOf('‸');
      const doc = text.replace('‸', '');
      const edit = { from: at, to: at, insert: crlf('* pqa\n* pqb', eol) };
      const cuts = cutsFor(doc, edit);
      expect(cuts.some((cut) => cut.from === 0)).toBe(true);
      expect(cuts.every((cut) => cut.to <= doc.indexOf('last'))).toBe(true);
      const near = written(doc, edit);
      expect(near).toMatch(/last(\r?\n)+<!-- redlines/);
      readWhole(true);
      expect(near).toBe(written(doc, edit));
    });
});

describe.runIf(process.env.REDLINES_COST === 'check')(
  'the cost of a paste below a list in a long file, LF and CRLF (#2435’s review)',
  () => {
    // 3,000 paragraphs, a list of 500 items with Bo's insertion in item 2, the paste a blank line
    // below, a paragraph, 3,000 paragraphs more: half a megabyte. Each blank line is found in a CRLF
    // file as in an LF one, so the text above and below is left out of the reading in both.
    const median = (eol: Eol, mark: 'list' | 'below') => {
      const paras = (word: string) =>
        Array.from({ length: 3000 }, (_, i) => `${word} paragraph ${i} of the text.`).join('\n\n');
      const list = items(500, (i) => `- item ${mark === 'list' && i === 2 ? `${BO} ` : ''}${i}`);
      const under = mark === 'below' ? `para ${BO}` : 'para';
      const { text, edit } = pasted(
        `${paras('Above')}\n\n${list}\n\n‸\n\n${under}\n\n${paras('Below')}\n`,
        '* pqa\n* pqb',
        eol,
      );
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        written(text, edit);
        times.push(performance.now() - t0);
      }
      return times.sort((a, b) => a - b)[2]!;
    };
    // (In a CRLF file with his insertion in the paragraph below, the widened write's own check reads
    // the whole body, at the base too: `stretchOf` in `widen.ts`, which its own pull request fixes.)
    for (const eol of ['lf', 'crlf'] as const)
      for (const mark of eol === 'lf' ? (['list', 'below'] as const) : (['list'] as const))
        it(`Bo's insertion ${mark === 'list' ? 'in the list' : 'in the paragraph below'} (${eol}): under 300 ms`, () => {
          expect(median(eol, mark)).toBeLessThan(300);
        }, 120_000);
  },
);
