// @whole-tree: lists the format's modules and imports each by a name --changed can't follow
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

// Each module of the package imported first and alone, in a fresh module graph: an import cycle
// whose order leaves a constant unset when one of its modules is loaded first fails here, as the
// cycle between edits-widen.ts and format-blocks.ts did (#2243), not only in the test files that
// happen to load the package in that order.
const DIR = fileURLToPath(new URL('.', import.meta.url));
const MODULES = readdirSync(DIR)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .sort();

it.each(MODULES)('%s loads when it is imported first', async (name) => {
  vi.resetModules();
  await expect(import(/* @vite-ignore */ `./${name}`)).resolves.toBeDefined();
});
