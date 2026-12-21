// What the bundle's JavaScript is made of: its bytes per module (a workspace package, an npm
// package), largest first. check-size.ts says whether the bundle fits its budget; this says where
// the bytes are, so that a pull request that grows it shows what grew. It fails nothing: what goes
// wrong in a run (a file that can't be read or written, a build with no entry) is said in
// one line and the run ends well, since the budget check after it is what decides. Only a wrong
// option ends it badly, which the size step never passes.
//
//   pnpm --filter @redlines/website-embed size-report
//     --files <module>   that module's files instead (`packages/format`, `@codemirror/view`)
//     --all              every line, not only those of 1 KB and more
//     --json <file>      write the numbers there
//     --against <file>   compare with numbers written before (on main, say, and with the same
//                        options): a column of changes
//
// It builds the bundle again in memory, with a source map (nothing is written, and the bundle the
// site serves has none), and reads from the map which source each stretch of the minified text
// came from (src/size-map.ts). Two numbers per module: its bytes in the minified bundle, and what
// the gzipped bundle loses without them, which is what taking the module out would save. On
// GitHub the table goes to the run's summary as well.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import {
  BUNDLER,
  fileOf,
  moduleOf,
  shares,
  sourceRuns,
  without,
  type SourceMap,
} from '../src/size-map.ts';
import { readNumbers, SMALLER, writeText, type Numbers } from '../src/size-files.ts';

const root = resolve(import.meta.dirname, '..');
const repository = resolve(root, '../..');

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const USAGE =
  'usage: size-report [--files <module>] [--all] [--json <file>] [--against <file>]\n' +
  "  --files <module>   that module's files (packages/format, @codemirror/view)\n" +
  '  --all              every line, not only those of 1 KB and more\n' +
  '  --json <file>      write the numbers there\n' +
  '  --against <file>   compare with numbers written before';
const options: Record<string, string | true> = {};
const args = process.argv.slice(2);
for (let at = 0; at < args.length; at++) {
  const name = args[at] ?? '';
  if (name === '--all') options[name] = true;
  else if (name === '--files' || name === '--json' || name === '--against') {
    options[name] = args[++at] ?? fail(`${name} needs a value\n${USAGE}`);
  } else fail(`${name}: no such option\n${USAGE}`);
}
const text = (name: string) => {
  const value = options[name];
  return typeof value === 'string' ? value : null;
};
const only = text('--files');
const jsonFile = text('--json');
const againstFile = text('--against');

/** Said in one line; the run goes on, or ends, without failing. */
const say = (message: string) => {
  console.error(`size-report: ${message.split('\n')[0] ?? ''}`);
};

// Before the build: what was asked to be compared with.
const read = againstFile ? readNumbers(againstFile) : null;
if (typeof read === 'string') say(`${read}: no comparison`);
const before = typeof read === 'string' ? null : read;

