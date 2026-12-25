// Bundles the command line's logic into scripts for the native `redlines` program, which runs them
// in QuickJS (apps/desktop/redlines). `scripts/build-redlines` in apps/desktop runs this.
// `redlines.js` is every command; `word.js` is `@redlines/word`, which the program evaluates only
// for `import-docx` and `export-docx`.

import { defineConfig } from 'rolldown';

// Neither Node nor a browser: QuickJS, with only what the program defines.
const platform = 'neutral';

/**
 * The minifier writes the character U+0000 of a string or a template as the raw byte, when it
 * inlines a constant such as `'\u0000'` into a template (format-apart.ts's `SHOWN`). The program
 * evaluates a script by its length and takes any byte (src/engine.rs), but a raw NUL is a trap for
 * every other reader of the file: it is written here as `\u0000`, which means the same character
 * in a string, a template or a regular expression, and nothing in a comment.
 * `check-bundle.ts` fails on a raw NUL in what is written.
 * @type {import('rolldown').Plugin}
 */
const escapeNul = {
  name: 'escape-nul',
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type === 'chunk') chunk.code = chunk.code.replaceAll('\0', '\\u0000');
    }
  },
};

export default defineConfig([
  {
    input: 'src/quickjs-entry.ts',
    platform,
    plugins: [escapeNul],
    output: {
      file: '../../apps/desktop/redlines/bundle/redlines.js',
      format: 'iife',
      minify: true,
    },
  },
  {
    input: 'src/quickjs-word.ts',
    platform,
    plugins: [escapeNul],
    output: { file: '../../apps/desktop/redlines/bundle/word.js', format: 'iife', minify: true },
  },
]);
