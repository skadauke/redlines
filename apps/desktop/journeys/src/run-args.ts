// What `pnpm journeys` hands Playwright (scripts/run.ts). pnpm passes a `--` written before the
// arguments on to the script (`pnpm journeys -- tests/lists.spec.ts`), and Playwright reads nothing
// after a `--` as a filter: it would run every journey. A leading `--` is dropped, so that both forms
// run the same journeys. (The root script runs this with `pnpm run`, which hands `-g` on: `pnpm test`
// reads `-g` as its own `--global`, and `--grep` as an option it doesn't know.)

/** Playwright's arguments for `argv`, without the `--` pnpm passed on in front of them. */
export function runArgs(argv: readonly string[]): string[] {
  return argv[0] === '--' ? argv.slice(1) : [...argv];
}
