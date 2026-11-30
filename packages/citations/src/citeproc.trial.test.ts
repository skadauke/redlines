// TRIAL (#1603): citeproc-js on the Test Drive's bibliography in three styles, beside this package's
// own engine. It prints both for the findings (docs/research/citeproc.md) and holds only that
// citeproc-js runs each style and names every work.

import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { parseBibtex } from './bibliography.ts';
import { citeprocBibliography, citeprocCitation, citeprocEngine } from './citeproc.ts';
import { formatReference, makeContext, referenceList } from './index.ts';
import type { StyleName } from './index.ts';

const read = (path: string) => readFileSync(new URL(`../trial/${path}`, import.meta.url), 'utf8');
const bib = parseBibtex(read('refs.bib'));
const keys = [...bib.keys()];
const locale = read('csl/locales-en-US.xml');

const STYLES: [string, string, StyleName][] = [
  ['Chicago author-date', 'csl/chicago-author-date.csl', 'chicago-author-date'],
  ['APA 7', 'csl/apa.csl', 'apa'],
  ['IEEE', 'csl/ieee.csl', 'numeric'],
];

describe('citeproc-js trial', () => {
  for (const [name, file, ours] of STYLES) {
    it(`prints ${name} on the Test Drive's bibliography`, () => {
      const started = performance.now();
      const engine = citeprocEngine(bib, read(file), locale);
      const loaded = performance.now() - started;
      const first = performance.now();
      const list = citeprocBibliography(engine, keys);
      const cite = citeprocCitation(engine, ['knuth1984', 'lamport1994']);
      const rendered = performance.now() - first;
      const ctx = makeContext(bib, ours, keys);
      const own = referenceList(ctx, keys).map(
        (each) =>
          `${each.label ? `[${each.label}] ` : ''}${each.runs.map((run) => run.text).join('')}`,
      );
      void formatReference;
      console.log(
        [
          `--- ${name}: engine built in ${loaded.toFixed(1)} ms, bibliography and a citation in ${rendered.toFixed(1)} ms`,
          `citeproc-js citation: ${cite}`,
          ...list.map((line) => `citeproc-js: ${line}`),
          ...own.map((line) => `ours:        ${line}`),
        ].join('\n'),
      );
      expect(list).toHaveLength(keys.length);
      expect(cite).not.toBe('');
    });
  }
});
