// The timing tests' readings (#2195): the recorder that CI's timing job loads before each test file
// (scripts/cost-readings.ts), and the summary it writes from them (scripts/cost-summary.mjs).
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NEAR, escaped, parseReadings, summaryOf } from './cost-summary.mjs';

const folder = mkdtempSync(path.join(tmpdir(), 'cost-readings-'));
const report = path.join(folder, 'readings.jsonl');

describe('the recorder', () => {
  it('records each reading with its bound, and decides as vitest does', async () => {
    process.env['REDLINES_COST_REPORT'] = report;
    await import('./cost-readings.ts');
    expect(3).toBeLessThan(4);
    expect(4).toBeLessThanOrEqual(4);
    expect(() => expect(5).toBeLessThan(5)).toThrow('expected 5 to be less than 5');
    // A message given to `expect` is kept, as vitest's own matchers keep it.
    expect(() => expect(6, 'the first key').toBeLessThanOrEqual(2)).toThrow('the first key');
    // `.not` is no bound, and isn't recorded.
    expect(9).not.toBeLessThan(2);
    expect(() => expect('x').toBeLessThan(2)).toThrow('is not a number');
    const readings = parseReadings(readFileSync(report, 'utf8'));
    expect(readings.map(({ reading, bound, op, pass }) => ({ reading, bound, op, pass }))).toEqual([
      { reading: 3, bound: 4, op: '<', pass: true },
      { reading: 4, bound: 4, op: '<=', pass: true },
      { reading: 5, bound: 5, op: '<', pass: false },
      { reading: 6, bound: 2, op: '<=', pass: false },
    ]);
    expect(readings[0]?.test).toBe(
      'the recorder > records each reading with its bound, and decides as vitest does',
    );
    expect(readings[0]?.file).toBe(import.meta.filename);
  });
});

describe('the summary', () => {
  const reading = (test: string, value: number, bound: number) => ({
    file: '/r/packages/a/src/cost.test.ts',
    test,
    reading: value,
    bound,
    op: '<' as const,
    pass: value < bound,
  });

  it('tables every reading, the closest to its bound first, and warns of those near it', () => {
    const { markdown, warnings } = summaryOf(
      [reading('far', 1, 10), reading('over', 12, 10), reading('near', 9, 10)],
      '/r',
    );
    const rows = markdown.split('\n').filter((line) => line.startsWith('| ') && /\d%/.test(line));
    expect(rows).toEqual([
      '| **over** 120% | 12 | < 10 | over | packages/a/src/cost.test.ts |',
      '| 90% | 9 | < 10 | near | packages/a/src/cost.test.ts |',
      '| 10% | 1 | < 10 | far | packages/a/src/cost.test.ts |',
    ]);
    expect(markdown).toContain('3 readings: 1 over their bound, 1 at 85% of it or more.');
    expect(NEAR).toBe(0.85);
    expect(warnings).toEqual([
      'packages/a/src/cost.test.ts: "near" read 9 against 10, 90% of its bound',
    ]);
  });

  it('says when no timing test ran, and keeps a table whole whatever a test is called', () => {
    expect(summaryOf([], '/r').markdown).toContain('No readings: no timing test ran.');
    const { markdown } = summaryOf([reading('a | b', 1.234, 2)], '/r');
    expect(markdown).toContain('| 62% | 1.23 | < 2 | a \\| b |');
    expect(escaped('50%\nnext')).toBe('50%25%0Anext');
  });
});
