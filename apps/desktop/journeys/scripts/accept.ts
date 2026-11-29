// `pnpm journeys:accept`: runs the journeys it is given with Playwright's `--update-snapshots=changed`,
// which rewrites the baselines that changed and writes the missing ones. It accepts only the journeys
// named (a spec file, or -g), with or without a `--` before them, and every journey only with
// --all (src/accept-args.ts). Node runs it as it is (`node --experimental-strip-types`).

import { spawnSync } from 'node:child_process';
import { acceptPlan } from '../src/accept-args.ts';

const plan = acceptPlan(process.argv.slice(2));
if ('refuse' in plan) {
  console.error(`journeys:accept: ${plan.refuse}`);
  process.exit(2);
}
const run = spawnSync('playwright', plan.args, { stdio: 'inherit' });
process.exit(run.status ?? 1);
