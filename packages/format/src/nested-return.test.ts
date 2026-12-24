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
  // in, so the edit is asked about (the review of #2450).
  for (const crlf of [false, true]) {
    it(`a selection replaced by a break, Bo's insertion in the item${crlf ? ', CRLF' : ''}: asked`, () => {
      const lf = `- a one\n  - b <!--ins bchn-->Zed <!--/bchn-->two\n\n    cont of b\n\n- c three\n${LEDGER}`;
      const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      const nl = crlf ? '\r\n' : '\n';
      const at = text.indexOf('    cont') + 3;
      const edit = { from: at, to: at + 3, insert: `${nl}${nl}   ` };
      expect(() => trackedEdits(text, [edit], context(ada, ['zcxq', 'zcxr']))).toThrow(TAKES_IN);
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
      ' <!--sub zcxq  beta word plan\\n\\n  - sub item\\n\\n  gamma -->\n \n\nnote<!--/zcxq-->',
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
