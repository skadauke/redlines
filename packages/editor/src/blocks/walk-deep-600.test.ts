// @vitest-environment happy-dom
// Walk seeds of the deep run at `REDLINES_FUZZ=600` (#1321, run 44479872847), each as the smallest
// script that shows it. The invariants of the suite are held after every script.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

describe('walk seed 408: Return before the text of indented code indented past its four columns', () => {
  scriptRows([
    {
      // The code's text starts with spaces of its own: they are no line of the code, and a line
      // break there wrote a line of white space above it, a second blank line in the file.
      name: 'at the start of its first line, after a heading',
      doc: '## alpha alpha ship⏎⏎        ‸beta ship',
      keys: ['Enter'],
      tc: false,
      expect: { file: '## alpha alpha ship⏎⏎        beta ship' },
    },
    {
      name: 'then Shift-Tab, in the empty paragraph above it',
      doc: '## alpha alpha ship⏎⏎        ‸beta ship',
      keys: ['Enter', 'Shift-Tab'],
      tc: false,
      expect: { file: '## alpha alpha ship⏎⏎        beta ship' },
    },
    {
      name: 'in those spaces',
      doc: '## alpha⏎⏎      ‸  beta ship',
      keys: ['Enter'],
      tc: false,
      expect: { file: '## alpha⏎⏎        beta ship' },
    },
  ]);
});

describe("walk seed 405: an item indented from the margin, its lines' column", () => {
  scriptRows([
    {
      // `  1. ` puts the item's text at the fifth column: the lines under it are in the item from
      // there. Shift-Tab on a line of a fence in it took three spaces, the marker's width, and the
      // line left the item, a fence of its own that took the next item in as code.
      name: 'Shift-Tab on the last line of an unclosed fence in it',
      doc: '  1. code gamma⏎      ```⏎      ```x‸⏎1. ship beta',
      keys: ['Shift-Tab'],
      tc: false,
      expect: { file: '  1. code gamma⏎      ```⏎     ```x⏎1. ship beta' },
    },
    {
      name: 'the walk: ⌥↑ that puts it first, a letter, Shift-Tab',
      doc: '1. ship beta review beta code⏎  1. code gamma code code note⏎      ```⏎      ```‸',
      keys: ['Alt-ArrowUp', { type: 'x' }, 'Shift-Tab'],
      tc: false,
      expect: {},
    },
  ]);
});
