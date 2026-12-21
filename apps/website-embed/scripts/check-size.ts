// Gzips the built bundle (the entry, and the files it fetches later) and its stylesheet, adds up
// its fonts, and fails when one is over size-budget.json. `vite build` writes website/public/embed/ with a manifest. Run through
// `pnpm --filter @redlines/website-embed size`; the site's `npm run embed:check` runs the same
// script. Raising a budget takes a deliberate commit that edits size-budget.json.
//
// On an Epic's integration branch, and on a pull request into one, CI sets REDLINES_SIZE=epic and
// the JavaScript may go past its budget by the file's `jsEpicAllowanceBytes`, with a warning, as
// in apps/embed-smoke/scripts/check-size.ts, which says why. The stylesheet and the fonts keep
// their budgets everywhere.
//
// The bundle is the entry, which the first load fetches, and the files the entry fetches when a
// demo needs them (the agent panel's, which only the 'design' demo loads). `jsGzipBytes` is the
// entry's, `lazyGzipBytes` the others' together: bytes moved there are no cut of the page that
// loads both, which is why each has a budget of its own.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, '../../website/public/embed');

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const budget = JSON.parse(readFileSync(join(root, 'size-budget.json'), 'utf8')) as {
  jsGzipBytes: number;
  lazyGzipBytes: number;
  cssGzipBytes: number;
  fontBytes: number;
  jsEpicAllowanceBytes: number;
};
const epic = process.env.REDLINES_SIZE === 'epic';

const manifestFile = join(out, 'manifest.json');
if (!existsSync(manifestFile))
  fail(`no manifest: expected ${manifestFile}, built by \`vite build\``);
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<
  string,
  { file: string; css?: string[]; isEntry?: boolean; imports?: string[] }
>;
const entry = Object.values(manifest).find((chunk) => chunk.isEntry);
const js = entry?.file;
const css = entry?.css?.[0];
if (!js || !css) fail('the manifest has no entry with a script and a stylesheet');

const scripts = readdirSync(out).filter((name) => name.endsWith('.js'));
if (!scripts.includes(js!)) fail(`the entry ${js} is not in the bundle: ${scripts.join(', ')}`);
const lazy = scripts.filter((name) => name !== js);
// What the entry imports statically is part of the first load: a file it fetches that way is no
// lazy file. Only dynamic imports (the agent panel's) are lazy.
const imported = Object.values(manifest).find((chunk) => chunk.isEntry)?.imports ?? [];
if (imported.length > 0) {
  fail(
    `the first load is split: the entry imports ${imported.join(', ')}. Keep what the entry needs in the entry (preserveEntrySignatures: 'allow-extension' in vite.config.ts), and only dynamic imports in other files.`,
  );
}
const fontFiles = existsSync(join(out, 'fonts')) ? readdirSync(join(out, 'fonts')) : [];
const old = [...readdirSync(out), ...fontFiles].filter((name) => name.endsWith('.woff'));
if (old.length > 0) fail(`a .woff file ships: ${old.join(', ')}; only woff2 is for this bundle`);

const gzipped = (name: string) => gzipSync(readFileSync(join(out, name)), { level: 9 }).length;
const fonts = fontFiles
  .filter((name) => name.endsWith('.woff2'))
  .reduce((sum, name) => sum + statSync(join(out, 'fonts', name)).size, 0);

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
let over = 0;
const check = (label: string, what: string, bytes: number, limit: number, allowance = 0) => {
  const most = limit + (epic ? allowance : 0);
  const onEpic = most > limit ? `, and ${kb(most)} (${most} bytes) on an Epic's branch` : '';
  console.log(
    `${label} ${kb(bytes)} ${what} (${bytes} bytes); budget ${kb(limit)} (${limit} bytes)${onEpic}`,
  );
  if (bytes > most) {
    over++;
    const which = most > limit ? "the budget and the Epic's allowance" : 'budget';
    console.error(
      `Over ${which} by ${kb(bytes - most)} (${bytes - most} bytes). Raise size-budget.json deliberately, or cut.`,
    );
  } else if (bytes > limit) {
    // A GitHub annotation: the run passes, and the pull request shows the warning.
    console.log(
      `::warning title=Website embed size::${label}: ${bytes - limit} bytes over the budget, within the Epic's allowance; the Epic's final sweep sets the budget to what it measures.`,
    );
  }
};
check('js (the entry)', 'gzipped', gzipped(js!), budget.jsGzipBytes, budget.jsEpicAllowanceBytes);
check(
  'js on demand',
  `gzipped, ${lazy.length} ${lazy.length === 1 ? 'file' : 'files'}`,
  lazy.reduce((sum, name) => sum + gzipped(name), 0),
  budget.lazyGzipBytes,
  budget.jsEpicAllowanceBytes,
);
check('css', 'gzipped', gzipped(css!), budget.cssGzipBytes);
check('fonts', 'as served', fonts, budget.fontBytes);
if (over > 0) process.exit(1);
