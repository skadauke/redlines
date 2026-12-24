// Return typed right after the indentation of a container's line (#2291): the split that stands for
// the break is alone on that line, a block of the item, and the text after the break leaves the
// list. The fine write read otherwise than its newest view (a tight list made loose); the unit is
// replaced, or, where the replacement would take in another person's change, the edit is asked
// about.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectSound, readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { TAKES_IN } from './takes-in.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  bchn: {by: bo, at: 2026-10-31T09:00Z}\n-->\n';

/** Return at the `|` of `shape`, with Track Changes on. */
function returnAt(shape: string): string {
  const at = shape.indexOf('|');
  const text = shape.replace('|', '');
  const { changes } = trackedEdits(
    text,
    [{ from: at, to: at, insert: '\n\n' }],
    context(ada, ['zcxq', 'zcxr']),
  );
  return applyChanges(text, changes);
}

describe("Return right after a container line's indentation (#2291)", () => {
  const shapes: [string, string][] = [
    [
      "a nested item's second paragraph (seed 230 of loose-items-random)",
      '- text alpha beta alpha\n\n  - code delta code delta plan\n\n    |beta alpha plan ship\n\n    gamma gamma note text\n\n  delta alpha text\n\n- text code review gamma\n',
    ],
    [
      "an item's second paragraph",
      '- text alpha\n\n  |beta alpha plan\n\n  gamma note\n\n- last\n',
    ],
    [
      'with text around the list',
      'Above.\n\n- text alpha\n\n  - code delta plan\n\n    |beta alpha plan\n\n    gamma note\n\n  delta alpha\n\n- last\n\nBelow.\n',
    ],
  ];
  for (const [name, shape] of shapes) {
    it(`${name}: the file reads as its newest view`, () => {
      const out = returnAt(shape);
      expect(readsAsNewest(out)).toBe(true);
      expect(newestText(out)).toBe(newestText(shape.replace('|', '\n\n')));
    });
  }

  it('in the middle of the text: the fine write, as before', () => {
    const out = returnAt(
      '- text alpha\n\n  - code delta plan\n\n    beta al|pha plan\n\n    gamma note\n\n- last\n',
    );
    expect(out).toContain('beta al<!--split zcxq-->\n\npha plan');
    expect(readsAsNewest(out)).toBe(true);
  });

  const theirs: [string, string][] = [
    [
      "Bo's insertion further down the item",
      '- text alpha\n\n  - code delta plan\n\n    |beta alpha plan\n\n    gamma note\n\n  delta alpha <!--ins bchn-->beta<!--/bchn--> text\n\n- last\n',
    ],
    [
      "Bo's insertion in the item's first line",
      '- text <!--ins bchn-->beta<!--/bchn--> alpha\n\n  - code delta plan\n\n    |beta alpha plan\n\n- last\n',
    ],
    [
      "Bo's insertion in the paragraph itself",
      '- text alpha\n\n  - code delta plan\n\n    |beta <!--ins bchn-->beta<!--/bchn--> plan\n\n- last\n',
    ],
  ];
  for (const [name, shape] of theirs) {
    it(`${name}: asked about, never folded into a replacement`, () => {
      let thrown: unknown;
      let out: string | undefined;
      try {
        out = returnAt(shape + LEDGER);
      } catch (error) {
        thrown = error;
      }
      if (out !== undefined) {
        // (a write is fine only where Bo's change stays his, live, and the file reads as its view)
        expect(payloadMarksOf(parse(out))).toEqual([]);
        expect(parse(out).marks.some((mark) => mark.id === 'bchn')).toBe(true);
        expect(readsAsNewest(out)).toBe(true);
        return;
      }
      expect(thrown).toBeInstanceOf(EditError);
      expect((thrown as EditError).message).toBe(TAKES_IN);
    });
  }

  // A replacement whose new text holds a break, at the same place, is no typed Return: a picture
  // sized as one edit (`![a](b.png)` to its tag and parting, as an agent sends it) beside a mark of
  // Bo's is written as it was, and is sound (#2328's review).
  // (Bo's split beside the picture is folded into the sizing at the base too: #2374.)
  const marks: [string, string, string][] = [
    ['deletion', '<!--del bchn text -->here', ''],
    [
      'comment',
      '<!--cmt bchn-->here<!--/bchn-->',
      'comments:\n  bchn:\n    by: bo\n    at: 2026-10-31T09:00Z\n    text: Which one?\n',
    ],
    ['insertion', '<!--ins bchn-->here<!--/bchn-->', ''],
  ];
  for (const [kind, mark, comments] of marks) {
    for (const crlf of [false, true]) {
      it(`a picture sized as one edit beside Bo's ${kind}${crlf ? ', CRLF' : ''}: written, sound`, () => {
        const ledger =
          comments === ''
            ? LEDGER
            : LEDGER.replace(/ {2}bchn: .*\n/, '').replace('-->', `${comments}-->`);
        const lf = `1. alpha\n\n   ![a](b.png) ${mark}\n\n2. beta\n${ledger}`;
        const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
        const nl = crlf ? '\r\n' : '\n';
        const at = text.indexOf('![a]');
        const { changes } = trackedEdits(
          text,
          [{ from: at, to: at + 11, insert: `<img src="b.png" alt="a" width="360">${nl}${nl}   ` }],
          context(ada, ['zcxq', 'zcxr']),
        );
        const out = applyChanges(text, changes);
        expect(parse(out).marks.some((found) => found.id === 'bchn')).toBe(true);
        expect(payloadMarksOf(parse(out))).toEqual([]);
        expectSound(`${kind}${crlf ? ' crlf' : ''}`, out);
      });
    }
  }
});

