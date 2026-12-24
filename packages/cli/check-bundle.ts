// Fails when the `redlines` program's scripts (apps/desktop/redlines/bundle, written by
// `pnpm --filter redlines bundle`) hold a raw NUL byte. A NUL that the minifier wrote raw once made
// the program refuse its own script, so that no command ran, and only the desktop job, which a
// pull request's run often skips, would have seen it. CI's `static` job runs this on every run.

import { readFileSync } from 'node:fs';

const files = ['redlines.js', 'word.js'].map(
  (name) => new URL(`../../apps/desktop/redlines/bundle/${name}`, import.meta.url),
);
let failed = false;
for (const file of files) {
  const bytes = readFileSync(file);
  for (let at = bytes.indexOf(0); at !== -1; at = bytes.indexOf(0, at + 1)) {
    failed = true;
    const around = bytes.subarray(Math.max(0, at - 80), at + 40).toString('latin1');
    console.error(`${file.pathname}: a raw NUL byte at ${at}: ${JSON.stringify(around)}`);
  }
}
if (failed) process.exit(1);
console.log("The redlines program's scripts hold no raw NUL byte.");
