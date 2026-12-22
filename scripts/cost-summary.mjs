#!/usr/bin/env node
// The timing tests' readings, as a table (#2195): what `scripts/cost-readings.ts` recorded in a
// run (one line of JSON a reading), the closest to its bound first, with each reading's share of
// its bound. CI's timing job writes it to the job's summary on every run, passed or failed, and a
// warning for each reading at NEAR of its bound or more, so that a test creeping toward its bound
// is seen before it fails.
//
//   node scripts/cost-summary.mjs <readings.jsonl>   prints the summary's Markdown
//
// No dependencies: plain Node.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** A reading at this share of its bound or more is warned of. */
export const NEAR = 0.85;

/**
 * @typedef {{ file: string, test: string, reading: number, bound: number, op: '<' | '<=',
 *   pass: boolean }} Reading
 */

/** @param {string} text @returns {Reading[]} */
export function parseReadings(text) {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      /** @type {unknown} */
      const reading = JSON.parse(line);
      return /** @type {Reading} */ (reading);
    });
}

/** A reading's share of its bound; Infinity for a bound of 0 or less that a reading reaches. @param {Reading} r */
export const shareOf = (r) =>
  r.bound > 0 ? r.reading / r.bound : r.reading > r.bound ? Infinity : 0;

/** @param {number} n */
const number = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * Each test's closest reading, with how many it made: a test that compares in a loop is one row.
 * A test that misses any bound is a miss, by its closest reading.
 * @param {Reading[]} readings @returns {(Reading & { count: number })[]}
 */
function closestOf(readings) {
  /** @type {Map<string, Reading & { count: number }>} */
  const tests = new Map();
  for (const r of readings) {
    const key = `${r.file}\n${r.test}`;
    const known = tests.get(key);
    if (!known) tests.set(key, { ...r, count: 1 });
    else {
      const closer = shareOf(r) > shareOf(known) ? r : known;
      tests.set(key, { ...closer, pass: known.pass && r.pass, count: known.count + 1 });
    }
  }
  return [...tests.values()];
}

/**
 * Whether a reading is a measurement, which a busy runner moves, and not a count, which it doesn't:
 * a count at its bound (`≤ 1`, read 1) is exact, not close to failing.
 * @param {Reading} r
 */
const measured = (r) => !Number.isInteger(r.reading);

/**
 * The summary: a line of counts, then a table of each test's closest reading, the closest to its
 * bound first. A test that measured within 85% of a bound, and passed, is a warning too.
 * @param {Reading[]} readings @param {string} root the paths are shown from here
 * @returns {{ markdown: string, warnings: string[] }}
 */
export function summaryOf(readings, root) {
  const rows = closestOf(readings).sort((a, b) => shareOf(b) - shareOf(a));
  const failed = rows.filter((r) => !r.pass).length;
  const near = rows.filter((r) => r.pass && measured(r) && shareOf(r) >= NEAR);
  const where = (/** @type {Reading} */ r) =>
    r.file.startsWith(root) ? path.relative(root, r.file) : r.file;
  const cell = (/** @type {string} */ text) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');
  const lines = [
    '## The timing tests',
    '',
    rows.length
      ? `${readings.length} readings in ${rows.length} tests: ${failed} over a bound, ` +
        `${near.length} measured at ${NEAR * 100}% of it or more.`
      : 'No readings: no timing test ran.',
  ];
  if (rows.length) {
    lines.push(
      '',
      '| Share of the bound | Reading | Bound | Readings | Test | File |',
      '| ---: | ---: | ---: | ---: | --- | --- |',
      ...rows.map(
        (r) =>
          `| ${r.pass ? '' : '**over** '}${Math.round(shareOf(r) * 100)}% | ${number(r.reading)} | ` +
          `${r.op === '<' ? '<' : '≤'} ${number(r.bound)} | ${r.count} | ${cell(r.test)} | ` +
          `${cell(where(r))} |`,
      ),
    );
  }
  const warnings = near.map(
    (r) =>
      `${where(r)}: "${r.test}" read ${number(r.reading)} against ${number(r.bound)}, ` +
      `${Math.round(shareOf(r) * 100)}% of its bound`,
  );
  return { markdown: `${lines.join('\n')}\n`, warnings };
}

/** A workflow command's data, escaped as GitHub reads it. @param {string} text */
export const escaped = (text) =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

/** @param {string[]} argv */
function main(argv) {
  const file = argv[0];
  if (!file) {
    process.stderr.write('usage: node scripts/cost-summary.mjs <readings.jsonl>\n');
    return 2;
  }
  const readings = existsSync(file) ? parseReadings(readFileSync(file, 'utf8')) : [];
  const { markdown, warnings } = summaryOf(readings, process.cwd());
  process.stdout.write(markdown);
  // GitHub reads these from the log as warnings of the job.
  // Not on stdout, which the step sends to the summary; the runner reads both.
  for (const warning of warnings) {
    process.stderr.write(`::warning title=Close to its bound::${escaped(warning)}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main(process.argv.slice(2));
}
