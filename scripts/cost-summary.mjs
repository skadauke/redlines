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

/**
 * The report's readings, and how many of its lines were skipped: a line cut short (a run stopped
 * in the middle of a write), a reading or bound that isn't a finite number (`toBeLessThan(
 * Infinity)` is written as `null`), or a line without its file, test or verdict. The summary says how many it skipped; it never fails for them,
 * since it would turn a green run red.
 * @param {string} text @returns {{ readings: Reading[], skipped: number }}
 */
export function parseReport(text) {
  /** @type {Reading[]} */
  const readings = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      /** @type {unknown} */
      const parsed = JSON.parse(line);
      const r = /** @type {Partial<Reading>} */ (parsed ?? {});
      if (
        Number.isFinite(r.reading) &&
        Number.isFinite(r.bound) &&
        typeof r.file === 'string' &&
        typeof r.test === 'string' &&
        typeof r.pass === 'boolean'
      ) {
        readings.push(/** @type {Reading} */ (r));
      } else skipped++;
    } catch {
      skipped++;
    }
  }
  return { readings, skipped };
}

/** @param {string} text @returns {Reading[]} */
export const parseReadings = (text) => parseReport(text).readings;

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
 * The summary: a line of counts, then a table of each test's closest reading: the measurements,
 * the closest to its bound first, and then the counts, which no runner's load moves (one at 100%
 * is at its bound, exactly). A test that measured within 85% of a bound, and passed, is a warning
 * too. A miss heads its table.
 * @param {Reading[]} readings @param {string} root the paths are shown from here
 * @param {number} [skipped] the report's lines that weren't readings (`parseReport`)
 * @returns {{ markdown: string, warnings: string[] }}
 */
export function summaryOf(readings, root, skipped = 0) {
  const rows = closestOf(readings).sort(
    (a, b) => Number(a.pass) - Number(b.pass) || shareOf(b) - shareOf(a),
  );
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
    ...(skipped
      ? [
          '',
          `${skipped} ${skipped === 1 ? 'line' : 'lines'} of the report skipped: cut short, ` +
            'a reading or bound that is not a finite number, or a file, test or verdict missing.',
        ]
      : []),
  ];
  const table = (/** @type {string} */ title, /** @type {typeof rows} */ some) =>
    some.length
      ? [
          '',
          `### ${title}`,
          '',
          '| Share of the bound | Reading | Bound | Readings | Test | File |',
          '| ---: | ---: | ---: | ---: | --- | --- |',
          ...some.map(
            (r) =>
              `| ${r.pass ? '' : '**over** '}${Math.round(shareOf(r) * 100)}% | ` +
              `${number(r.reading)} | ${r.op === '<' ? '<' : '≤'} ${number(r.bound)} | ` +
              `${r.count} | ${cell(r.test)} | ${cell(where(r))} |`,
          ),
        ]
      : [];
  lines.push(
    ...table('Measurements', rows.filter(measured)),
    ...table(
      'Counts, which no load moves',
      rows.filter((r) => !measured(r)),
    ),
  );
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

/**
 * The report at `file`, as `parseReport` reads it. A report that isn't there is no readings (no
 * timing test ran), and one that can't be read (a folder, say) is said so in a note: the summary
 * never fails, since it would turn a green run red.
 * @param {string} file @returns {{ readings: Reading[], skipped: number, note: string }}
 */
export function readReport(file) {
  if (!existsSync(file)) return { readings: [], skipped: 0, note: '' };
  try {
    return { ...parseReport(readFileSync(file, 'utf8')), note: '' };
  } catch (error) {
    const code = /** @type {{ code?: unknown }} */ (error).code;
    return {
      readings: [],
      skipped: 0,
      note: `The report could not be read (${typeof code === 'string' ? code : 'unknown error'}).\n`,
    };
  }
}

/** @param {string[]} argv */
function main(argv) {
  const file = argv[0];
  if (!file) {
    process.stderr.write('usage: node scripts/cost-summary.mjs <readings.jsonl>\n');
    return 2;
  }
  const { readings, skipped, note } = readReport(file);
  const { markdown, warnings } = summaryOf(readings, process.cwd(), skipped);
  process.stdout.write(markdown + (note ? `\n${note}` : ''));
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
