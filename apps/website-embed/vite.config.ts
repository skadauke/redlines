import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The demos' bundle for the website: one hashed ES module, its stylesheet and four fonts, written
// into the site's public folder (git-ignored; CI builds it). An app entry, not `build.lib`, which
// would keep the whitespace and cost about 35 KB gzipped. Nothing is external.
const here = import.meta.dirname;

export default defineConfig({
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
      preserveEntrySignatures: 'strict',
      output: {
        entryFileNames: 'redlines-embed-[hash].js',
        assetFileNames: (asset) =>
          asset.names.some((name) => name.endsWith('.woff2'))
            ? 'fonts/[name]-[hash][extname]'
            : 'redlines-embed-[hash][extname]',
      },
    },
  },
});
