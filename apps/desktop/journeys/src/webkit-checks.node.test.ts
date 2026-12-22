// @whole-tree: reads the journeys' scripts/webkit-checks.ts
// `pnpm checks` interrupted: the check's server, which runs in a process group of its own, stops
// with the run, after one Ctrl-C and after two (#2205). It runs the real script, which starts a real
// `vite`, so it runs only where Playwright's WebKit is installed (the journeys' machines).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from '@playwright/test';
import { afterEach, describe, expect, it } from 'vitest';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'webkit-checks.ts');
const installed = (() => {
  try {
    return existsSync(webkit.executablePath());
  } catch {
    return false;
  }
})();

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const answers = async (port: number) => {
  try {
    await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
  }
};

const left: number[] = [];
afterEach(() => {
  // Anything the run left is stopped here, by its own PID, so that a failing test leaves nothing.
  for (const pid of left.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // gone, as it should be
    }
  }
});

/**
 * Starts the table check, which runs for half a minute, and waits until its page is open in WebKit:
 * a server is left behind only from then on (before it, the run's end took it along). Returns its
 * port and PID.
 */
async function started(): Promise<{ runner: ChildProcess; port: number; pid: number }> {
  const runner = spawn(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', script, 'table'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let out = '';
  const served = await new Promise<RegExpExecArray>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no server line: ${out}`)), 60_000);
    runner.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const found = /served on port (\d+) by pid (\d+)/.exec(out);
      if (found && out.includes('opened in WebKit')) {
        clearTimeout(timer);
        resolve(found);
      }
    });
    runner.once('exit', () => reject(new Error(`the run ended first: ${out}`)));
  });
  const pid = Number(served[2]);
  left.push(pid);
  return { runner, port: Number(served[1]), pid };
}

const exited = (runner: ChildProcess) =>
  new Promise<number | null>((resolve) => {
    if (runner.exitCode !== null) resolve(runner.exitCode);
    else runner.once('exit', (code) => resolve(code));
  });

/** Waits up to `ms` for the server to be gone: its PID and its port. */
async function gone(pid: number, port: number, ms = 5000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!alive(pid) && !(await answers(port))) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

// CI's check job installs no WebKit: a test that runs where it is missing says so, by its name and
// in the run's output. It writes to stderr itself, since Vitest's default reporter prints no console
// output of a passing test or of a skipped file (#2219).
const why =
  'Playwright’s WebKit is not installed here: the interrupt tests are skipped ' +
  '(`pnpm exec playwright install webkit` in apps/desktop/journeys runs them)';
// Where WebKit is there it is skipped, and its name says it is the notice, not a check (#2195).
it.skipIf(installed)(`notice, where WebKit is missing: ${why}`, () => {
  process.stderr.write(`webkit-checks.node.test.ts: ${why}\n`);
  expect(installed).toBe(false);
});

describe.skipIf(!installed)('pnpm checks, interrupted', () => {
  it('stops the check’s server on a Ctrl-C, and exits 130', async () => {
    const { runner, port, pid } = await started();
    expect(alive(pid)).toBe(true);
    runner.kill('SIGINT');
    expect(await exited(runner)).toBe(130);
    expect(await gone(pid, port), `vite ${pid} on port ${port}`).toBe(true);
  }, 90_000);

  it('stops it on two Ctrl-Cs too, and on a SIGTERM', async () => {
    const first = await started();
    first.runner.kill('SIGINT');
    first.runner.kill('SIGINT');
    expect(await exited(first.runner)).toBe(130);
    expect(await gone(first.pid, first.port), `vite ${first.pid}`).toBe(true);

    const second = await started();
    second.runner.kill('SIGTERM');
    expect(await exited(second.runner)).toBe(143);
    expect(await gone(second.pid, second.port), `vite ${second.pid}`).toBe(true);
  }, 180_000);
});