/** The newest view's text, without the white space at its end. */
function newestText(text: string): string {
  return newestView(text).text.replace(/\s+$/, '');
}

// Return in the text of a nested item's own line that leaves the indentation behind (the rest of
// #2291, seed 14 of loose-items-random): the text after it ends the list, so the indented
// paragraph under the item is code in the newest view, and another person's mark there would be
// read as text. The unit's replacement (the item's line) read otherwise and was written; no write
// keeps their mark live: the edit would hide their change in code, and the editor asks whether to
// accept it first.
describe("Return in a nested item's own line, another person's mark in the paragraph under it (#2291)", () => {
  const marks: [string, string, string][] = [
    ['insertion', '<!--ins bchn-->d<!--/bchn-->', ''],
    ['deletion', '<!--del bchn d-->', ''],
    ['italic', '<!--fmt bchn +italic-->*d*<!--/bchn-->', ''],
    [
      'comment',
      '<!--cmt bchn-->d<!--/bchn-->',
      'comments:\n  bchn:\n    by: bo\n    at: 2026-10-31T09:00Z\n    text: Which one?\n',
    ],
  ];
  for (const [kind, mark, comments] of marks) {
    for (const crlf of [false, true]) {
      const ledger =
        comments === ''
          ? LEDGER
          : LEDGER.replace(/ {2}bchn: .*\n/, '').replace('-->', `${comments}-->`);
      const nl = crlf ? '\r\n' : '\n';
      // (where Bo's mark is, under the item; the break pasted after `b t`, or a line break alone
      // before `b`, the review of #2484)
      const places: [string, string, string][] = [
        ['the paragraph under the item', `- a\n\n  - b two\n\n    c ${mark} e\n`, 'ret'],
        ['the second paragraph under it', `- a\n\n  - b two\n\n    c\n\n    x ${mark} e\n`, 'ret'],
        [
          'the third paragraph under it',
          `- a\n\n  - b two\n\n    c\n\n    x\n\n    y ${mark} e\n`,
          'ret',
        ],
        ['the item’s second sub-item', `- a\n\n  - b two\n\n    - d\n\n    - f ${mark} e\n`, 'ret'],
        ['a paragraph under it indented by a tab', `- a\n\n  - b two\n\n\tc ${mark} e\n`, 'ret'],
        [
          'the paragraph under the item, a line break alone',
          `- a\n\n  - b two\n\n    c ${mark} e\n`,
          'nl',
        ],
      ];
      for (const [where, body, key] of places) {
        it(`Bo's ${kind} in ${where}${crlf ? ', CRLF' : ''}: asked to accept it first, naming it`, () => {
          const lf = `${body}${ledger}`;
          const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
          const at = text.indexOf('b two') + (key === 'ret' ? 3 : 0);
          const insert = key === 'ret' ? nl + nl : nl;
          let thrown: unknown;
          try {
            trackedEdits(text, [{ from: at, to: at, insert }], context(ada, ['zcxq', 'zcxr']));
          } catch (error) {
            thrown = error;
          }
          // (the editor asks whether to accept his change first: it would be hidden in code; the
          // error names it, wherever it is under the item)
          expect(thrown).toBeInstanceOf(EditError);
          expect((thrown as EditError).code).toBe('would-hide-marks');
          expect((thrown as EditError).marks).toEqual(['bchn']);
        });
      }
    }
  }

  // The bounds of the indented rest: a quote's lines and a lazy line end it (#2189), and the edit
  // is written as at the Epic.
  for (const [where, body] of [
    ['a quote', '> - a\n>\n>   - b two\n>\n>     c <!--ins bchn-->d<!--/bchn--> e\n'],
    ['a lazy line', '- a\n\n  - b two\nlazy\n\n    c <!--ins bchn-->d<!--/bchn--> e\n'],
  ] as const) {
    it(`past ${where}: not asked, as at the Epic`, () => {
      const text = `${body}${LEDGER}`;
      const at = text.indexOf('b two') + 3;
      expect(() =>
        trackedEdits(text, [{ from: at, to: at, insert: '\n\n' }], context(ada, ['zcxq', 'zcxr'])),
      ).not.toThrow();
    });
  }

  it("in a file of more than 2,000 characters, a tight list: asked to accept Bo's change first", () => {
    // (the paragraphs that become code are past the replacement's own: the whole file is read,
    // which a reading of the replacement's paragraphs alone missed)
    const long = `${'Filler words in a long paragraph here. '.repeat(60)}\n\n`;
    const text = `${long}- a one\n  - b two\n\n    co<!--ins bchn-->Z<!--/bchn-->nt of b\n\n- c three\n${LEDGER}`;
    const at = text.indexOf('b two') + 2;
    let thrown: unknown;
    try {
      trackedEdits(text, [{ from: at, to: at, insert: '\n\n' }], context(ada, ['zcxq', 'zcxr']));
    } catch (error) {
      thrown = error;
    }
    expect((thrown as EditError).code).toBe('would-hide-marks');
  });

  it("Bo's mark three paragraphs away, past the list: written as without it", () => {
    const write = (text: string) => {
      const at = text.indexOf('b two') + 3;
      const { changes } = trackedEdits(
        text,
        [{ from: at, to: at, insert: '\n\n' }],
        context(ada, ['zcxq', 'zcxr']),
      );
      return applyChanges(text, changes);
    };
    const body = '- a\n\n  - b two\n\n    c d e\n\nOne.\n\nTwo.\n\n';
    const out = write(`${body}Three <!--ins bchn-->more<!--/bchn--> words.\n${LEDGER}`);
    const plain = write(`${body}Three more words.\n`);
    expect(out.slice(0, out.indexOf('Three'))).toBe(plain.slice(0, plain.indexOf('Three')));
    expect(readsAsNewest(out)).toBe(true);
  });

  it('with no mark of anyone else: the fine write, sound', () => {
    const text = '- a\n\n  - b two\n\n    c d e\n';
    const at = text.indexOf('b two') + 3;
    const { changes } = trackedEdits(
      text,
      [{ from: at, to: at, insert: '\n\n' }],
      context(ada, ['zcxq', 'zcxr']),
    );
    const out = applyChanges(text, changes);
    expect(out).toContain('b t<!--split zcxq-->\n\nwo');
    expect(readsAsNewest(out)).toBe(true);
  });
});