async function report(): Promise<void> {
  const built = await build({
    root,
    logLevel: 'silent',
    build: { write: false, sourcemap: 'hidden' },
  });
  const outputs = (Array.isArray(built) ? built : [built]).flatMap((one) =>
    'output' in one ? one.output : [],
  );
  const chunks = outputs.filter((file) => file.type === 'chunk');
  // The first load is the entry; the files it fetches when a demo needs them (the agent panel's)
  // are told by name and size under the table, and are no part of its modules.
  const chunk = chunks.find((file) => file.isEntry);
  if (!chunk) throw new Error('the build has no entry');
  const later = chunks.filter((file) => file !== chunk);
  const sourceMap = chunk.map;
  if (!sourceMap) throw new Error('the build gave no source map');
  const code = chunk.code;
  // The map's paths are from the folder the bundle is written to.
  const outDir = dirname(resolve(root, '../../website/public/embed', chunk.fileName));
  const map: SourceMap = {
    sources: sourceMap.sources.map((source) =>
      source.includes('\0')
        ? source
        : relative(repository, resolve(outDir, source)).replaceAll('\\', '/'),
    ),
    mappings: sourceMap.mappings,
  };

  // The bundle check-size.ts measured, when `vite build` has written one: the same text, or this
  // table is of another bundle.
  const written = join(outDir, chunk.fileName);
  if (existsSync(written) && readFileSync(written, 'utf8') !== code) {
    throw new Error(
      `${chunk.fileName} is written with other text than this build's: run \`vite build\` again`,
    );
  }

  const gzip = (text: string) => gzipSync(text, { level: 9 }).length;
  const whole = gzip(code);
  const runs = sourceRuns(code, map);
  // With --files, every other module's bytes go under one name, which is then left out; the
  // bundler's own bytes have no file.
  const OTHERS = '\0others';
  const named = only
    ? shares(
        code,
        map,
        (source) => (moduleOf(source) === only ? fileOf(source) : OTHERS),
        runs,
      ).filter((share) => share.name !== OTHERS && (share.name !== BUNDLER || only === BUNDLER))
    : shares(code, map, moduleOf, runs);
  if (named.length === 0) {
    fail(
      `nothing in the bundle is from ${only}: a module is named as the table without --files names it`,
    );
  }

  const numbers: Numbers = { bytes: Buffer.byteLength(code), gzipBytes: whole, lines: {} };
  // Small lines are told apart only with --all: gzipping the bundle again for each takes a while.
  const SMALL = 1024;
  const shown = named.filter((share) => options['--all'] === true || share.bytes >= SMALL);
  const rest = named.filter((share) => !shown.includes(share));
  for (const share of shown) {
    numbers.lines[share.name] = {
      bytes: share.bytes,
      gzipBytes: whole - gzip(without(code, share.runs)),
    };
  }
  if (rest.length > 0) {
    const restRuns = rest.flatMap((share) => share.runs).sort((a, b) => a.start - b.start);
    numbers.lines[SMALLER] = {
      bytes: rest.reduce((sum, share) => sum + share.bytes, 0),
      gzipBytes: whole - gzip(without(code, restRuns)),
    };
  }
  if (jsonFile) {
    const wrote = writeText(jsonFile, `${JSON.stringify(numbers, null, 2)}\n`);
    if (wrote) say(wrote);
  }

  const kb = (n: number) =>
    `${(n / 1024).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB`;
  const change = (now: number, then: number | undefined) => {
    const by = now - (then ?? 0);
    return by === 0 ? '' : `${by > 0 ? '+' : '−'}${Math.abs(by).toLocaleString('en-US')}`;
  };
  const total = only
    ? Object.values(numbers.lines).reduce((sum, line) => sum + line.bytes, 0)
    : numbers.bytes;
  const head = [only ? 'file' : 'module', 'minified', 'share', 'gzipped'];
  if (before) head.push('change, bytes gzipped');
  const rows = Object.entries(numbers.lines).map(([name, line]) => {
    const row = [
      name === SMALLER ? `${rest.length} ${SMALLER}` : name,
      kb(line.bytes),
      `${((line.bytes / total) * 100).toFixed(1)}%`,
      kb(line.gzipBytes),
    ];
    if (before) row.push(change(line.gzipBytes, before.lines[name]?.gzipBytes));
    return row;
  });
  if (before) {
    // What the bundle had before and has no more.
    for (const [name, line] of Object.entries(before.lines)) {
      if (!(name in numbers.lines)) rows.push([name, '', '', '', change(0, line.gzipBytes)]);
    }
  }
  const title = only
    ? `${only} in the website embed: ${kb(total)} minified`
    : `The website embed's first load by module: ${kb(numbers.bytes)} minified, ${kb(whole)} gzipped` +
      (before ? ` (${change(whole, before.gzipBytes) || 'no change in'} bytes gzipped)` : '');
  const onDemand = later.map(
    (file) =>
      `${file.fileName}, loaded when a demo with an agent mounts: ${kb(gzip(file.code))} gzipped.`,
  );
  const note =
    onDemand.map((each) => `${each}\n\n`).join('') +
    'gzipped: what the gzipped bundle loses without the lines of that row, which is what taking ' +
    'it out would save. Those add up to a little less than the bundle, within 0.2%.';

  const widths = head.map((cell, column) =>
    Math.max(cell.length, ...rows.map((row) => row[column]?.length ?? 0)),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, column) =>
        column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0),
      )
      .join('  ');
  console.log(`${title}\n\n${[head, ...rows].map(line).join('\n')}\n\n${note}`);

  // After the table is printed: a summary that can't be written doesn't take it back.
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const cells = (row: string[]) => `| ${row.join(' | ')} |`;
    const rule = cells(head.map((_, column) => (column === 0 ? '---' : '---:')));
    const wrote = writeText(
      summary,
      `### ${title}\n\n${[cells(head), rule, ...rows.map(cells)].join('\n')}\n\n${note}\n`,
      true,
    );
    if (wrote) say(wrote);
  }
}

try {
  await report();
} catch (error) {
  say(`${error instanceof Error ? error.message : String(error)}: no report`);
}
