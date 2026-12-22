// `pnpm checks` in apps/desktop: runs the WebKit checks (src/*-check.ts) headless, one after the
// other, and exits non-zero when any has a red row that isn't known, never printed its done line,
// or has a known-red row that is no longer red (src/webkit-checks.ts). For each check it starts
// `vite` with `VITE_<NAME>_CHECK=1` on a free port of its own, opens the page in Playwright's
// WebKit, waits for the `<NAME>-CHECK done <n> passed, <n> failed` line, and stops its server.
// Names as arguments run only those (`pnpm checks struck palette`). WEBKIT_CHECKS_LIMIT sets each
// check's time limit in seconds (600). Node runs it as it is (`node --experimental-strip-types`).
// A Ctrl-C, SIGTERM or SIGHUP stops the check's server with the run; a SIGKILL can't be caught, and
// leaves it serving: stop it by the PID on the run's `served on port N by pid P` line, with its
// process group (`kill -- -P`).

import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Browser } from '@playwright/test';
import {
  CHECKS,
  NOT_RUN_HERE,
  judge,
  readLine,
  type Check,
  type Line,
  type Outcome,
} from '../src/webkit-checks.ts';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const vite = join(desktop, 'node_modules', '.bin', 'vite');
const limit = Number(process.env['WEBKIT_CHECKS_LIMIT'] ?? 600) * 1000;
/** Ports WebKit refuses to load (its list of unsafe ports). */
const REFUSED = new Set([1719, 1720, 1723]);

const asked = process.argv.slice(2).filter((arg) => arg !== '--');
for (const name of asked) {
  if (!CHECKS.some((check) => check.name === name)) {
    console.error(`no check called "${name}": ${CHECKS.map((check) => check.name).join(', ')}`);
    process.exit(2);
  }
}
const chosen = asked.length ? CHECKS.filter((check) => asked.includes(check.name)) : CHECKS;

/** A port no one listens on, asked of the system, never one WebKit refuses. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, () => {
        const address = server.address();
        server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
      });
    });
    if (port && !REFUSED.has(port)) return port;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until the server answers, or it exits, or a minute goes by. */
async function served(url: string, server: ChildProcess): Promise<boolean> {
  const until = Date.now() + 60_000;
  while (Date.now() < until && server.exitCode === null) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      // not up yet
    }
    await wait(250);
  }
  return false;
}

/** Stops the server this run started, by its process group's id (its own PID). */
async function stop(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.pid === undefined) return;
  const exited = new Promise((resolve) => server.once('exit', resolve));
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    return;
  }
  if (await Promise.race([exited.then(() => true), wait(5000).then(() => false)])) return;
  try {
    process.kill(-server.pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

/** The server of the check that runs now, which an interrupted run stops before it exits. */
let current: ChildProcess | undefined;
let browser: Browser | undefined;
let leaving = false;

/** Stops the current server at once, synchronously: the last thing done on any exit. */
function stopNow(signal: NodeJS.Signals): void {
  const pid = current?.exitCode === null ? current.pid : undefined;
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // already gone
  }
}

/**
 * Leaves the run: stops the current server's process group (it runs in a group of its own, which a
 * Ctrl-C at the terminal doesn't reach) and closes WebKit, then exits with `code`. A second signal
 * while it does that kills the group and exits at once; an error while it does that (a page that
 * the closing browser drops) changes nothing.
 */
async function leave(code: number, why: string, signal = false): Promise<void> {
  if (leaving) {
    if (!signal) return;
    stopNow('SIGKILL');
    process.exit(code);
  }
  leaving = true;
  console.error(`webkit checks: ${why}; stopping`);
  if (current) await stop(current);
  await Promise.race([browser?.close(), wait(3000)]).catch(() => {});
  process.exit(code);
}

process.on('SIGINT', () => void leave(130, 'interrupted', true));
process.on('SIGTERM', () => void leave(143, 'terminated', true));
process.on('SIGHUP', () => void leave(129, 'hung up', true));
process.on('uncaughtException', (error) => void leave(1, `crashed: ${error.stack ?? error}`));
process.on('unhandledRejection', (error) => void leave(1, `crashed: ${String(error)}`));
// Whatever ends the process, the server it started doesn't outlive it.
process.on('exit', () => stopNow('SIGKILL'));

async function run(check: Check, browser: Browser): Promise<Outcome> {
  const port = await freePort();
  const url = `http://localhost:${port}/`;
  const server = spawn(vite, ['--port', String(port), '--strictPort'], {
    cwd: desktop,
    env: { ...process.env, [check.env]: '1' },
    detached: true,
    stdio: 'ignore',
  });
  current = server;
  const lines: Line[] = [];
  const started = Date.now();
  try {
    if (!(await served(url, server))) return judge(check.name, lines);
    console.log(`${check.prefix} served on port ${port} by pid ${server.pid}`);
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    page.on('console', (message) => {
      const line = readLine(check.prefix, message.text());
      if (!line) return;
      lines.push(line);
      if (line.kind === 'done') finish();
    });
    page.on('pageerror', (error) => lines.push({ kind: 'other', text: `page error ${error}` }));
    await page.goto(url);
    console.log(`${check.prefix} opened in WebKit`);
    await Promise.race([finished, wait(limit)]);
    await page.close().catch(() => {});
    return judge(check.name, lines);
  } finally {
    await stop(server);
    current = undefined;
    console.log(
      `${check.prefix} took ${Math.round((Date.now() - started) / 1000)} s on port ${port}`,
    );
  }
}

const short = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}…` : text);

function print(outcome: Outcome): void {
  const prefix = `${outcome.check.toUpperCase()}-CHECK`;
  const counts = outcome.done
    ? `${outcome.done.passed} passed, ${outcome.done.failed} failed`
    : `no done line within ${limit / 1000} s`;
  console.log(`${outcome.failures.length ? 'FAIL' : 'ok  '} ${prefix} ${counts}`);
  for (const { row, detail } of outcome.red) console.log(`       red: ${row} ${short(detail)}`);
  for (const { row, issue } of outcome.knownRed) console.log(`       known red (${issue}): ${row}`);
  for (const { row, issue, seen } of outcome.stale) {
    console.log(`       known red (${issue}) but ${seen}: ${row}; remove it from the list`);
  }
  if (outcome.unnamed) console.log(`       ${outcome.unnamed} failed row(s) the check didn't name`);
}

try {
  browser = await webkit.launch();
} catch (error) {
  console.log(`FAIL WebKit didn't start: ${String(error).split('\n')[0]}`);
  console.log('Install it with `pnpm exec playwright install webkit` in apps/desktop/journeys.');
  process.exit(1);
}
const outcomes: Outcome[] = [];
for (const check of chosen) {
  const outcome = await run(check, browser);
  outcomes.push(outcome);
  print(outcome);
}
// Closing WebKit can hang after a page that was still busy: the exit below ends the run anyway.
await Promise.race([browser.close(), wait(5000)]);

console.log('');
for (const [env, why] of Object.entries(NOT_RUN_HERE)) console.log(`${env}: not run here (${why})`);
const failed = outcomes.filter((outcome) => outcome.failures.length);
console.log(
  failed.length
    ? `checks failed: ${failed.map((outcome) => `${outcome.check} (${outcome.failures.join(', ')})`).join('; ')}`
    : `checks passed: ${outcomes.map((outcome) => outcome.check).join(', ')}`,
);
process.exit(failed.length ? 1 : 0);
