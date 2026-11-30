# The Quick Look preview

Space on a Markdown file in Finder, Mail, Spotlight or the Open dialog shows the file as the Clean
view draws it: every change accepted, in the Default theme, under one line that says what is
waiting in it (design §10). R Markdown and Quarto files too, where no other app declares those
extensions as its own type, and a `.qmd` file whose type another app declares, when the extension
lists that type ([docs/releasing.md](../../../docs/releasing.md#quick-look-and-qmd)). This folder is
that preview: the renderer, and the
Swift extension that hosts it. The app builds it as part of `pnpm build`
(`apps/desktop/scripts/build-quicklook`), and carries it as
`Redlines.app/Contents/PlugIns/RedlinesPreview.appex`. It carries a second extension beside it,
`RedlinesThumbnail.appex`, which draws the page's first blocks as the thumbnail of the file in Finder
(`swift/thumbnail`, `ThumbnailPage.swift`, `src/thumbnail.ts`).

## The renderer (`src/`)

TypeScript that runs in JavaScriptCore, with the language and nothing else: no Node, no browser and
no `console`. `rolldown.config.mjs` bundles it into `build/preview.js`, one script that defines
`redlinesPreview(text, name, cut, images)` and returns the page, and `redlinesImages(text, cut)`, which
lists the images that the page would draw (the paths of the local ones, and the whole addresses of
the pictures that the document embeds as base64), so that the extension can load or decode them and
give them back as `images`.

- `render.ts`: the file with every change accepted (`newestView` of `@redlines/format`), its front
  matter taken off and shown plainly, the first 300,000 characters of the rest drawn, under the line
  of `summary.ts`.
- `markdown.ts`: micromark with GitHub's extensions. HTML comments (the markers, and any note an
  author left) are not shown, an image is its alt text unless the extension loaded its file
  (`<img src="cid:…">`, which Quick Look answers from the attachments of its reply; the same for
  a picture embedded as base64, `data-pictures.ts`), the options of
  an R Markdown or Quarto chunk are kept as a line over its code, a Quarto callout (`::: {.callout-note}`, `divs.ts`) is a quiet labelled box and any other div its text, and a table sits in a box that
  scrolls. Raw HTML draws as GitHub draws it (`src/html.ts`, over the list in `@redlines/format`): its allowed elements and a few attributes, rebuilt from tokens and never passed through, GFM's nine escaped tags as text, a chip for what GitHub drops and nothing shows, no script, no style and no load. `<details>` is WebKit's own: closed unless the file says `open`, and a click opens it without script.
- `data-pictures.ts`: the pictures that a document embeds as base64 (`![](data:image/png;base64,…)`,
  #1622). micromark writes no address for a `data:` image, so each picture's whole address is marked
  before it reads the text and the marks are taken out of its HTML, which keeps the address of an
  image, drops that of a link, and leaves the text of code as it was.
- `summary.ts`: what waits in a file: the changes, counted as suggestions as the review bar counts
  them, and the open comment threads, and who made them.
- `theme.ts`, `fonts.ts`, `document.css`, `page.ts`: the page. The theme's tokens are read from
  `plugins/themes/src/tokens.css`, light and dark, and the fonts (Carlito and Cousine, Latin) are
  inside it as data URLs. The page has no script, and a Content-Security-Policy that loads nothing
  but the images the extension attached (`img-src cid:`).

`fixtures/` holds the files that the tests and `build-quicklook --check` render.

## The extension (`swift/`)

- `extension/PreviewProvider.swift`: a `QLPreviewProvider`. It reads the file it is asked to
  preview (the first 4 MB), runs the renderer, and answers with HTML. If the renderer fails it shows
  the file's text instead.
- `PreviewRenderer.swift`: runs `preview.js` in a `JSContext`. The extension and the test command
  line share it.
- `harness/main.swift`: `preview-render`, the test command line. `build/preview-render preview.js
  file.md` prints the page, and how long it took.
- `PreviewImages.swift`: loads the local images a document links to, by the app's own rule: inside
  the document's project (its repository, or its own folder; and only its own folder when the
  project is too broad: the home folder, one above it, the disk's root), no hidden file or folder,
  no link out of the project, the name and the first bytes both saying it is an image; and decodes
  the pictures that it embeds as base64, from its own text, with no file read, held to the same
  rule for its bytes and the same limits (40 images, 16 MB each, 48 MB in all); shared with
  the harness (`--images`, `--list-images`, `--too-broad`).
- `RedlinesPreview.entitlements`: the sandbox, JavaScriptCore's compiler and a read-only exception
  for files, which the images need. Nothing else: no network.

`scripts/build-quicklook` writes the extension's Info.plist (its types are Markdown's two, Quarto's
type for `.qmd` and the other types that can take it, the dynamic type of `.rmd`, and any that the
release's `QUICK_LOOK_EXTRA_TYPES` names), compiles it with `swiftc` for both architectures, and
signs it.
How it is signed, checked and tried on a Mac is in [docs/releasing.md](../../../docs/releasing.md#the-quick-look-extension).

## Tests

`pnpm test` runs the renderer's tests in Node (`src/*.test.ts`), and one that builds the bundle and
runs it in a context with nothing but the language, as the extension does. `scripts/build-quicklook
--check`, on a Mac, runs it in the system's JavaScriptCore too.
