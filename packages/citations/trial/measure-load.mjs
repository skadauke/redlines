// TRIAL (#1603): how long citeproc-js takes to load and to build each style, in WebKit (the engine
// the app draws with) and in Node. Run from the repository root:
//   node packages/citations/trial/measure-load.mjs
// Each style is built three times in a fresh page (first = cold), with the bibliography of
// `refs.bib`, and a citation and the list are printed after each build.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const requireFrom = (file) => createRequire(here(file));
const { rolldown } = requireFrom('../../../apps/desktop/quicklook/package.json')('rolldown');
const { webkit } = requireFrom('../../../apps/desktop/journeys/package.json')('@playwright/test');

const bundle = await rolldown({
  input: here('./browser.ts'),
  platform: 'browser',
  logLevel: 'silent',
});
const { output } = await bundle.generate({ format: 'iife', name: 'Trial', minify: true });
const code = output[0].code;

const styles = {
  'Chicago author-date': readFileSync(here('./csl/chicago-author-date.csl'), 'utf8'),
  'APA 7': readFileSync(here('./csl/apa.csl'), 'utf8'),
  IEEE: readFileSync(here('./csl/ieee.csl'), 'utf8'),
};
const locale = readFileSync(here('./csl/locales-en-US.xml'), 'utf8');
const refs = readFileSync(here('./refs.bib'), 'utf8');

const browser = await webkit.launch();
const page = await browser.newPage();
const started = Date.now();
await page.setContent('<!doctype html><html><body></body></html>');
const loadMs = await page.evaluate((source) => {
  const t = performance.now();
  (0, eval)(source);
  return performance.now() - t;
}, code);
console.log(`WebKit: citeproc-js bundle evaluated in ${loadMs.toFixed(1)} ms`);
for (const [name, style] of Object.entries(styles)) {
  const times = await page.evaluate(
    ([style, locale, refs]) => {
      const bib = Trial.parseBibtex(refs);
      const keys = [...bib.keys()];
      const out = [];
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        const engine = Trial.citeprocEngine(bib, style, locale);
        const built = performance.now() - t;
        const r = performance.now();
        Trial.citeprocBibliography(engine, keys);
        Trial.citeprocCitation(engine, keys.slice(0, 2));
        out.push([built, performance.now() - r]);
      }
      return out;
    },
    [style, locale, refs],
  );
  console.log(
    `WebKit ${name}: ${times
      .map(
        ([built, rendered], i) =>
          `${i === 0 ? 'cold' : 'warm'} build ${built.toFixed(0)} ms + render ${rendered.toFixed(0)} ms`,
      )
      .join('; ')}`,
  );
}
await browser.close();
console.log(`(${Date.now() - started} ms in all)`);
