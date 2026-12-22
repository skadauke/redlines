// @not-whole-tree: it tests the script's reading, with no files read
// The unused-code script's reading of a module and its entry globs (#1345): no files read.
import { describe, expect, it } from 'vitest';
import { ENTRIES, globToRegExp, namesDependency, readModule, throughReexport } from './unused.mjs';

describe('readModule', () => {
  it('reads imports, re-exports, dynamic imports and exports', () => {
    const mod = readModule(
      [
        "import a, { b as c, type d } from './x.ts';",
        "import * as all from './y.ts';",
        "export { e } from './z.ts';",
        "export * from './w.ts';",
        "const later = () => import('./v.ts');",
        'export const f = 1, g = 2;',
        'export function h() {}',
        'export type I = string;',
        'const j = 3;',
        'export { j };',
        'export default later;',
      ].join('\n'),
      'm.ts',
    );
    expect(mod.imports).toEqual([
      { from: './x.ts', names: ['default', 'b', 'd'] },
      { from: './y.ts', names: '*' },
      { from: './v.ts', names: '*' },
    ]);
    expect(mod.reexports).toEqual([
      { from: './z.ts', names: ['e'], exported: ['e'] },
      { from: './w.ts', names: '*' },
    ]);
    expect([...mod.exports].sort()).toEqual(['default', 'e', 'f', 'g', 'h', 'I', 'j'].sort());
  });

  it('passes a request for an aliased re-export on under the name it has in its file', () => {
    const mod = readModule("export type { Step as SheetStep, Other } from './sheet.ts';", 'm.ts');
    const re = mod.reexports[0];
    if (!re) throw new Error('no re-export read');
    expect(re).toEqual({
      from: './sheet.ts',
      names: ['Step', 'Other'],
      exported: ['SheetStep', 'Other'],
    });
    expect(throughReexport(re, ['SheetStep'])).toEqual(['Step']);
    expect(throughReexport(re, ['Other', 'Missing'])).toEqual(['Other']);
    expect(throughReexport({ names: '*' }, ['anything'])).toEqual(['anything']);
  });

  it('follows a file named by new URL(…, import.meta.url), as a worker is started', () => {
    const mod = readModule(
      [
        "const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });",
        "const page = new URL('./page.html', 'https://example.com');",
        "const other = new URL('./other.ts', base);",
        "const bare = new URL('pkg/file.ts', import.meta.url);",
      ].join('\n'),
      'm.ts',
    );
    expect(mod.imports).toEqual([{ from: './worker.ts', names: '*' }]);
  });
});

describe('namesDependency', () => {
  it('finds a dependency by its specifier, or by a path into its folder in node_modules', () => {
    expect(namesDependency("import nspell from 'nspell';", 'nspell')).toBe(true);
    expect(namesDependency('import { x } from "nspell/lib";', 'nspell')).toBe(true);
    const raw = "import aff from '../node_modules/dictionary-en/index.aff?raw';";
    expect(namesDependency(raw, 'dictionary-en')).toBe(true);
    expect(namesDependency("import x from 'nspell-extra';", 'nspell')).toBe(false);
    expect(namesDependency('// dictionary-en is only mentioned', 'dictionary-en')).toBe(false);
  });
});

describe('entries', () => {
  it('match by path segment, and ** across folders', () => {
    expect(globToRegExp('**/*.test.ts').test('packages/format/src/a.test.ts')).toBe(true);
    expect(globToRegExp('**/*.test.ts').test('a.test.ts')).toBe(true);
    expect(globToRegExp('scripts/*.mjs').test('scripts/x/y.mjs')).toBe(false);
    expect(ENTRIES).toContain('packages/cli/src/quickjs-entry.ts');
  });
});
