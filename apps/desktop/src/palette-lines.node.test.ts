// @not-whole-tree: it reads only main.ts, beside it
// The palette's own lines take their ids and names from menu-palette.ts's tables (#2358), where
// menu-alignment.test.ts holds them to the menu bar and to the rule of names: main.ts's
// `toolbarCommands` writes no line's id or name of its own, so that no line escapes that test.

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');

/** The body of `toolbarCommands`, from its line to the closing brace at the start of a line. */
function body(): string {
  const start = main.indexOf('\nfunction toolbarCommands(');
  expect(start, 'main.ts has toolbarCommands').toBeGreaterThan(0);
  const end = main.indexOf('\n}\n', start);
  return main.slice(start, end);
}

it('names no line of the palette in main.ts: each comes from a table of menu-palette.ts', () => {
  const own = body()
    .split('\n')
    .filter((line) => /^\s*(?:id|title):/.test(line))
    .map((line) => line.trim());
  expect(own).toEqual([]);
});
