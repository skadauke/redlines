import { describe, expect, it } from 'vitest';
import { runArgs } from './run-args.ts';

describe('what pnpm journeys hands Playwright', () => {
  it('drops the `--` pnpm passes on, so both forms pick the same journeys', () => {
    expect(runArgs(['--', '-g', '@smoke'])).toEqual(['-g', '@smoke']);
    expect(runArgs(['-g', '@smoke'])).toEqual(['-g', '@smoke']);
    expect(runArgs(['--', 'tests/lists.spec.ts'])).toEqual(['tests/lists.spec.ts']);
    expect(runArgs([])).toEqual([]);
  });
});
