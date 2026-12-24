// @vitest-environment happy-dom
// A letter in the white space at the start of a line under a hard break (#2475's review, round 2).
// Only on the line that Shift-Return just made is that white space the text it carried down, and
// the letter goes where the caret is (#2559). Any other line under a hard break has indentation of
// its own, a quoted item's line the item's: the letter steps past it, as on the Epic, and Bo's mark
// stays his. The mark belongs to the key: Undo, Redo, a caret that leaves the line and comes back,
// an edit elsewhere and a file opened again leave none. The bytes are pinned in
// `hard-break-indent.json` (`HARD_BREAK_DUMP=<file>` writes them again), LF and CRLF, Track Changes
// off and on. The lines with indentation of their own write the Epic's bytes.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from '@redlines/format';
import { runScript, type Step } from '../blocks/script.ts';
import { problemsOf } from '../../../format/src/test-helpers.ts';

const MARKS: [string, string][] = [
  ['', ''],
  ['Bo’s insertion above', ' <ins>new</ins>'],
  ['Bo’s deletion above', ' <del old>'],
];
/** Lines under a hard break that the key did not make, the caret in their white space. */
const OWN: [string, (mark: string) => string][] = [
  ['a quote, indented 3', (m) => `> one${m}\\⏎>  ‸  more here`],
  ['a quote, indented 3, the caret after the marks', (m) => `> one${m}\\⏎> ‸   more here`],
  ['a quote, indented 1', (m) => `> one${m}\\⏎> ‸ more here`],
  ['a quote under two spaces', (m) => `> one${m}  ⏎>  ‸  more here`],
  ['a quoted item', (m) => `> - one${m}\\⏎> ‸  more here`],
  ['a quoted item, indented 3 more', (m) => `> - one${m}\\⏎>  ‸    more here`],
  ['a paragraph', (m) => `one${m}\\⏎ ‸  more here`],
];
const TYPED: [string, Step[]][] = [
  ['a letter', [{ type: 'x' }]],
  ['a run', [{ type: 'x' }, { type: 'y' }]],
];
/** Shift-Return, then what comes between it and the letter. */
const AFTER: [string, Step[]][] = [
  ['nothing', []],
  ['Undo', ['Mod-z']],
  ['Undo and Redo', ['Mod-z', 'Mod-Shift-z']],
  ['the caret off the line and back', ['ArrowUp', 'ArrowDown', 'Home']],
  ['the caret along the line and back', ['ArrowRight', 'ArrowLeft']],
  ['an edit elsewhere', ['ArrowUp', 'End', { type: 'y' }, 'ArrowDown', 'Home']],
];
const SPLIT: [string, string][] = [
  ['a quote', '> one‸ two <ins>new</ins>'],
  ['a quoted item', '> - one‸ two <ins>new</ins>'],
];

const FILE = fileURLToPath(import.meta.url).replace(/\.test\.ts$/, '.json');
const pinned: Record<string, string> = process.env.HARD_BREAK_DUMP
  ? {}
  : (JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string>);
const dumped: Record<string, string> = {};

function row(name: string, doc: string, keys: Step[], tc: boolean, nl: string): void {
  const run = runScript(
    { name, doc: doc.replaceAll('⏎', nl), keys, tc, others: 'bo', expect: {} },
    { light: true },
  );
  expect(run.refusals, name).toEqual([]);
  // Bo's marks keep their ledger entries, near the edit or far from it (#2598).
  const missing = (text: string) =>
    problemsOf(parse(text)).filter((problem) => problem.includes('missing-entry'));
  expect(missing(run.file), name).toEqual(missing(run.start));
  const got = run.file.split(`${nl}${nl}<!-- redlines`)[0]!;
  if (process.env.HARD_BREAK_DUMP) dumped[name] = got;
  else expect(got).toBe(pinned[name]);
}

const ends = (tc: boolean, nl: string) =>
  `, Track Changes ${tc ? 'on' : 'off'}${nl === '\r\n' ? ', CRLF' : ''}`;

describe('a letter at the start of a line under a hard break', () => {
  for (const [shape, doc] of OWN)
    for (const [markName, mark] of MARKS)
      for (const [typedName, typed] of TYPED)
        for (const tc of [false, true])
          for (const nl of ['\n', '\r\n']) {
            const name = `${shape}${markName ? `, ${markName}` : ''}, ${typedName}${ends(tc, nl)}`;
            it(name, () => row(name, doc(mark), typed, tc, nl));
          }
  for (const [shape, doc] of SPLIT)
    for (const [afterName, after] of AFTER)
      for (const tc of [false, true])
        for (const nl of ['\n', '\r\n']) {
          const name = `${shape}, Shift-Return, ${afterName}, a letter${ends(tc, nl)}`;
          it(name, () => row(name, doc, ['Shift-Enter', ...after, { type: 'x' }], tc, nl));
        }
  // Bo's marks far from the edit, a block before and a block after (#2598).
  const far = (doc: string) => `Before <ins>b</ins>.⏎⏎${doc}⏎⏎After <ins>a</ins>.`;
  for (const [shape, doc] of OWN)
    for (const tc of [false, true])
      for (const nl of ['\n', '\r\n']) {
        const name = `${shape}, Bo’s insertions a block before and after, a letter${ends(tc, nl)}`;
        it(name, () => row(name, far(doc('')), [{ type: 'x' }], tc, nl));
      }
  for (const [shape, doc] of SPLIT)
    for (const tc of [false, true])
      for (const nl of ['\n', '\r\n']) {
        const name = `${shape}, Bo’s insertions a block before and after, Shift-Return, a letter${ends(tc, nl)}`;
        it(name, () => row(name, far(doc), ['Shift-Enter', { type: 'x' }], tc, nl));
      }
  // The file Shift-Return leaves, opened again: its line has no mark of the key.
  for (const tc of [false, true])
    for (const nl of ['\n', '\r\n']) {
      const name = `a quote, opened again after Shift-Return, a letter${ends(tc, nl)}`;
      it(name, () => row(name, '> one\\⏎> ‸ two <ins>new</ins>', [{ type: 'x' }], tc, nl));
    }
  it.runIf(!!process.env.HARD_BREAK_DUMP)('writes the pinned bytes', () => {
    writeFileSync(process.env.HARD_BREAK_DUMP!, JSON.stringify(dumped, null, 1) + '\n');
  });
});
