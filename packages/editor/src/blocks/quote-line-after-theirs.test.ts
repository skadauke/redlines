// @vitest-environment happy-dom
// A letter or a paste typed with Track Changes on after another person's marks that are all of a
// quote's second line (`> one⏎> <!--del cq29 pw-->‸`): Ada's insertion after them, his mark as it
// was, never a replacement that takes it into its old text (#2531; the item's shapes are #2546's).

import { describe, expect, it } from 'vitest';
import { runScript } from './script.ts';

const AT = 'at: 2026-10-31T09:30Z';
const ledger = `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  cq29: {by: bo, ${AT}}\n-->\n`;
const MARKS = ['<!--del cq29 pw-->', '<!--ins cq29--><!--/cq29-->'];

describe("a letter after another person's marks that are all of a quote's second line (#2531)", () => {
  for (const marks of MARKS)
    for (const nl of ['\n', '\r\n'])
      for (const step of [{ type: 'x' }, { paste: 'pq' }]) {
        const typed = 'type' in step ? step.type : step.paste;
        const name = `${marks.slice(4, 7)}${nl === '\r\n' ? ', CRLF' : ''}, ${typed}`;
        it(`${name}: Ada's insertion, Bo's mark in no old text of hers`, () => {
          const doc = `> one\n> ${marks}‸${ledger}`.replaceAll('\n', nl);
          const run = runScript({ name, doc, keys: [step], tc: true, expect: {} }, { light: true });
          expect(run.refusals).toEqual([]);
          expect(run.file).not.toContain('<!--sub');
          for (const marker of marks.match(/<!--[^]*?-->/g)!) expect(run.file).toContain(marker);
          expect(run.file).toContain(`${typed}<!--/`);
        });
      }
});
