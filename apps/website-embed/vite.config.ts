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

/**
 * Calls that make a value and do nothing else, so that a module's own `StateField.define(...)`,
 * `EditorView.baseTheme(...)` or `ViewPlugin.fromClass(...)` at its top level goes when nothing the
 * demos run reads it. The bundler can't tell that a call has no side effects, so without this list
 * it keeps every such value, and all the code it names: about 13 KB gzipped, most of it what draws
 * Quarto's syntax (the citations, references, columns and includes, which their facets and readers
 * import) and which draws nothing in a `.md` file. A name stands for its member calls as well
 * (`StateField` for `StateField.define`). `EditorView` is listed member by member, since
 * `EditorView.findFromDOM(dom)?.dispatch(...)` is a call whose effect counts; the calls of it a
 * module of ours or CodeMirror makes are these. Leaving one out costs bytes, never behavior; adding
 * one is a promise the bundler can't check. A name listed whole makes every call rooted at that
 * spelling pure, a local variable's too (a `keymap.forEach(...)` on a local `keymap` would go), and
 * the bundler also matches what a name was imported as. So a new entry needs its definition read,
 * in the version installed, and `src/pure-calls.test.ts` (which holds the versions read, and finds
 * a listed call whose value is thrown away) passing.
 */
export const PURE = [
  'Annotation',
  'Compartment',
  'Decoration',
  'Facet',
  'Prec',
  'StateEffect',
  'StateField',
  'ViewPlugin',
  'keymap',
  'EditorView.announce.of',
  'EditorView.atomicRanges.of',
  'EditorView.baseTheme',
  'EditorView.bidiIsolatedRanges.of',
  'EditorView.blockWrappers.from',
  'EditorView.clipboardInputFilter.of',
  'EditorView.clipboardOutputFilter.of',
  'EditorView.contentAttributes.compute',
  'EditorView.contentAttributes.from',
  'EditorView.contentAttributes.of',
  'EditorView.decorations.compute',
  'EditorView.decorations.from',
  'EditorView.decorations.of',
  'EditorView.domEventHandlers',
  'EditorView.domEventObservers',
  'EditorView.editable.of',
  'EditorView.editorAttributes.compute',
  'EditorView.editorAttributes.from',
  'EditorView.editorAttributes.of',
  'EditorView.exceptionSink.of',
  'EditorView.inputHandler.of',
  'EditorView.mouseSelectionStyle.of',
  'EditorView.outerDecorations.from',
  'EditorView.outerDecorations.of',
  'EditorView.scrollMargins.of',
  'EditorView.styleModule.of',
  'EditorView.theme',
  'EditorView.updateListener.of',
];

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
      treeshake: { manualPureFunctions: PURE },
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
