// @not-whole-tree: the fuzz row's process runs replay-session.ts, which imports what this file imports; and the row runs only in the deep run, on every suite
// The no-host replay merge: replicas that know the same intents have the same text, whatever order
// they heard them in.

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { replayText, runReplay } from './replay.ts';
import type { ReplayConfig } from './replay.ts';
import { Rng, seedFor } from './rng.ts';
import { baseDocument } from './text.ts';
import { makeIntent, WORKLOADS } from './workloads.ts';
import type { Intent } from './intents.ts';

const fuzz = Number(process.env['REDLINES_FUZZ'] ?? 0);
const session = fileURLToPath(new URL('./replay-session.ts', import.meta.url));
const SMOKE: Partial<ReplayConfig> = { clients: 3, ops: 8 };

test('the text of a set of intents does not depend on the order they are given in', () => {
  const base = baseDocument(3, 8);
  const rng = new Rng(21);
  const entries: { lamport: number; replica: number; intent: Intent }[] = [];
  const counters = [0, 1, 2].map(() => ({ words: 0, notes: 0, replies: 0, intents: 0 }));
  for (let n = 0; n < 12; n++) {
    const who = n % 3;
    const intent = makeIntent({
      rng,
      workload: 'hot',
      who,
      local: base,
      confirmed: base,
      counter: counters[who] as (typeof counters)[number],
      at: n * 1000,
      guard: true,
    });
    if (intent) entries.push({ lamport: Math.floor(n / 3), replica: who, intent });
  }
  const text = replayText(base, entries);
  for (let k = 0; k < 4; k++) {
    const shuffled = [...entries].sort(() => rng.next() - 0.5);
    expect(replayText(base, shuffled)).toBe(text);
  }
  expect(text).not.toBe(base);
});

test('a replay session is a pure function of its seed', { timeout: 60_000 }, () => {
  const config: ReplayConfig = { seed: 4, workload: 'hot', ...SMOKE };
  const a = runReplay(config);
  const b = runReplay(config);
  expect(a.finalText).toBe(b.finalText);
  expect(a.violations).toEqual(b.violations);
  expect(a.stats.intents).toBeGreaterThan(5);
});

test.each(WORKLOADS)(
  'smoke: %s replay sessions settle and every replica converges',
  { timeout: 120_000 },
  (workload) => {
    for (let n = 0; n < 2; n++) {
      const result = runReplay({ seed: seedFor(8, n), workload, ...SMOKE, render: false });
      const codes = new Set(result.violations.map((v) => v.code));
      expect(codes.has('crash'), `${workload}/${n}`).toBe(false);
      expect(codes.has('stuck')).toBe(false);
      expect(result.converged).toBe(true);
    }
  },
);

test.skipIf(fuzz === 0)(
  'fuzz: replay sessions of every workload settle and converge',
  // Each session runs in a process of its own (replay-session.ts), stopped when it takes far longer
  // than the others: a session that never ends (#2629) fails the row with its name in minutes, not
  // at the deep run's own limit (deep.yml), which the row's timeout still is.
  { timeout: 19_800_000 },
  () => {
    // REDLINES_FUZZ is the number of sessions in all, spread evenly over the workloads.
    const perCell = Math.ceil(fuzz / WORKLOADS.length);
    const times: number[] = [];
    for (const workload of WORKLOADS) {
      for (let n = 0; n < perCell; n++) {
        // Ten times the median session so far, and never less than 15 minutes: the slowest honest
        // session takes about a minute on a Mac, and a runner several times slower must not fail
        // it as a hang, while a session that never ends still fails within 15 minutes, by name.
        const sorted = [...times].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
        const bound = Math.max(900_000, 10 * median);
        const start = Date.now();
        const run = spawnSync(process.execPath, [session, workload, String(n)], {
          encoding: 'utf8',
          timeout: bound,
          maxBuffer: 1 << 24,
        });
        times.push(Date.now() - start);
        expect(
          run.error?.message,
          `${workload}/${n} did not end within ${bound} ms`,
        ).toBeUndefined();
        expect(run.status, `${workload}/${n}: ${run.stderr.slice(-2000)}`).toBe(0);
        const result = JSON.parse(run.stdout.trim().split('\n').at(-1) ?? '{}') as {
          codes: string[];
          converged: boolean;
        };
        expect(result.codes.includes('crash'), `${workload}/${n}`).toBe(false);
        expect(result.codes.includes('stuck'), `${workload}/${n}`).toBe(false);
        expect(result.converged, `${workload}/${n}`).toBe(true);
      }
    }
  },
);