// A timing test: it runs with REDLINES_COST set, as the others do (AGENTS.md). The Return that asks
// reads the item's list and its indented rest, not the whole file, and once for the writer's
// retries (the review of #2484): in a 0.5 MB file it costs a few times the same Return with no
// mark under the item, which is written, as at the Epic (4 s before).
describe.skipIf(!process.env['REDLINES_COST'])('the cost of the Return that asks (#2484)', () => {
  const filler = (i: number) =>
    `Filler paragraph ${i} with <!--ins bchn-->plain<!--/bchn--> words and more words here.\n\n`;
  const file = (mark: boolean) => {
    let head = '';
    for (let i = 0; head.length < 250_000; i++) head += filler(i);
    const list = `- a\n\n  - b two\n\n    c ${mark ? '<!--ins bchn-->d<!--/bchn-->' : 'd'} e\n\n- last\n\n`;
    return `${head}${list}${head}${LEDGER}`;
  };
  const median = (mark: boolean) => {
    const times: number[] = [];
    for (let r = 0; r < 7; r++) {
      // (a new text each run: no answer kept for the retries of an earlier one is read)
      const text = `${'x'.repeat(r + 1)}${file(mark)}`;
      const at = text.indexOf('b two') + 3;
      const start = performance.now();
      try {
        trackedEdits(text, [{ from: at, to: at, insert: '\n\n' }], context(ada, ['zcxq', 'zcxr']));
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[3]!;
  };

  it('costs at most 8 times the Return with no mark under the item, in a 0.5 MB file', () => {
    const plain = median(false);
    const asked = median(true);
    console.log(
      `cost: the Return that asks, 0.5 MB: ${(asked / plain).toFixed(2)} times the Return with no mark under (limit 8)`,
    );
    expect(asked / plain).toBeLessThan(8);
  }, 120_000);
});
