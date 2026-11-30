// TRIAL (#1603): what citeproc-js adds to a bundle. Bundles `src/citeproc.ts` (citeproc-js and the
// small converter) minified with rolldown, and reports its size raw and gzipped, as the website
// embed's budget counts (`apps/website-embed/size-budget.json`). Run from the repository root:
//   node packages/citations/trial/measure.mjs
// The CSL styles and the locale are data, counted apart: they load when a style is asked for.

import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const require = createRequire(here('../../../apps/desktop/quicklook/package.json'));
const { rolldown } = require('rolldown');

const bundle = await rolldown({
  input: here('../src/citeproc.ts'),
  platform: 'browser',
  logLevel: 'silent',
});
const { output } = await bundle.generate({ format: 'esm', minify: true });
const code = output[0].code;
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(
  `citeproc-js and the converter: ${kb(code.length)} minified, ${kb(gzipSync(code).length)} gzipped`,
);
for (const file of ['chicago-author-date.csl', 'apa.csl', 'ieee.csl', 'locales-en-US.xml']) {
  const text = readFileSync(here(`./csl/${file}`));
  console.log(`${file}: ${kb(text.length)}, ${kb(gzipSync(text).length)} gzipped`);
}
