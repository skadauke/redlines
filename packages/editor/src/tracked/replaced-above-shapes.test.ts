// @vitest-environment happy-dom
// The 23 document shapes of #2201's third review and the 27 of #2273's, replaced by a person's keys (a selection from a
// line's start, middle or end, or after its quote marks, to another, then typing): a replacement is
// drawn as struck blocks above its new text only where micromark reads its old text as whole
// blocks of the original (`whole-blocks-oracle.ts`, which knows nothing of the block reader the
// drawing asks), and with Track Changes on the file the keys write is the one drawn (#2187).
//
// By default every seventh pair, LF; with REDLINES_FUZZ set, every pair, LF and CRLF.
import { forceParsing } from '@codemirror/language';
import { parse, plainPayload } from '@redlines/format';
import { afterEach, expect, it } from 'vitest';
import {
  MORE,
  places,
  reading,
  SHAPES,
  wholeLeaves,
} from '../../../format/src/whole-blocks-oracle.ts';
import { runScript, settle } from '../blocks/script.ts';
import { createEditor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const FULL = process.env['REDLINES_FUZZ'] !== undefined;
/** The first line of old text the code rule draws: a fence, a formula's, or a tag of code. */
const CODE = /^[ \t>]*(?:`{3,}|~{3,})|^[ \t]{0,3}(?:\$\$|<(?:script|pre|style|textarea)[\s>])/i;
const IDS = Array.from({ length: 24 }, (_, i) => `k${(i + 10).toString(36)}x9`);

afterEach(() => document.body.replaceChildren());

/** Whether the file is drawn with struck blocks above a line, not struck in its lines. */
function drawsBlocks(file: string): boolean {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: file, author: ada, tracking: true });
  try {
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    return editor.view.contentDOM.querySelector('.rl-struck') !== null;
  } finally {
    editor.destroy();
    parent.remove();
  }
}

/** How many replacements each shape drew as blocks. */
const counts = new Map<string, number>();

for (const [name, shape] of Object.entries({ ...SHAPES, ...MORE })) {
  it(
    `draws blocks only for whole blocks, in ${name}`,
    async () => {
      const wrong: string[] = [];
      let drawn = 0;
      let turn = 0;
      for (const eol of FULL ? ['\n', '\r\n'] : ['\n']) {
        const text = shape.replace(/\n/g, eol);
        const at = places(text);
        let n = 0;
        for (let a = 0; a < at.length; a++) {
          for (let b = a + 1; b < at.length; b++) {
            if (!FULL && n++ % 7 !== 0) continue;
            // Each editor stays reachable from a frame until the event loop turns (`settle`).
            if (++turn % 20 === 0) await settle();
            const from = at[a]!;
            const to = at[b]!;
            // Brackets around the selection, or white ones where the text has brackets of its own.
            const [open, close] = /[[\]]/.test(text) ? ['⟦', '⟧'] : ['[', ']'];
            const doc = `${text.slice(0, from)}${open}${text.slice(from, to)}${close}${text.slice(to)}`;
            const result = runScript(
              { name: doc, doc, keys: [{ type: 'New' }], tc: true, expect: {}, ids: IDS },
              { light: true },
            );
            // One replacement is what this sweeps; the keys write others where they cross a table's
            // cells (a deletion in each), which are drawn by rules of their own.
            const marks = parse(result.file).marks;
            if (marks.length !== 1 || marks[0]!.kind !== 'sub') continue;
            if (!drawsBlocks(result.file)) continue;
            // Old text that reads as one code block alone is drawn by the code rule (#1740), not this
            // one; where the original reads it otherwise, that is #2276.
            const payload = plainPayload(marks[0]!.segments[0]?.payload ?? '');
            if (
              CODE.test(payload) ||
              payload.split('\n').every((l) => /^(?: {4}|\t|[ \t]*$)/.test(l))
            ) {
              continue;
            }
            drawn++;
            // The old text as the writer wrote it, which may be wider than the selection (a code
            // block or a list is replaced whole): where it stands in the original, before which the
            // file is the original as it was.
            const [mark] = marks;
            const segment = mark?.segments[0];
            // A payload's line breaks are `\n`, whatever the file's are.
            const old = plainPayload(segment?.payload ?? '').replace(/\r?\n/g, eol);
            const start = segment?.open.from ?? -1;
            const shown = `${JSON.stringify(text.slice(from, to))} at ${from}, written ${JSON.stringify(old)}`;
            if (mark?.segments.length !== 1 || text.slice(start, start + old.length) !== old) {
              wrong.push(`${shown}: not one replacement of the original's text`);
            } else if (!wholeLeaves(reading(text), start, start + old.length)) wrong.push(shown);
          }
        }
      }
      expect(wrong).toEqual([]);
      counts.set(name, drawn);
    },
    (FULL ? 900 : 120) * 1000,
  );
}

// Some were drawn as blocks, or the sweep holds nothing.
it('drew some replacements as blocks', () => {
  expect([...counts.values()].reduce((sum, n) => sum + n, 0)).toBeGreaterThan(10);
});
