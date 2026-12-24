// @whole-tree: lists the modules of the library and of what the embeds bundle, to find any that imports the fitting
// The fitting of grid tables is the host's to load (#2237): the library never imports it, so that a
// page that never opens a `.qmd` or `.Rmd` file (the website's embed) never holds its code, and a
// `.md` file reads and writes the same without it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { acceptAll, rejectAll } from './decide.ts';
import { applyChanges } from './changes.ts';
import type { MarkdownDialect } from './dialect.ts';
import { gridFitting } from './grid-fit.ts';
import { useGridTables } from './grid-table.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

const here = import.meta.dirname;

describe('the fitting of grid tables is loaded by the host (#2237)', () => {
  afterEach(() => void useGridTables(gridFitting));

  // The library, the editor, the plugins and the two embeds: what the website's embed and the
  // smallest embed bundle. An import of the fitting, static or dynamic, by any of them would put its
  // code back in them (the review of #2430, m4). Comments that name it are no import.
  it('no file of the library or of what the embeds bundle imports it', () => {
    const root = join(here, '../../..');
    const plugins = readdirSync(join(root, 'plugins')).map((name) => `plugins/${name}/src`);
    const folders = [
      'packages/format/src',
      'packages/editor/src',
      'packages/plugin-api/src',
      'apps/website-embed/src',
      'apps/embed-smoke/src',
      ...plugins,
    ];
    const imports = /(?:\bfrom\s*|\bimport\s*\(\s*)['"][^'"]*grid-fit(?:\.ts)?['"]/;
    const importers: string[] = [];
    const walk = (folder: string) => {
      let names: string[];
      try {
        names = readdirSync(folder);
      } catch {
        return;
      }
      for (const name of names) {
        const path = join(folder, name);
        if (name === 'node_modules') continue;
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && name !== 'grid-fit.ts') {
          const code = readFileSync(path, 'utf8')
            .split('\n')
            .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
            .join('\n');
          if (imports.test(code)) importers.push(relative(root, path));
        }
      }
    };
    for (const folder of folders) walk(join(root, folder));
    expect(importers).toEqual([]);
    // The check finds an import where there is one.
    expect(imports.test("import { gridFitting } from '@redlines/format/grid-fit';")).toBe(true);
    expect(imports.test("const m = await import('./grid-fit.ts');")).toBe(true);
  });

  it('the slot is empty until a host fills it', async () => {
    vi.resetModules();
    const fresh = await import('./grid-table.ts');
    expect(fresh.useGridTables(null)).toBeNull();
  });

  // A .md file is GitHub's Markdown: a `+---+` there is a paragraph, never a grid table. Its edits,
  // and those of a .qmd file with no grid table, are written alike with the fitting and without.
  const files: [string, string, TextChange[], MarkdownDialect][] = [
    ['a .md file, typed in a cell', MD, [{ from: 13, to: 13, insert: 'x' }], 'gfm'],
    ['a .md file, a rule shortened', MD, [{ from: 0, to: 2, insert: '' }], 'gfm'],
    ['a .md file, typed in the text', MD, [{ from: 34, to: 34, insert: ' More' }], 'gfm'],
    ['a .qmd file with no grid table', QMD, [{ from: 9, to: 9, insert: ' more' }], 'pandoc'],
  ];
  for (const [name, text, edits, dialect] of files) {
    it(`${name}: written alike without the fitting`, () => {
      const write = () => {
        const ctx = context(ada, ['kmr5', 'd43v'], { dialect });
        const plain = applyChanges(text, untrackedEdit(text, edits[0]!, { dialect, author: ada }));
        const on = applyChanges(text, trackedEdits(text, edits, ctx).changes);
        return [plain, on] as const;
      };
      const withIt = write();
      useGridTables(null);
      const [plain, on] = write();
      expect([plain, on]).toEqual(withIt);
      expect(newestView(on).text).toBe(plain);
      expect(newestView(applyChanges(on, rejectAll(on))).text).toBe(text);
      expect(newestView(applyChanges(on, acceptAll(on))).text).toBe(plain);
    });
  }
});

const MD = '+---+---+\n| a | b |\n+---+---+\n\nText.\n';
const QMD = 'One line.\n\n| a | b |\n|---|---|\n| c | d |\n';
