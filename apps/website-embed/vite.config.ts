import { basename, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// The demos' bundle for the website: one hashed ES module for the first load, one more for the agent panel (src/agent.ts, which the
// demo with an agent fetches when it mounts), a stylesheet and four fonts, written
// into the site's public folder (git-ignored; CI builds it). An app entry, not `build.lib`, which
// would keep the whitespace and cost about 35 KB gzipped. Nothing is external.
const here = import.meta.dirname;

/**
 * Editor modules the demos don't run, each left out for a stand-in with the same exports
 * (packages/editor/src/no-*.ts, which say what each does without the original). The editor imports
 * them by relative paths, so a module is found by what its path resolves to.
 *
 * - `spelling/spelling.ts` (2.4 KB gzipped): the demos pass no checker and the browser's own is
 *   off, so the code would run on nothing.
 * - `preview/quarto-drawing.ts`: what draws Quarto's own syntax (references, divs, citations,
 *   includes, outputs). It draws in `.qmd` and `.Rmd` files only, and the demos are `.md`.
 *
 * `no-spelling.test.ts` and `no-quarto-drawing.test.ts` in the editor hold each stand-in to its
 * original's exports and show it draws what the original does.
 */
const editor = resolve(here, '../../packages/editor/src');
const STAND_INS = new Map([
  [resolve(editor, 'spelling/spelling.ts'), resolve(editor, 'no-spelling.ts')],
  [resolve(editor, 'preview/quarto-drawing.ts'), resolve(editor, 'no-quarto-drawing.ts')],
]);
const standIns: Plugin = {
  name: 'redlines-stand-ins',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    // Only a relative source with the name of one of them is looked up.
    const named = [...STAND_INS.keys()].some((file) => file.endsWith(`/${basename(source)}`));
    if (!importer || !source.startsWith('.') || !named) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return (found && STAND_INS.get(found.id)) ?? null;
  },
};

export default defineConfig({
  plugins: [standIns],
  // Every URL the bundle and its stylesheet hold (the fonts) is relative to the file, so one build
  // works under `/` and under a Pages base path.
  base: './',
  resolve: {
    alias: [
      // No HTML, JavaScript or CSS grammar: @codemirror/lang-markdown imports the HTML one at load,
      // to read a document's HTML a second time, and it brings the other two (171 KB minified, 66 KB
      // gzipped). The editor's stand-in reads nothing; packages/editor/src/no-html.ts says what a
      // block of HTML does without the grammar. The demos' documents hold none, and draw the same
      // (src/no-html.test.ts).
      {
        find: /^@codemirror\/lang-html$/,
        replacement: resolve(here, '../../packages/editor/src/no-html.ts'),
      },
    ],
  },
  build: {
    outDir: resolve(here, '../../website/public/embed'),
    emptyOutDir: true,
    target: ['es2022', 'safari16'],
    minify: true,
    manifest: 'manifest.json',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: resolve(here, 'src/index.ts'),
      // The entry may hold what the agent panel's file shares with it, and that file imports it from
      // there: with 'strict' the shared code goes to a third file that the first load fetches after the
      // entry, a round trip later.
      preserveEntrySignatures: 'allow-extension',
      output: {
        entryFileNames: 'redlines-embed-[hash].js',
        chunkFileNames: 'redlines-embed-[name]-[hash].js',
        assetFileNames: (asset) =>
          asset.names.some((name) => name.endsWith('.woff2'))
            ? 'fonts/[name]-[hash][extname]'
            : 'redlines-embed-[hash][extname]',
      },
    },
  },
});
