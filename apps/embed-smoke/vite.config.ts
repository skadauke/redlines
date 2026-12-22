import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The embed as a host would bundle it: one entry, minified as an app's build minifies it (#2236).
// Not `build.lib`: for ES output, library mode keeps the line breaks and the indentation, which
// counted 77 KB gzipped that no host ships. Fonts and language grammars are loaded on demand and
// stay out of the measurement.
export default defineConfig({
  build: {
    minify: true,
    emptyOutDir: true,
    // One file is the point: the whole core, measured as one download.
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: resolve(import.meta.dirname, 'src/entry.ts'),
      // An entry that is a module: its exports stay, as a library's do.
      preserveEntrySignatures: 'exports-only',
      // Deliberate: fonts and language grammars load on demand, so they stay out of the budget.
      external: [
        /\.(woff2?|ttf|otf)$/,
        /^@codemirror\/lang-(?!markdown$)/,
        /^@codemirror\/legacy-modes/,
      ],
      output: { entryFileNames: 'embed.js' },
    },
  },
});
