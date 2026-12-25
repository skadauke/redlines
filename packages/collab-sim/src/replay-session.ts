// `node src/replay-session.ts <workload> <n>`: one replay session of the fuzz row, in a process of
// its own, so that the row can stop a session that doesn't end (#2629) and name it. Prints what the
// row checks as one line of JSON.

import { runReplay } from './replay.ts';
import { seedFor } from './rng.ts';
import type { WorkloadName } from './workloads.ts';

const [workload, n] = process.argv.slice(2);
const result = runReplay({ seed: seedFor(9, Number(n)), workload: workload as WorkloadName });
const codes = [...new Set(result.violations.map((v) => v.code))];
process.stdout.write(`${JSON.stringify({ codes, converged: result.converged })}\n`);
