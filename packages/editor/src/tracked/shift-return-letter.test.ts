// @vitest-environment happy-dom
// Shift-Return in the middle of a line, or at its end, then a letter, a run or a space: the text
// after the caret goes down with its space in front, and what is typed goes where the caret is, in
// front of that space (#2475's review, as #2534 in a quote; #2559 in a quote). The bytes are pinned in
// `shift-return-letter.json`, LF and CRLF, Track Changes off and on, with Bo's insertion or deletion
// on the next line: the Epic's, but in a quote and a quoted item mid-line, where the Epic wrote the
// letter past the carried space and these are the paragraph's form.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runScript, type Step } from '../blocks/script.ts';

const SHAPES: [string, string, string][] = [
  ['a paragraph', '', ''],
  ['an item', '- ', '  '],
  ['a quote', '> ', '> '],
  ['a quoted item', '> - ', '>   '],
  ['a task', '- [ ] ', '      '],
];
const NEXT: [string, string][] = [
  ['', ''],
  ['Bo’s insertion on the next line', 'more <ins>new</ins>'],
  ['Bo’s deletion on the next line', 'more <del old>'],
];
const KEYS: [string, Step[]][] = [
  ['a letter', [{ type: 'x' }]],
  ['a run', [{ type: 'x' }, { type: 'y' }]],
  ['a space', [{ type: ' ' }]],
];

const FILE = fileURLToPath(import.meta.url).replace(/\.test\.ts$/, '.json');
const pinned: Record<string, string> = process.env.SHIFT_RETURN_DUMP
  ? {}
  : (JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string>);
const dumped: Record<string, string> = {};

describe('Shift-Return, then a letter, a run or a space', () => {
  for (const [shape, head, cont] of SHAPES)
    for (const at of ['mid', 'end'] as const)
      for (const [nextName, next] of NEXT)
        for (const [keysName, keys] of KEYS)
          for (const tc of [false, true])
            for (const nl of ['\n', '\r\n']) {
              const name = `${shape}, ${at === 'mid' ? 'mid-line' : 'at the end'}${nextName ? `, ${nextName}` : ''}, ${keysName}, Track Changes ${tc ? 'on' : 'off'}${nl === '\r\n' ? ', CRLF' : ''}`;
              it(name, () => {
                const line = at === 'mid' ? `${head}one‸ two` : `${head}one two‸`;
                const doc = (next ? `${line}⏎${cont}${next}` : line).replaceAll('⏎', nl);
                const run = runScript(
                  { name, doc, keys: ['Shift-Enter', ...keys], tc, others: 'bo', expect: {} },
                  { light: true },
                );
                const got = run.file.split(`${nl}${nl}<!-- redlines`)[0]!;
                if (process.env.SHIFT_RETURN_DUMP) dumped[name] = got;
                else expect(got).toBe(pinned[name]);
              });
            }
  it.runIf(!!process.env.SHIFT_RETURN_DUMP)('writes the pinned bytes', () => {
    writeFileSync(process.env.SHIFT_RETURN_DUMP!, JSON.stringify(dumped, null, 1) + '\n');
  });
});
