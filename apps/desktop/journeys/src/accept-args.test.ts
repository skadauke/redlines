import { describe, expect, it } from 'vitest';
import { acceptPlan } from './accept-args.ts';

const ACCEPT = ['test', '--update-snapshots=changed'];

describe('what pnpm journeys:accept hands Playwright', () => {
  it('accepts only the spec it names, with or without the `--` pnpm passes on', () => {
    expect(acceptPlan(['tests/lists.spec.ts'])).toEqual({
      args: [...ACCEPT, 'tests/lists.spec.ts'],
    });
    expect(acceptPlan(['--', 'tests/lists.spec.ts', '-g', 'Return'])).toEqual({
      args: [...ACCEPT, 'tests/lists.spec.ts', '-g', 'Return'],
    });
    expect(acceptPlan(['-g', '@smoke'])).toEqual({ args: [...ACCEPT, '-g', '@smoke'] });
    expect(acceptPlan(['--grep=@lists'])).toEqual({ args: [...ACCEPT, '--grep=@lists'] });
  });

  it('accepts nothing for a run that names no journeys, unless it asks for all of them', () => {
    expect(acceptPlan([])).toHaveProperty('refuse');
    expect(acceptPlan(['--'])).toHaveProperty('refuse');
    // A project's name or a number of workers picks no journeys.
    expect(acceptPlan(['--project', 'dark', '-j', '2'])).toHaveProperty('refuse');
    expect(acceptPlan(['--all'])).toEqual({ args: ACCEPT });
    expect(acceptPlan(['--', '--all', '--project', 'dark'])).toEqual({
      args: [...ACCEPT, '--project', 'dark'],
    });
  });

  it('refuses a `--` in the middle, which would hide what follows from Playwright', () => {
    expect(acceptPlan(['-j', '1', '--', 'tests/lists.spec.ts'])).toHaveProperty('refuse');
  });
});
