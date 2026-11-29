// `pnpm journeys`: runs the journeys with Playwright, with the arguments it is given, a `--` in front
// of them or not (src/run-args.ts). Node runs it as it is (`node --experimental-strip-types`).

import { spawnSync } from 'node:child_process';
import { runArgs } from '../src/run-args.ts';

const run = spawnSync('playwright', ['test', ...runArgs(process.argv.slice(2))], {
  stdio: 'inherit',
});
process.exit(run.status ?? 1);
