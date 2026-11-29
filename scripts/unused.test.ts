// The unused-code script's reading of a module and its entry globs (#1345): no files read.
import { describe, expect, it } from 'vitest';
import { ENTRIES, globToRegExp, readModule } from './unused.mjs';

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
      { from: './z.ts', names: ['e'] },
      { from: './w.ts', names: '*' },
    ]);
    expect([...mod.exports].sort()).toEqual(['default', 'e', 'f', 'g', 'h', 'I', 'j'].sort());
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
