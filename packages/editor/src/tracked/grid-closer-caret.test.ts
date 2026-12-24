// @vitest-environment happy-dom
// The line under a grid table that holds only another person's closer is hidden, and the caret
// never rests on it (#2289): no key types there, so the format's refusal of a letter typed on that
// line (it would start a line of text with a marker) is no key of a person's. The line, with the
// line breaks around it, is one of the stretches the caret steps over (`EditorView.atomicRanges`):
// → and ← go over it here, and CodeMirror holds a click (its pointer selection) and ↑ ↓ (which
// need layout, so are not pressed here) to the same stretches.
import { describe, expect, it } from 'vitest';
import { runScript, type Script } from '../blocks/script.ts';
import { createEditor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { atomic } from './test-helpers.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };

const TABLE = [
  '+---------+---------+',
  '| Fruit   | Notes   |',
  '+=========+=========+',
  '| Pears   | soft    |',
  '+---------+---------+',
].join('\n');
const LEDGER =
  '\n\n<!-- redlines\nversion: 1\nmarks:\n  w72q: {by: bo, at: 2026-10-31T09:00Z}\n-->\n';
/** Bo's insertion of the table, whose closer stands alone on the line under it. */
const DOC = `Before.\n\n<!--ins w72q-->\n\n${TABLE}\n<!--/w72q-->\nAfter.${LEDGER}`;
const CLOSER = DOC.indexOf('<!--/w72q-->');
const CLOSER_LINE = [CLOSER, CLOSER + '<!--/w72q-->'.length] as const;

/** The caret's place after each step, from a caret at `at`. */
function caretsAfter(at: number, keys: Script['keys'], tc: boolean): number[] {
  const carets: number[] = [];
  runScript(
    {
      name: 'grid closer',
      doc: DOC.slice(0, at) + '‸' + DOC.slice(at),
      keys,
      tc,
      dialect: 'pandoc',
      expect: {},
    },
    { light: true, onStep: (editor) => carets.push(editor.view.state.selection.main.head) },
  );
  return carets;
}

const onCloserLine = (pos: number) => pos >= CLOSER_LINE[0] && pos <= CLOSER_LINE[1];

describe('the hidden line of another person’s closer under a grid table (#2289)', () => {
  const tableEnd = DOC.indexOf(TABLE) + TABLE.length;
  const after = DOC.indexOf('After.');
  for (const tc of [true, false]) {
    const look = `Track Changes ${tc ? 'on' : 'off'}`;
    it(`→ from the end of the table and ← from the start of the line after, ${look}`, () => {
      for (const pos of caretsAfter(tableEnd, ['ArrowRight', 'ArrowRight'], tc)) {
        expect(onCloserLine(pos), `${pos}`).toBe(false);
      }
      for (const pos of caretsAfter(after, ['ArrowLeft', 'ArrowLeft'], tc)) {
        expect(onCloserLine(pos), `${pos}`).toBe(false);
      }
    });

    it(`the line is inside a stretch the caret steps over, so a click lands beside it, ${look}`, () => {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc: DOC,
        author: ada,
        tracking: tc,
        dialect: 'pandoc',
      });
      parsed(editor);
      const ranges = atomic(editor);
      expect(
        ranges.some(([from, to]) => from < CLOSER_LINE[0] && to > CLOSER_LINE[1]),
        JSON.stringify(ranges),
      ).toBe(true);
      editor.destroy();
      parent.remove();
    });
  }
});
