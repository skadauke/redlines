// @vitest-environment happy-dom
// A letter or a paste typed with Track Changes on after another person's marks that are all of an
// item's text (`- <!--del cq29 pw-->‸`): Ada's insertion after them, his mark as it was (#2546). It
// was written as Ada's substitution of the item, which took his deletion into its old text. On a
// quote's second line (`> one⏎> <!--del cq29 pw-->‸`) the replacement still takes it in: #2531.

import { describe, expect, it } from 'vitest';
import { runScript } from './script.ts';

const AT = 'at: 2026-10-31T09:30Z';
const ledger = `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  cq29: {by: bo, ${AT}}\n-->\n`;

const SHAPES: [string, string, boolean][] = [
  ['an item', '- ', true],
  ['a numbered item', '1. ', true],
  ['an item in a quote', '> - ', true],
  ['a quote’s second line', '> one\n> ', false],
];
const MARKS = ['<!--del cq29 pw-->', '<!--ins cq29--><!--/cq29-->'];

describe('a letter after another person’s marks that are all of an item’s text (#2546)', () => {
  for (const [what, before, fixed] of SHAPES)
    for (const marks of MARKS)
      for (const nl of ['\n', '\r\n'])
        for (const step of [{ type: 'x' }, { paste: 'pq' }]) {
          const typed = 'type' in step ? step.type : step.paste;
          const name = `${what}, ${marks.slice(4, 7)}${nl === '\r\n' ? ', CRLF' : ''}, ${typed}`;
          (fixed ? it : it.fails)(
            `${name}: Ada’s insertion, Bo’s mark in no old text of hers`,
            () => {
              const doc = `${before}${marks}‸${ledger}`.replaceAll('\n', nl);
              const run = runScript(
                { name, doc, keys: [step], tc: true, expect: {} },
                { light: true },
              );
              expect(run.refusals).toEqual([]);
              expect(run.file).not.toContain('<!--sub');
              // (his markers as they were, the opener of his empty insertion on a line of its own, §3.3)
              for (const marker of marks.match(/<!--[^]*?-->/g)!)
                expect(run.file).toContain(marker);
              expect(run.file).toContain(`${typed}<!--/`);
            },
          );
        }
});

// A line break typed there is no text on the line: the check is not loosened for it, and Return
// after two of Bo's deletions under a line of text is asked about as before. Let off, the repair
// put the next item under the new one, `Intro text<!--split …-->⏎⏎- ⏎- <!--del cq29 pw-->⏎  <!--del
// cq28 xy-->⏎  - three`.
describe('Return after another person’s marks that are all of an item’s text (#2546)', () => {
  const two = `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  cq29: {by: bo, ${AT}}\n  cq28: {by: bo, ${AT}}\n-->\n`;
  for (const nl of ['\n', '\r\n'])
    it(`two deletions under a line of text${nl === '\r\n' ? ', CRLF' : ''}: no item moves under another`, () => {
      const body = 'Intro text\n- <!--del cq29 pw--><!--del cq28 xy-->‸\n- three';
      const doc = `${body}${two}`.replaceAll('\n', nl);
      const run = runScript(
        { name: 'two deletions', doc, keys: ['Enter'], tc: true, expect: {} },
        { light: true },
      );
      expect(run.file).not.toMatch(/\n {2}- three/);
      expect(run.file.split(/\r?\n\r?\n<!-- redlines/)[0]).toBe(
        body.replace('‸', '').replaceAll('\n', nl),
      );
    });
});
