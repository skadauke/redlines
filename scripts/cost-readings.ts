// Every reading of a timing test with its bound (#2195): with REDLINES_COST_REPORT set to a file,
// vitest loads this before each test file (vitest.config.ts), and each `toBeLessThan` and
// `toBeLessThanOrEqual` appends one line of JSON to the file: the test, the reading, the bound and
// whether it passed. CI's timing job sets it, and `scripts/cost-summary.mjs` writes the readings
// and their margins to the job's summary on every run, so that a test creeping toward its bound
// is seen before it fails. The matchers otherwise behave as vitest's own.
import { appendFileSync } from 'node:fs';
import { expect } from 'vitest';

/** One reading, as `cost-summary.mjs` reads it. */
export interface Reading {
  file: string;
  test: string;
  reading: number;
  bound: number;
  /** `<` or `<=`. */
  op: '<' | '<=';
  pass: boolean;
}

/**
 * A matcher that records its reading and decides as vitest's own does.
 * @param op the comparison
 */
function recording(op: '<' | '<=') {
  return function (
    this: { isNot: boolean; testPath?: string; currentTestName?: string },
    received: unknown,
    expected: unknown,
  ) {
    const reading = Number(received);
    const bound = Number(expected);
    if (typeof received !== 'number' && typeof received !== 'bigint') {
      throw new TypeError(`${String(received)} is not a number`);
    }
    const pass = op === '<' ? reading < bound : reading <= bound;
    // Read at each reading, so that a test of the recorder can write to a file of its own.
    const file = process.env['REDLINES_COST_REPORT'];
    if (file && !this.isNot) {
      const line: Reading = {
        file: this.testPath ?? '',
        test: this.currentTestName ?? '',
        reading,
        bound,
        op,
        pass,
      };
      appendFileSync(file, `${JSON.stringify(line)}\n`);
    }
    const words = op === '<' ? 'less than' : 'less than or equal to';
    return {
      pass,
      message: () => `expected ${reading}${this.isNot ? ' not' : ''} to be ${words} ${bound}`,
    };
  };
}

expect.extend({ toBeLessThan: recording('<'), toBeLessThanOrEqual: recording('<=') });
