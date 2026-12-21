# What the website embed is made of

Status: December 2026, for [#315](https://github.com/skadauke/redlines/issues/315). The website's
demos are the real editor, bundled by `apps/website-embed` into one JavaScript file. This note is
the map the issue asks for first: what is in that file, module by module, what brings each part
in, and what each way of making it smaller would save. It decides nothing but the first cut, which
the issue names as the cheapest.

## How it was measured

`pnpm --filter @redlines/website-embed size-report` builds the bundle with a source map and reads
from the map which source file each stretch of the minified text came from
(`apps/website-embed/src/size-map.ts`). Two numbers per module:

- **minified**: its bytes in the bundle;
- **gzipped**: what the gzipped bundle loses when those bytes are taken out of it, which is what
  leaving the module out would save. Gzip has no size "of a part", so this is the honest number
  for a decision. The minified rows add up to the bundle exactly; the gzipped rows to a little
  less than it (0.1% at this commit, within 0.2% in every run so far), since what two modules
  share in the compressor's window is counted for neither.

Two limits of the method. A mapping holds until the next one on its line, so code the minifier
inlined into a neighbor or merged with it is counted as the neighbor's. And a gzipped number is
what deleting the bytes saves, which is the saving of a real cut only when nothing else changes
with it; the one cut that was built is the check: the grammars' rows said 65.7 KB, and the bundle
built without them is 66.0 KB smaller.

KB are 1,024 bytes, as in `check-size.ts`. Everything here is `epic/1899` at `9b2765cbd` (build 24
and the docs after it): **2,119.4 KB minified, 695.5 KB gzipped** (712,202 bytes, the number
`size-budget.json` was set to), with 2.0 KB of CSS and 104.8 KB of fonts.

When the issue was written, at `5881f16`, the bundle was 1,277 KB minified and 423 KB gzipped. It
has grown by two thirds since, nearly all of it in the editor and the format:

| What | At `5881f16` | Now | Now, gzipped |
| --- | ---: | ---: | ---: |
| `packages/editor` | 248 KB | 632.4 KB | 205.9 KB |
| `packages/format` | 324 KB | 551.1 KB | 182.4 KB |
| CodeMirror and Lezer (`view`, `state`, `@lezer/markdown`, `commands`, `language` and the rest) | 361 KB | 332.0 KB | 105.6 KB |
| Plugins (`review`, `agents` with `agent-tools`, `formatting`) | 108 KB | 239.9 KB | 78.6 KB |
| HTML, JavaScript and CSS grammars, with `@lezer/lr` and `@codemirror/autocomplete`, which only they use | 136 KB | 170.4 KB | 65.7 KB |
| `yaml` | 94 KB | 94.0 KB | 28.9 KB |
| `micromark` and its extensions | none | 65.8 KB | 18.4 KB |
| The bundler's own glue between the modules | | 26.6 KB | 7.5 KB |
| `apps/website-embed` (the demo itself, its two documents, the scripted Claude) | | 6.8 KB | 2.6 KB |

## The modules, and what brings each in

The workspace packages the embed bundles, and what each depends on:

```
website-embed → editor, format, review, agents, formatting, themes, plugin-api
agents        → editor, format, review, agent-tools, plugin-api
review        → editor, format, plugin-api
formatting    → editor, format, plugin-api
agent-tools   → format, plugin-api
editor        → format, citations, word      (the bundler drops both but 0.4 KB of word)
format        → yaml, micromark
```

Every arrow is an import at load: nothing in the bundle is loaded on demand, and `check-size.ts`
refuses a bundle in more than one file.

### `packages/editor` (632.4 KB, 205.9 KB gzipped)

| Folder | Minified | Gzipped | What it is |
| --- | ---: | ---: | --- |
| `preview/` | 164.7 KB | 51.0 KB | The drawing of Markdown. Of it `quarto-*` 66.1 KB (20.5 KB gzipped), `theme.ts` 19.3 KB, images 16.4 KB, `decorations.ts` 14.7 KB, HTML blocks and tags 12.3 KB, math 4.5 KB |
| `blocks/` | 141.9 KB | 42.8 KB | Block editing: Return, Backspace, lists, joins, moves |
| `tracked/` | 113.3 KB | 37.8 KB | Tracked typing, and the drawing of changes |
| `table/` | 74.7 KB | 23.9 KB | The table layer: layout, cells, keys, the mouse |
| files at the top | 65.0 KB | 22.9 KB | `index.ts`, and images (`images.ts`, `image-size.ts`, `image-crop.ts`: 22.6 KB) |
| `clipboard/` | 39.0 KB | 14.9 KB | Paste from HTML, copy as HTML |
| `history/` | 21.2 KB | 6.8 KB | Undo |
| `spelling/`, `likely/` | 12.6 KB | 4.4 KB | The editor's own spelling marks, which the embed never turns on (7.2 KB), and the likely parse that draws a far jump in a long document at once |

`index.ts` imports all of it and hands it to CodeMirror as one list of extensions, so an embed
gets every folder whatever its documents hold. The demos' two documents have no table, picture,
code, math, HTML or Quarto in them.

### `packages/format` (551.1 KB, 182.4 KB gzipped)

| Part | Minified | Gzipped |
| --- | ---: | ---: |
| Formatting (`formatting.ts`, `format-*.ts`, `inline.ts`, `emphasis-orders.ts`, `html-twin.ts`) | 121.1 KB | 41.0 KB |
| Tables (`table-*.ts`, `table.ts`) | 92.4 KB | 29.1 KB |
| `track.ts` | 89.5 KB | 27.7 KB |
| Blocks (`blocks.ts`, `block-*.ts`, moved and deleted blocks, joins, list runs) | 68.0 KB | 22.9 KB |
| Widening (`widen*.ts`) | 29.9 KB | 9.9 KB |
| The ledger (`ledger-*.ts`) | 23.0 KB | 7.9 KB |
| `untracked.ts`, `decide.ts`, `scan.ts`, `edit-support.ts` and the rest | 127.2 KB | about 42 KB |

It is one package that everything imports whole. The bundler already drops the exports nothing
reaches, so splitting it would make the bundle no smaller by itself.

### What comes from npm

- **CodeMirror and Lezer**, 332.0 KB: `@codemirror/view` 166.2 KB, `state` 45.7 KB,
  `@lezer/markdown` 35.5 KB, `@lezer/common` 27.0 KB, `commands` 20.9 KB, `language` 16.0 KB. The
  editor is built on them; nothing to cut.
- **The HTML, JavaScript and CSS grammars**, 170.4 KB (65.7 KB gzipped): `@lezer/javascript` 76.0 KB,
  `@lezer/lr` 26.3 KB, `@lezer/css` 16.8 KB, `@lezer/html` 14.0 KB, `@codemirror/lang-html` 13.6 KB,
  `lang-css` 9.3 KB, `lang-javascript` 6.2 KB, `autocomplete` 8.2 KB. `@codemirror/lang-markdown`
  imports `lang-html` when it loads, to read a document's HTML a second time, and `lang-html`
  brings the other two for `<script>` and `<style>`. See the first cut below.
- **`yaml`**, 94.0 KB (28.9 KB gzipped): only `ledger-read.ts` uses it, to read the ledger at the end
  of a file. The ledger's writer is the format's own.
- **`micromark`**, 65.8 KB (18.4 KB gzipped), new since the issue: the format asks it how CommonMark
  reads a line before it writes one (`anchors.ts`, `emphasis-orders.ts`, `emptied-formats.ts`,
  `oracle.ts`, `own-block-oracle.ts`), and so do the editor's `blocks/read-check.ts` and
  `blocks/script.ts`. It is what keeps a write sound, and stays. (`packages/format/package.json`
  lists it under `devDependencies` though the code needs it to run.)

## The first cut: no second parse of HTML in the embed

The issue's first candidate, built in a pull request of its own (#1937), and true of the embed
when that lands (`no-html.ts` comes with it): the embed's build resolves `@codemirror/lang-html` to
a stand-in that reads nothing (`packages/editor/src/no-html.ts`), and the three grammars,
`@lezer/lr` and nearly all of `autocomplete` leave the bundle: **170.8 KB minified, 66.0 KB
gzipped** (67,547 bytes), to 1,948.6 KB and 629.5 KB.

The issue's condition was "if nothing reads that nested tree". Something does, so the cut is in the
embed alone, and the app keeps the grammars. What reads the second tree, all of it inside a block
of HTML:

1. With Track Changes off, typing the `>` of an opening tag writes its closing tag too, and `</`
   finishes the tag (`lang-html`'s own key). With tracking on it never did.
2. A `-` counts as part of a word there: a double click on `data-id` takes it whole.
3. Return after an opening tag indents the new line by one step more, in Plain.
4. In Plain a comment, a `<?…?>` and a comment in a `<script>` are gray there, and so is a comment
   that starts a block of its own with text after it. Without the tree they are the block's text,
   in ink; a comment in a paragraph is gray as before, and so is every marker.
5. `tracked/smart-typing.ts` keeps the system's own corrections out of a comment (`autocorrects`),
   and finds a comment inside a block of HTML only by the second tree. The embed turns the
   browser's spell check off.

The editor's own drawing and editing of HTML (`preview/html-block.ts`, `html-inline.ts`, the
`<img>` tags of sized pictures) read Markdown's `HTMLBlock` and `HTMLTag` and the text, never the
second tree: 43 places resolve a position to its innermost node, and each walks up to a node
of Markdown's, so none of them answers differently. That was checked by running the 116 test files
of the editor, the plugins and the embeds that hold HTML with the stand-in in place of the
grammar for every one of them: all pass (4,959 tests). The demos' documents hold no HTML, so a visitor meets the differences only
in a block of HTML they type themselves.

## What else could be cut

Not built. Each saving is what the bundle measures without those bytes today; a plugin or a second
file gives back a little of it in glue.

| | Change | Saves, gzipped | What it costs |
| --- | --- | ---: | --- |
| A | **Read the ledger without `yaml`**: a reader for what the format's own writer writes. **Needs a decision first** | 28.9 KB (4.2%) | It is a second reader of the file format's ledger, so it is a change to the format and goes by [`docs/hardening.md`](../hardening.md). A ledger a person or another tool has reformatted (other quotes, flow or block style, anchors) is read today; a small reader that gives up on it turns a readable file into an unreadable ledger, which is a new refusal, against the second property (widen, don't refuse; `refusals.node.test.ts` holds the list of refusals). Two readers that differ on one file also break the fifth (the ledger reads the same in every copy: the app, the command line and the embed). Keeping `yaml` as the reader of last resort avoids the refusal but costs the saving, unless it is loaded on demand, and that needs two things that don't exist: `ledger-read.ts` is synchronous, and every caller of it would have to wait for the load; and the bundle is one file (the second file is option B's work). `docs/research/ids-and-ledger.md` tested YAML in six parser setups; the small reader would need those cases as its tests, and a differential run against `yaml` |
| B | **Load on demand** what the first screen doesn't need: the agents plugin and the scripted Claude until someone asks | 36.3 KB (5.2%) off the first load: `plugins/agents` and `packages/agent-tools` are 35.5 KB of it, the demo's scripted Claude (`apps/website-embed/src/claude.ts`) the rest | `check-size.ts` must allow more than one file and budget the first one; the site must fetch the second before the first click needs it. Asking Claude is the demo's point, so it is fetched on nearly every visit anyway: this moves bytes later, it doesn't remove them |
| C | **The table layer's editing interface into `plugins/tables`** (`packages/editor/src/table`): grips, ghost rows, cell rectangles, keys, the mouse | up to 23.9 KB (3.4%) in an embed without the plugin: the ceiling, the whole folder gone | It is not a clean seam today. The folder is 6,810 lines, with 11,178 lines of tests, and the rest of the editor reaches into it: `index.ts` installs nine of its extensions and exports its model and its writers, and nine more files import it (`tracked/clipboard.ts`, `tracked/break-correction.ts`, `tracked/decorations.ts`, `tracked/intent.ts`, `tracked/rederive-tables.ts`, `images.ts`, `preview/quarto-refs.ts`, `preview/quarto-table-caption.ts`, `spelling/prose.ts`). What those need (the table model, the cells, how a tracked edit in a table is written again) stays in the editor, so less than the ceiling moves, and a study of the seam comes before any move. The format's table rules (29.1 KB) stay too, since a file with a table must read and write right without the plugin. What an embed without the plugin shows for a table is to be decided (its Markdown, or the drawing without the editing), and the embed saves only while its demos need no table editing |
| D | **Quarto's drawing into a plugin** (`preview/quarto-*`: callouts, cross-references, citations, columns, includes) | 20.5 KB (2.9%) | The embed shows `.md` only and would not load it. The app loads it always, so nothing changes there but the seam: 14 files that read the preview's internals today need an API to stand on |
| E | **Paste and copy conversion into the planned `paste` plugin** (`clipboard/`) | 14.9 KB (2.1%) | An embed without it pastes plain text only. Design §6.3 already names the package |
| F | **Pictures on demand**: the editor's eight files with `image` in their name (`images.ts`, `image-size.ts`, `image-crop.ts`, `image-commands.ts`, `image-drop.ts`, `image-sources.ts`, `preview/image.ts`, `preview/image-estimate.ts`) | 14.2 KB (2.0%); 13.1 KB without the commands, the drop and the sources | Sizing and cropping could load at the first picture; drawing one cannot wait. As B, it needs a second file |
| G | **Spelling out of the embed** (`spelling/`) | 2.4 KB (0.3%) | The embed passes no spell checker, and the code comes anyway. An option of `createEditor` that takes the extension, in place of the import, drops it; the app's call must then pass it, and a caller that forgets gets no spelling marks and no error |
| H | **Split `packages/format`** into reading, writing, deciding and tables | none by itself | For review and for tests, not for size: the bundler already drops what nothing imports. It is also where a regression costs most |
| I | **The app without the second parse of HTML** too | none in the embed | One parse fewer at each key in a document with HTML, and typing that is the same with tracking on and off. The five readers above would each need an answer first: the last two want the editor's own reading of a comment inside a block of HTML |

A, C, D and E together are 88 KB gzipped, an eighth of the bundle; with the first cut the embed
would be near 540 KB. The rest of the weight is the editor's and the format's own code for tracked
editing, which is what the demos show.

## The cuts made (#315)

Stephan took B (with F), D and G. First load, the entry, gzipped at level 9 as the budget is, from
652,525 bytes (`epic/1899` at `00d405fce`) to **603,548** with the cuts merged into it (−48,977,
7.5%); the file the demo with an agent fetches, which the first load no longer holds, is 43,175.
The figures per cut below were measured earlier, at `17ed70d55` (648,294 to 600,719, −47,575, and
41,357 for the file): each is the entry with that cut taken out of the finished build and put
back, and differs a little from the table above, which measured each module in the bundle as it
was.

| | Cut | Entry, gzipped | What it costs |
| --- | --- | ---: | --- |
| B | The agent panel (`plugins/agents`, the tools' toolbox, the scripted Claude) is its own file, `src/agent.ts`, which `mountDemo` fetches when the demo has an agent | −40,806 (B, D and G are 47,575 together) | `mountDemo` returns a promise: a demo with an agent is whole when the file has come, so no click reaches a panel that isn't there. The hero's demo has no agent and a visitor who never scrolls to the agent demo never fetches the file (a test holds that); one who does fetches 43,175 bytes more, which is 5,802 fewer than both demos took before in all (646,723 against 652,525). If the file can't be fetched, the demo keeps its fallback, as when the bundle can't load |
| D | What draws Quarto's own syntax (`preview/quarto-*`: references, divs, scripts, headings and captions, citations, includes, outputs) is one module, `preview/quarto-drawing.ts`, which the embed leaves out for a stand-in that installs nothing | −4,292 | None the demos can show: Quarto's syntax is drawn only in `.qmd` and `.Rmd` files, and the demos are `.md`. A test draws a `.md` file full of Quarto syntax with and without the module and finds the same. **It is far less than the 20.5 KB the table above gave**, because that was the whole `quarto-*` folder, and the rest of the editor reads it: `preview/decorations.ts` draws callouts, figures and heading chips from it, `preview/math.ts`, `clipboard/document-*.ts` and `tracked/smart-typing.ts` read its references and citations. Those 14 files need an API to stand on before the rest can go |
| G | The spell check (`spelling/spelling.ts`) is left out for a stand-in with its exports that flags nothing | −2,477 | None: the demos pass no checker and the browser's own is off |
| F | **Not done** | | See below |

**F stayed.** The picture code that is not the editor's drawing of a picture is small: the
commands, the drop and the sources are 1.1 KB, and crop (424 lines) is read by `index.ts` alone. What is
left, `images.ts`, `image-size.ts`, `preview/image.ts` and `preview/image-estimate.ts` (3,000 lines),
is the drawing, and fourteen files reach it, among them the preview's own decorations, reading, HTML
blocks and the Quarto figures (`image-size.ts` by twelve). A picture on demand means the preview
asks a registry for its widget, draws the picture's source until the code has come, and again when
it has, in every one of those places; that is a change to how the editor draws, not a cut of the
embed, and it saves 13.1 KB of a bundle whose demos hold no picture. It wants a seam study of its
own, as C's, before anyone moves a line.

## Not measured

- **Time to compile**, the issue's fourth point: `website`'s `npm run perf` times the hero editor's
  load at 4× CPU throttling (limit 250 ms). It was not run for this note: a busy machine can't
  time it. The cut takes 170.8 KB of JavaScript out of what a phone compiles, 8% of the file.
- **Brotli**: the numbers are gzip, as the budget is.
- **`apps/embed-smoke`**, the core's own budget: it already leaves the grammars out (its build
  marks every `@codemirror/lang-*` but Markdown's as external), so the cut changes nothing there.
