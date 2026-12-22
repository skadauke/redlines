// The timing tests' readings (#2195): the recorder that CI's timing job loads before each test file
// (scripts/cost-readings.ts), and the summary it writes from them (scripts/cost-summary.mjs).
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NEAR, escaped, parseReadings, summaryOf } from './cost-summary.mjs';

// In CI's timing job, which runs this file too, the recorder is already loaded with the job's
// report, so the test reads that one, and only its own lines of it.
const report =
  process.env['REDLINES_COST_REPORT'] ??
  path.join(mkdtempSync(path.join(tmpdir(), 'cost-readings-')), 'readings.jsonl');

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
    const readings = parseReadings(readFileSync(report, 'utf8')).filter(
      ({ file }) => file === import.meta.filename,
    );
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

  it('tables each test by its closest reading, and warns of those measured near a bound', () => {
    const { markdown, warnings } = summaryOf(
      [
        reading('far', 1.5, 10),
        reading('over', 12.5, 10),
        reading('near', 9.25, 10),
        reading('near', 2.5, 10),
        // A count at its bound is exact, not close to failing: no warning.
        { ...reading('count', 1, 1), op: '<=' as const, pass: true },
      ],
      '/r',
    );
    const rows = markdown.split('\n').filter((line) => line.startsWith('| ') && /\d%/.test(line));
    expect(rows).toEqual([
      '| **over** 125% | 12.50 | < 10 | 1 | over | packages/a/src/cost.test.ts |',
      '| 100% | 1 | ≤ 1 | 1 | count | packages/a/src/cost.test.ts |',
      '| 93% | 9.25 | < 10 | 2 | near | packages/a/src/cost.test.ts |',
      '| 15% | 1.50 | < 10 | 1 | far | packages/a/src/cost.test.ts |',
    ]);
    expect(markdown).toContain(
      '5 readings in 4 tests: 1 over a bound, 1 measured at 85% of it or more.',
    );
    expect(NEAR).toBe(0.85);
    expect(warnings).toEqual([
      'packages/a/src/cost.test.ts: "near" read 9.25 against 10, 93% of its bound',
    ]);
    // A test that misses once in a loop is a miss, though its closest reading passed.
    const loop = summaryOf(
      [reading('loop', 11, 10), { ...reading('loop', 13, 20), pass: true }],
      '/r',
    ).markdown;
    expect(loop).toContain('1 over a bound');
  });

  it('says when no timing test ran, and keeps a table whole whatever a test is called', () => {
    expect(summaryOf([], '/r').markdown).toContain('No readings: no timing test ran.');
    const { markdown } = summaryOf([reading('a | b', 1.234, 2)], '/r');
    expect(markdown).toContain('| 62% | 1.23 | < 2 | 1 | a \\| b |');
    expect(escaped('50%\nnext')).toBe('50%25%0Anext');
  });
});
