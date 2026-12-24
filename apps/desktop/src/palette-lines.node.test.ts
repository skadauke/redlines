// @not-whole-tree: it reads only main.ts and menu-palette.ts, beside it
// The palette's own lines take their ids and names from menu-palette.ts's tables (#2358), where
// menu-alignment.test.ts holds them to the menu bar and to the rule of names: main.ts's
// `toolbarCommands` writes no line's id or name of its own, so that no line escapes that test.

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const main = read('main.ts');
const palette = read('menu-palette.ts');

/** The body of `toolbarCommands`, from its line to the closing brace at the start of a line. */
function body(): string {
  const start = main.indexOf('\nfunction toolbarCommands(');
  expect(start, 'main.ts has toolbarCommands').toBeGreaterThan(0);
  const end = main.indexOf('\n}\n', start);
  return main.slice(start, end);
}

it('names no line of the palette in main.ts: each comes from a table of menu-palette.ts', () => {
  // Anywhere in the body, a line's start or the middle of a one-line object.
  const own = [...body().matchAll(/\b(?:id|title)\s*:[^,}\n]*/g)].map((m) => m[0].trim());
  expect(own).toEqual([]);
});

it('uses every line of PALETTE_ONLY', () => {
  const start = palette.indexOf('export const PALETTE_ONLY');
  expect(start, 'menu-palette.ts has PALETTE_ONLY').toBeGreaterThan(0);
  const table = palette.slice(start, palette.indexOf('\n};\n', start));
  const ids = [...table.matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]!);
  expect(ids.length).toBeGreaterThan(0);
  const used = body();
  expect(ids.filter((id) => !used.includes(`paletteOnly('${id}')`))).toEqual([]);
});
