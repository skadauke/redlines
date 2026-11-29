// What `pnpm journeys:accept` hands Playwright (scripts/accept.ts). pnpm passes a `--` on to the
// script when it is written before the arguments (`pnpm journeys:accept -- tests/lists.spec.ts`),
// and Playwright reads everything after a `--` as nothing it filters by: it ran, and accepted, every
// journey. So a leading `--` is dropped, and a run that names no journeys accepts nothing unless it
// says `--all`: rewriting every baseline is never what a typo should do.

import { runArgs } from './run-args.ts';

/** Playwright's options that take a value as the next argument, which is no filter of journeys. */
const TAKES_VALUE = new Set([
  '--project',
  '-j',
  '--workers',
  '--repeat-each',
  '--retries',
  '--timeout',
  '--max-failures',
  '--reporter',
  '--config',
  '-c',
  '--output',
  '--shard',
  '--grep-invert',
  '-G',
  '--update-source-method',
]);

/** Options that pick journeys: a name or a tag to match. */
const FILTERS = new Set(['-g', '--grep']);

export type AcceptPlan = { args: string[] } | { refuse: string };

/** Playwright's arguments for an accept run given `argv`, or why it accepts nothing. */
export function acceptPlan(argv: readonly string[]): AcceptPlan {
  const given = runArgs(argv);
  const all = given.includes('--all');
  const rest = given.filter((arg) => arg !== '--all');
  if (rest.includes('--')) {
    return { refuse: 'A `--` among the arguments would hide them from Playwright: leave it out.' };
  }
  let filtered = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (FILTERS.has(arg) || arg.startsWith('--grep=')) filtered = true;
    else if (TAKES_VALUE.has(arg)) i++;
    else if (!arg.startsWith('-')) filtered = true;
  }
  if (!filtered && !all) {
    return {
      refuse:
        'Name the journeys to accept (a spec file, or -g with a name or a tag), or pass --all to accept every journey.',
    };
  }
  return { args: ['test', '--update-snapshots=changed', ...rest] };
}
