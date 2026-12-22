// What `pnpm checks` (scripts/webkit-checks.ts) runs and how it judges it: the WebKit checks that
// a plain page can run, the rows known to be red, and the verdict read from a check's console
// lines. The script starts the servers and the browser; this file only reads lines, so it is
// tested in Node (webkit-checks.test.ts).

/** A check page: `VITE_<env>_CHECK=1 pnpm dev` runs it and it logs `<prefix> …` lines. */
export interface Check {
  /** The name on the command line and in the output: `block`, `table`… */
  readonly name: string;
  /** The variable that starts it in the page, set to `1` for `vite`. */
  readonly env: string;
  /** What starts each of its console lines. */
  readonly prefix: string;
}

const check = (name: string): Check => ({
  name,
  env: `VITE_${name.toUpperCase()}_CHECK`,
  prefix: `${name.toUpperCase()}-CHECK`,
});

/** The checks run here, in this order. */
export const CHECKS: readonly Check[] = [
  'block',
  'table',
  'struck',
  'palette',
  'simple',
  'print',
].map(check);

/** The checks that a plain page in a browser can't run, and why: the output names them. */
export const NOT_RUN_HERE: Readonly<Record<string, string>> = {
  VITE_ZOOM_CHECK: 'the window zoom needs the app: `VITE_ZOOM_CHECK=1 pnpm tauri dev`',
};

/**
 * Rows known to be red, by check and row, each with its issue. A known-red row is reported and
 * doesn't fail the run; a known-red row that passes, or that the check no longer has, fails it, so
 * that the list is cut when the issue is fixed.
 */
export const KNOWN_RED: Readonly<Record<string, Readonly<Record<string, string>>>> = {};

/** One console line of a check, read. */
export type Line =
  | { readonly kind: 'pass'; readonly row: string }
  | { readonly kind: 'fail'; readonly row: string; readonly detail: string }
  | { readonly kind: 'done'; readonly passed: number; readonly failed: number }
  | { readonly kind: 'other'; readonly text: string };

/** Reads one console line of the check with `prefix`, or `undefined` for a line not its own. */
export function readLine(prefix: string, text: string): Line | undefined {
  if (!text.startsWith(`${prefix} `)) return undefined;
  const rest = text.slice(prefix.length + 1);
  const done = /^done (\d+) passed, (\d+) failed$/.exec(rest);
  if (done) return { kind: 'done', passed: Number(done[1]), failed: Number(done[2]) };
  const pass = /^(\S+) pass$/.exec(rest);
  if (pass) return { kind: 'pass', row: pass[1] ?? '' };
  const fail = /^(\S+) FAIL(?: (.*))?$/s.exec(rest);
  if (fail) return { kind: 'fail', row: fail[1] ?? '', detail: fail[2] ?? '' };
  return { kind: 'other', text: rest };
}

/** What one check's run came to. */
export interface Outcome {
  readonly check: string;
  /** The `done` line's numbers, or `undefined` when it never came (a crash, the time limit). */
  readonly done: { readonly passed: number; readonly failed: number } | undefined;
  /** The red rows that aren't known, with the start of their detail. */
  readonly red: readonly { readonly row: string; readonly detail: string }[];
  /** The known-red rows that were red, with their issue. */
  readonly knownRed: readonly { readonly row: string; readonly issue: string }[];
  /** The known-red rows that passed or that the check no longer has: each fails the run. */
  readonly stale: readonly {
    readonly row: string;
    readonly issue: string;
    readonly seen: string;
  }[];
  /** Failed rows the `done` line counts and no FAIL line named (PRINT reports only a total). */
  readonly unnamed: number;
  /** Why the run failed, if it did. */
  readonly failures: readonly string[];
}

/** Judges one check from its lines, read in order. */
export function judge(
  check: string,
  lines: readonly Line[],
  redRows: Readonly<Record<string, Readonly<Record<string, string>>>> = KNOWN_RED,
): Outcome {
  const known = redRows[check] ?? {};
  const passed = new Set<string>();
  const failed = new Map<string, string>();
  let done: Outcome['done'];
  for (const line of lines) {
    if (line.kind === 'pass') passed.add(line.row);
    else if (line.kind === 'fail') failed.set(line.row, line.detail);
    else if (line.kind === 'done') done = { passed: line.passed, failed: line.failed };
  }
  const red = [...failed]
    .filter(([row]) => !(row in known))
    .map(([row, detail]) => ({ row, detail }));
  const knownRed = Object.entries(known)
    .filter(([row]) => failed.has(row))
    .map(([row, issue]) => ({ row, issue }));
  // Without a done line the check stopped short, and a row it never reached says nothing.
  const stale = done
    ? Object.entries(known)
        .filter(([row]) => !failed.has(row))
        .map(([row, issue]) => ({ row, issue, seen: passed.has(row) ? 'passed' : 'not run' }))
    : [];
  const unnamed = done ? Math.max(0, done.failed - failed.size) : 0;
  const failures: string[] = [];
  if (!done) failures.push('no done line');
  if (red.length) failures.push(`${red.length} red row${red.length === 1 ? '' : 's'}`);
  if (unnamed) failures.push(`${unnamed} failed row${unnamed === 1 ? '' : 's'} with no name`);
  if (stale.length) {
    failures.push(`${stale.length} known-red row${stale.length === 1 ? '' : 's'} not red`);
  }
  return { check, done, red, knownRed, stale, unnamed, failures };
}

/** The most of a red row's detail printed: a row that reports a whole document can't fill the log. */
export const DETAIL_MAX = 2000;

/** A red row's detail, whole up to `max` characters, and past it its start and how much is left. */
export function capped(detail: string, max = DETAIL_MAX): string {
  if (detail.length <= max) return detail;
  return `${detail.slice(0, max)}… (${detail.length - max} more characters)`;
}
