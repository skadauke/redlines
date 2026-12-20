import { describe, expect, it } from 'vitest';
import { BUNDLER, fileOf, moduleOf, shares, sourceRuns, without } from './size-map.ts';

// Two sources, and a stretch of the bundler's own. In the mappings a segment is its column, then
// its source, each as the difference from the one before: `AAAA` is the same column and source,
// `ICAA` four columns on in the next source, `GDAA` three columns on in the source before.
const CODE = 'aaa;bbbb\ncc;aaaa;\n__glue__;bb\n';
const MAP = {
  sources: ['packages/format/src/a.ts', 'node_modules/.pnpm/b@1.0.0/node_modules/b/index.js'],
  // Line 1: a at 0, b at 4. Line 2: b at 0, a at 3. Line 3: nothing before 9, where b is.
  mappings: 'AAAA,ICAA;AAAA,GDAA;SCAA',
};

describe('sourceRuns', () => {
  it('gives every character to the mapping before it on its line', () => {
    expect(sourceRuns(CODE, MAP)).toEqual([
      { start: 0, end: 4, source: 0 },
      // A line's last mapping holds to the end of the line, its newline included, and the next
      // line's first mapping is the same source: one run.
      { start: 4, end: 12, source: 1 },
      { start: 12, end: 18, source: 0 },
      { start: 18, end: 27, source: -1 },
      { start: 27, end: 30, source: 1 },
    ]);
  });

  it('covers the whole text, in order and without gaps', () => {
    const runs = sourceRuns(CODE, MAP);
    expect(runs[0]?.start).toBe(0);
    expect(runs[runs.length - 1]?.end).toBe(CODE.length);
    for (let i = 1; i < runs.length; i++) expect(runs[i]?.start).toBe(runs[i - 1]?.end);
  });

  it('reads a segment with no source, and a column of more than one digit', () => {
    // 20 columns on with a source (`oBAAA`), then 2 on with none (`E`).
    const code = `${'x'.repeat(20)}yy${'z'.repeat(5)}`;
    expect(sourceRuns(code, { sources: ['a.ts'], mappings: 'oBAAA,E' })).toEqual([
      { start: 0, end: 20, source: -1 },
      { start: 20, end: 22, source: 0 },
      { start: 22, end: 27, source: -1 },
    ]);
  });

  it('gives lines without mappings to no source', () => {
    expect(sourceRuns('a\nb\nc', { sources: ['a.ts'], mappings: 'AAAA' })).toEqual([
      { start: 0, end: 2, source: 0 },
      { start: 2, end: 5, source: -1 },
    ]);
  });

  it('refuses a map that is not this text’s', () => {
    expect(() => sourceRuns('ab', { sources: ['a.ts'], mappings: 'oBAAA' })).toThrow(
      /past the end/,
    );
    expect(() => sourceRuns('ab', { sources: ['a.ts'], mappings: 'AAAA;AAAA' })).toThrow(
      /more lines/,
    );
    expect(() => sourceRuns('ab', { sources: ['a.ts'], mappings: 'A!AA' })).toThrow(/base64/);
  });
});

describe('moduleOf and fileOf', () => {
  it('names a workspace package by its folder', () => {
    expect(moduleOf('packages/format/src/track.ts')).toBe('packages/format');
    expect(moduleOf('plugins/review/src/rail.ts')).toBe('plugins/review');
    expect(moduleOf('apps/website-embed/src/docs/plan.md?raw')).toBe('apps/website-embed');
    expect(fileOf('packages/format/src/track.ts')).toBe('packages/format/src/track.ts');
  });

  it('names an npm package by its name, whatever pnpm’s folder is called', () => {
    const view =
      'node_modules/.pnpm/@codemirror+view@6.43.14/node_modules/@codemirror/view/dist/index.js';
    expect(moduleOf(view)).toBe('@codemirror/view');
    expect(fileOf(view)).toBe('@codemirror/view/dist/index.js');
    expect(moduleOf('node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/browser/dist/visit.js')).toBe(
      'yaml',
    );
    // A package's own folder named like a workspace's is the package's.
    expect(moduleOf('node_modules/.pnpm/x@1.0.0/node_modules/x/packages/core/index.js')).toBe('x');
  });

  it('gives the bundler what has no file', () => {
    expect(moduleOf('\0rolldown/runtime.js')).toBe(BUNDLER);
    expect(fileOf('\0rolldown/runtime.js')).toBe(BUNDLER);
    expect(moduleOf('vite.config.ts')).toBe('vite.config.ts');
  });
});

describe('shares', () => {
  it('adds up each module’s bytes, largest first, and all of the bundle', () => {
    const found = shares(CODE, MAP, moduleOf);
    expect(found.map(({ name, bytes }) => [name, bytes])).toEqual([
      ['b', 11],
      ['packages/format', 10],
      [BUNDLER, 9],
    ]);
    expect(found.reduce((sum, share) => sum + share.bytes, 0)).toBe(CODE.length);
  });

  it('counts bytes, not characters', () => {
    const found = shares('é€;x', { sources: ['a.ts', 'b.ts'], mappings: 'AAAA,GCAA' }, (s) => s);
    expect(found.map(({ name, bytes }) => [name, bytes])).toEqual([
      ['a.ts', 6],
      ['b.ts', 1],
    ]);
  });

  it('takes a module’s stretches out of the text', () => {
    const format = shares(CODE, MAP, moduleOf).find((share) => share.name === 'packages/format');
    expect(without(CODE, format!.runs)).toBe('bbbb\ncc;__glue__;bb\n');
  });
});
