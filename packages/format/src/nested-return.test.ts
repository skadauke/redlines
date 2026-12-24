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

  // A selection that starts right after the indentation, replaced by Return or by a paste that
  // starts with a break, is read as the Return is (#2436).
  const replaced: [string, string, (nl: string) => string][] = [
    ['Return', 'beta', (nl) => nl + nl],
    ['a paste that starts with a break', 'beta', (nl) => `${nl}${nl}Hello `],
  ];
  for (const [name, word, insert] of replaced) {
    for (const crlf of [false, true]) {
      it(`a selected word replaced by ${name}${crlf ? ', CRLF' : ''}: the file reads as its newest view`, () => {
        const lf =
          '- text alpha\n\n  - code delta plan\n\n    beta alpha plan\n\n    gamma note\n\n  delta alpha\n\n- last\n';
        const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
        const nl = crlf ? '\r\n' : '\n';
        const at = text.indexOf(`    ${word}`) + 4;
        const edit = { from: at, to: at + word.length, insert: insert(nl) };
        const { changes } = trackedEdits(text, [edit], context(ada, ['zcxq', 'zcxr', 'zcxs']));
        const out = applyChanges(text, changes);
        expect(readsAsNewest(out)).toBe(true);
        expect(newestText(out)).toBe(
          newestText(text.slice(0, edit.from) + edit.insert + text.slice(edit.to)),
        );
        // The list is replaced (the review of #2450: the reading alone holds for a fine write too).
        const typed = insert(nl).replaceAll(nl, '\n').slice(2);
        expect(out.replaceAll('\r\n', '\n').split('\n\n<!-- redlines')[0]).toBe(
          '<!--sub zcxq - text alpha\\n\\n  - code delta plan\\n\\n    beta alpha plan\\n\\n' +
            '    gamma note\\n\\n  delta alpha\\n\\n- last-->\n\n- text alpha\n\n' +
            `  - code delta plan\n\n    \n\n${typed} alpha plan\n\n    gamma note\n\n` +
            '  delta alpha\n\n- last<!--/zcxq-->',
        );
      });
    }
  }

  // The same with Bo's insertion on the item's first line: the list's replacement would take it
  // in, and the edited stretch's own replacement keeps it out (the review of #2450, round 2).
  for (const crlf of [false, true]) {
    it(`a selection replaced by a break, Bo's insertion in the item${crlf ? ', CRLF' : ''}: the stretch's own replacement`, () => {
      const lf = `- a one\n  - b <!--ins bchn-->Zed <!--/bchn-->two\n\n    cont of b\n\n- c three\n${LEDGER}`;
      const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      const nl = crlf ? '\r\n' : '\n';
      const at = text.indexOf('    cont') + 3;
      const edit = { from: at, to: at + 3, insert: `${nl}${nl}   ` };
      const out = applyChanges(
        text,
        trackedEdits(text, [edit], context(ada, ['zcxq', 'zcxr'])).changes,
      );
      expect(out.replaceAll('\r\n', '\n')).toContain(
        '   <!--sub zcxq  cont of b-->\n   \n\n   nt of b<!--/zcxq-->',
      );
      expect(parse(out).marks.some((found) => found.id === 'bchn')).toBe(true);
      expect(payloadMarksOf(parse(out))).toEqual([]);
      expectSound('in the item', out);
    });
  }

  // Where the edited stretch's own replacement keeps Bo's mark out and reads right, it is written,
  // not asked about: from the selection's start to the paragraph's end or to his mark, the new text
  // on the next line behind the line's prefix (the review of #2450, round 2).
  const stretches: [string, string, string, string, string][] = [
    [
      "Bo's insertion on the item's first line",
      `- top <!--ins bchn-->Zed <!--/bchn-->alpha\n\n  beta word plan\n\n  - sub item\n\n  gamma note\n\n- next item\n\n- last\n${LEDGER}`,
      ' beta',
      'gamma ',
      ' <!--sub zcxq  beta word plan\\n\\n  - sub item\\n\\n  gamma note-->\n \n\nnote<!--/zcxq-->',
    ],
    [
      "Bo's insertion right after the selection, in a quote",
      `> - top\n>\n>   - sub\n>\n>     beta <!--ins bchn-->Zed <!--/bchn-->word plan\n${LEDGER}`,
      'beta',
      'beta ',
      '<!--sub zcxq beta -->\n>     \n\nHello <!--/zcxq--><!--ins bchn-->',
    ],
  ];
  for (const [name, lf, first, last, written] of stretches) {
    for (const crlf of [false, true]) {
      it(`a selection replaced by a break, ${name}${crlf ? ', CRLF' : ''}: the stretch's own replacement`, () => {
        const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
        const nl = crlf ? '\r\n' : '\n';
        const from = text.indexOf(first);
        const to = text.indexOf(last, from) + last.length;
        const insert = name.includes('quote') ? `${nl}${nl}Hello ` : nl + nl;
        const { changes } = trackedEdits(
          text,
          [{ from, to, insert }],
          context(ada, ['zcxq', 'zcxr']),
        );
        const out = applyChanges(text, changes);
        expect(out.replaceAll('\r\n', '\n')).toContain(written);
        expect(parse(out).marks.some((found) => found.id === 'bchn')).toBe(true);
        expect(payloadMarksOf(parse(out))).toEqual([]);
        expectSound(name, out);
      });
    }
  }

  // A selection that starts inside its line's indentation, in an item three levels deep, Bo's
  // insertion opening the next top item (so the file read otherwise before): the stretch's
  // replacement would put its opener in another container, where its stretch reads otherwise, so
  // it isn't written (the gate of #2450, round 3); asked, as before.
  for (const crlf of [false, true]) {
    it(`a selection from inside the indentation, replaced by a break${crlf ? ', CRLF' : ''}: asked`, () => {
      const lf = `Filler.\n\n1. one\n\n   1. two\n\n      1. three here\n\n         beta word plan\n\n         gamma note\n\n      2. four\n\n2. <!--ins bchn-->\n   Zed <!--/bchn-->last\n${LEDGER}`;
      const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      const nl = crlf ? '\r\n' : '\n';
      const from = text.indexOf(' beta');
      const edit = { from, to: from + ' beta '.length, insert: nl + nl };
      expect(() => trackedEdits(text, [edit], context(ada, ['zcxq', 'zcxr']))).toThrow(
        "This change can't be tracked without taking in the pending changes and comments next to it.",
      );
    });
  }

  // A selection at a tab's indentation replaced by a break, Bo's deletion of the item after the
  // list: the paragraph's replacement, the opener in front of the tab, which leaves the rest of the
  // list and his deletion as they were (the gate of #2450; the Epic replaced the list).
  for (const crlf of [false, true]) {
    it(`a selection at a tab's indentation, Bo's deletion after the list${crlf ? ', CRLF' : ''}: the paragraph's replacement`, () => {
      const lf = `Filler.\n\n- alpha one\n\n\tbeta word plan\n\n\tgamma note\n\n- next\n\n<!--del bchn - last\\n\\n-->\n\nFiller.\n${LEDGER}`;
      const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      const nl = crlf ? '\r\n' : '\n';
      const from = text.indexOf('\tbeta') + 1;
      const out = applyChanges(
        text,
        trackedEdits(
          text,
          [{ from, to: from + 5, insert: nl + nl }],
          context(ada, ['zcxq', 'zcxr']),
        ).changes,
      );
      expect(out.replaceAll('\r\n', '\n')).toContain(
        '- alpha one\n\n<!--sub zcxq \tbeta word plan-->\t\n\nword plan<!--/zcxq-->\n\n\tgamma note\n\n' +
          '- next\n\n<!--del bchn - last\\n\\n-->',
      );
      expect(readsAsNewest(out)).toBe(true);
      expect(payloadMarksOf(parse(out))).toEqual([]);
      expectSound('tab', out);
    });
  }

  // Where the edited stretch's own replacement reads otherwise, the paragraph's: Bo's insertion on
  // the item's first line, a selection after a tab's indentation replaced by a break (the opener in
  // front of the tab) (#2450's third round).
  const rungs: [string, string, string, string][] = [
    [
      'the paragraph',
      'Filler.\n\n- alpha <!--ins bchn-->Zed <!--/bchn-->one\n\n\tbeta word plan\n\n\tgamma note\n\n- next\n\n- last\n',
      '\tbeta',
      '<!--sub zcxq \tbeta word plan-->\t\n\nword plan<!--/zcxq-->\n\n\tgamma note',
    ],
  ];
  for (const [name, doc, at, bytes] of rungs) {
    for (const crlf of [false, true]) {
      it(`a selection after the indentation replaced by a break: ${name}${crlf ? ', CRLF' : ''}`, () => {
        const lf = `${doc}${LEDGER}`;
        const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
        const nl = crlf ? '\r\n' : '\n';
        const from = text.indexOf(at) + at.length - 4;
        const out = applyChanges(
          text,
          trackedEdits(
            text,
            [{ from, to: from + 5, insert: nl + nl }],
            context(ada, ['zcxq', 'zcxr']),
          ).changes,
        );
        expect(out.replaceAll('\r\n', '\n')).toContain(bytes);
        expect(payloadMarksOf(parse(out))).toEqual([]);
        expect(readsAsNewest(out)).toBe(true);
        expectSound(name, out);
      });
    }
  }

  // His insertion in the paragraph, right after the selection: parted around it, the replacement
  // would end at his opener, and the line the closer starts is an HTML block, whose text reads as no
  // paragraph (\`readsAsNewestNear\`); no narrower write reads right, so the key is asked about.
  for (const crlf of [false, true]) {
    it(`a selection right before his insertion, after the indentation${crlf ? ', CRLF' : ''}: asked`, () => {
      const lf = `Filler.\n\n- top alpha\n\n  beta <!--ins bchn-->Zed <!--/bchn-->word plan\n\n  - sub item\n\n  gamma note\n\n- next item\n${LEDGER}`;
      const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      const nl = crlf ? '\r\n' : '\n';
      const from = text.indexOf('  beta') + 2;
      expect(() =>
        trackedEdits(
          text,
          [{ from, to: from + 5, insert: nl + nl }],
          context(ada, ['zcxq', 'zcxr']),
        ),
      ).toThrow(TAKES_IN);
    });
  }

  // The stretch's own replacement at the start of a 0.5 MB file: under 300 ms in LF. In CRLF every
  // reading of a stretch is the whole file's (`stretchOf` gives up on a `\r`), 3.4 s, as the Epic's
  // own Return there: #2553.
  const cost = process.env.REDLINES_COST === 'check';
  const timed = (crlf: boolean) => {
    let fill = '';
    for (let i = 0; fill.length < 500 * 1024; i++) {
      fill += `Filler ${i} words in a long paragraph here and there, more words.\n\n`;
    }
    const lf = `- top <!--ins bchn-->Zed <!--/bchn-->alpha\n\n  beta word plan\n\n  - sub item\n\n  gamma note\n\n- next item\n\n${fill.trimEnd()}\n${LEDGER}`;
    const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
    const nl = crlf ? '\r\n' : '\n';
    const from = text.indexOf(' beta');
    const to = text.indexOf('gamma ', from) + 6;
    const runs: number[] = [];
    for (let k = 0; k < 5; k++) {
      const started = performance.now();
      const { changes } = trackedEdits(
        text,
        [{ from, to, insert: nl + nl }],
        context(ada, ['zcxq', 'zcxr']),
      );
      runs.push(performance.now() - started);
      expect(changes.some((change) => change.insert.includes('<!--sub zcxq'))).toBe(true);
    }
    return runs.sort((a, b) => a - b)[2]!;
  };
  (cost ? it : it.skip)(
    "the stretch's own replacement in 0.5 MB costs under 300 ms",
    () => {
      expect(timed(false)).toBeLessThan(300);
    },
    120_000,
  );
  (cost ? it.fails : it.skip)(
    "the same in CRLF (#2553: a CRLF file's stretch is read whole)",
    () => {
      expect(timed(true)).toBeLessThan(300);
    },
    120_000,
  );

  // A selection that ends right before the next item's marker leaves no text behind an
  // indentation: written as Ada's deletion, Bo's mark live, as before (the review of #2450).
  for (const crlf of [false, true]) {
    it(`a selection to the next item's marker, replaced by a break${crlf ? ', CRLF' : ''}: Ada's deletion`, () => {
      const lf = `- top <!--ins bchn-->alpha<!--/bchn-->\n\n  beta word plan\n\n  - sub item\n\n  gamma note\n\n- next item\n\n- last\n${LEDGER}`;
      const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      const nl = crlf ? '\r\n' : '\n';
      const edit = { from: text.indexOf('beta'), to: text.indexOf('- next'), insert: nl + nl };
      const { changes } = trackedEdits(text, [edit], context(ada, ['zcxq', 'zcxr']));
      const out = applyChanges(text, changes);
      expect(out.replaceAll('\r\n', '\n').split('\n<!-- redlines')[0]).toBe(
        '- top <!--ins bchn-->alpha<!--/bchn--><!--del zcxq \\n\\n  beta word plan\\n\\n  - sub item' +
          '\\n\\n  gamma note-->\n\n- next item\n\n- last\n',
      );
      expectSound('to the next item', out);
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
