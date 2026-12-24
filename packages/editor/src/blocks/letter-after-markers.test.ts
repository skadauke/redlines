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
