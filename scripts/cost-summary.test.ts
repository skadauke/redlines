// The timing tests' readings (#2195): the recorder that CI's timing job loads before each test file
// (scripts/cost-readings.ts), and the summary it writes from them (scripts/cost-summary.mjs).
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NEAR,
  escaped,
  parseReadings,
  parseReport,
  readReport,
  summaryOf,
} from './cost-summary.mjs';

// A report of the test's own, so that its deliberate misses never reach the timing job's report
// (CI's timing job runs this file too, with the recorder loaded for its own report).
const report = path.join(mkdtempSync(path.join(tmpdir(), 'cost-readings-')), 'readings.jsonl');

describe('the recorder', () => {
  it('records each reading with its bound, and decides as vitest does', async () => {
    const job = process.env['REDLINES_COST_REPORT'];
    const before = job && existsSync(job) ? readFileSync(job, 'utf8') : '';
    process.env['REDLINES_COST_REPORT'] = report;
    await import('./cost-readings.ts');
    try {
      recordSome();
    } finally {
      if (job === undefined) delete process.env['REDLINES_COST_REPORT'];
      else process.env['REDLINES_COST_REPORT'] = job;
    }
    // The job's report has none of them. (Only this file's lines are compared: the job's other test
    // files, in other workers, add their own readings to it meanwhile.)
    const mine = (lines: string) =>
      lines.split('\n').filter((line) => line.includes(JSON.stringify(import.meta.filename)));
    if (job) expect(mine(existsSync(job) ? readFileSync(job, 'utf8') : '')).toEqual(mine(before));
    // (and a line of this file's in it is seen: a planted one)
    const planted = `${JSON.stringify({ file: import.meta.filename, reading: 3 })}\n`;
    expect(mine(`${before}${planted}`)).not.toEqual(mine(before));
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
      '| 93% | 9.25 | < 10 | 2 | near | packages/a/src/cost.test.ts |',
      '| 15% | 1.50 | < 10 | 1 | far | packages/a/src/cost.test.ts |',
      '| 100% | 1 | ≤ 1 | 1 | count | packages/a/src/cost.test.ts |',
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

/** The recorder's readings: two that pass, two that miss on purpose, and two it doesn't record. */
function recordSome() {
  expect(3).toBeLessThan(4);
  expect(4).toBeLessThanOrEqual(4);
  expect(() => expect(5).toBeLessThan(5)).toThrow('expected 5 to be less than 5');
  // A message given to `expect` is kept, as vitest's own matchers keep it.
  expect(() => expect(6, 'the first key').toBeLessThanOrEqual(2)).toThrow('the first key');
  // `.not` is no bound, and isn't recorded.
  expect(9).not.toBeLessThan(2);
  expect(() => expect('x').toBeLessThan(2)).toThrow('is not a number');
}

describe('a report as a run leaves it', () => {
  it('says nothing is over when every test passed', () => {
    const passing = [1.5, 2.5, 9.25].map((value, n) => ({
      file: '/r/a.test.ts',
      test: `t${n}`,
      reading: value,
      bound: 10,
      op: '<' as const,
      pass: true,
    }));
    const { markdown } = summaryOf(passing, '/r');
    expect(markdown).toContain(': 0 over a bound');
    expect(markdown).not.toContain('**over**');
  });

  it('skips a line cut short or a bound that is no number, says so, and still sums the rest', () => {
    const good = JSON.stringify({
      file: '/r/a.test.ts',
      test: 't',
      reading: 1.5,
      bound: 2,
      op: '<',
      pass: true,
    });
    const text = [
      good,
      JSON.stringify({
        file: '/r/a.test.ts',
        test: 'u',
        reading: 1,
        bound: Infinity,
        op: '<',
        pass: true,
      }),
      good.slice(0, 20),
      '',
    ].join('\n');
    const { readings, skipped } = parseReport(text);
    expect(readings).toHaveLength(1);
    expect(skipped).toBe(2);
    expect(summaryOf(readings, '/r', skipped).markdown).toContain(
      '2 lines of the report skipped: cut short, a reading or bound that is not a finite number, ' +
        'or a file, test or verdict missing.',
    );
  });

  it('skips a line without its file, test or verdict, and a line that is not an object', () => {
    const line = { file: '/r/a.test.ts', test: 't', reading: 1, bound: 2, op: '<', pass: true };
    const without = (key: keyof typeof line) =>
      JSON.stringify(Object.fromEntries(Object.entries(line).filter(([k]) => k !== key)));
    const text = [
      JSON.stringify(line),
      without('file'),
      without('test'),
      without('pass'),
      'null',
      '3',
    ].join('\n');
    const { readings, skipped } = parseReport(text);
    expect(readings).toHaveLength(1);
    expect(skipped).toBe(5);
    expect(() => summaryOf(readings, '/r', skipped)).not.toThrow();
  });

  it('reads no report as no readings, and says so when the report is a folder', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'cost-report-folder-'));
    expect(readReport(path.join(folder, 'none.jsonl'))).toEqual({
      readings: [],
      skipped: 0,
      note: '',
    });
    const read = readReport(folder);
    expect(read.readings).toEqual([]);
    expect(read.note).toBe('The report could not be read (EISDIR).\n');
  });

  it('puts the measurements before the counts, which no load moves', () => {
    const { markdown } = summaryOf(
      [
        { file: '/r/a.test.ts', test: 'count', reading: 25, bound: 25, op: '<=', pass: true },
        { file: '/r/a.test.ts', test: 'time', reading: 1.5, bound: 10, op: '<', pass: true },
      ],
      '/r',
    );
    // Not with `toBeLessThan`, which would be a reading in the job's own report.
    const at = (text: string) => markdown.indexOf(text);
    expect(at('### Measurements') > 0).toBe(true);
    expect(at('### Measurements') < at('### Counts, which no load moves')).toBe(true);
    expect(at('| time |') < at('| count |')).toBe(true);
  });
});
