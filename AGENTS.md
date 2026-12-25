# AGENTS.md

Guide for agents working in this repository.

## What this is

Redlines is a Markdown editor that shows every change (tracked changes and comments stored in the
plain `.md` file). The repo holds the design, the file format, the research behind them, the
website, and early TypeScript packages and a Tauri desktop shell. It is a pnpm workspace. Start
with [README.md](README.md), then [docs/design.md](docs/design.md) (the product and architecture)
and [docs/format.md](docs/format.md) (the file format).

## Layout

| Path                    | What it is                                                                |
| ----------------------- | ------------------------------------------------------------------------- |
| `packages/format`       | `@redlines/format`: types, ids and payload handling for the file format   |
| `packages/citations`    | `@redlines/citations`: a Quarto document's citations, printed from its bibliography (BibTeX or CSL JSON) |
| `packages/spelling`     | `@redlines/spelling`: the spell checker where the system has none: an English Hunspell dictionary, in a worker, loaded when first asked |
| `packages/collab`       | `@redlines/collab`: the session authority for multiuser editing, its hub, window client and transports (live between windows of the app) |
| `packages/editor`       | `@redlines/editor`: the editor core                                       |
| `packages/plugin-api`   | `@redlines/plugin-api`: the API that plugins are written against          |
| `packages/agent-process` | `@redlines/agent-process`: what the agent providers share               |
| `packages/agent-tools`  | `@redlines/agent-tools`: the six MCP tools every agent acts through       |
| `packages/word`         | `@redlines/word`: Word (.docx) export, import and Google Docs' export normalizer; not in the editor bundle |
| `packages/cli`          | `redlines`: the command line for agents (`pnpm -s redlines` in a checkout) |
| `packages/collab-sim`   | `@redlines/collab-sim`: the session simulation harness: seeded live sessions over the real format library, with an oracle (research tooling, not shipped; `REDLINES_FUZZ=<n>` for the larger run, `pnpm --filter @redlines/collab-sim matrix` for the matrix) |
| `apps/desktop`          | `@redlines/desktop`: Tauri app (Vite frontend); Rust in `src-tauri/`      |
| `apps/desktop/redlines` | The `redlines` program in the app: Rust, QuickJS, `packages/cli` bundled  |
| `apps/desktop/quicklook` | `@redlines/quicklook`: the Quick Look preview in the app: the renderer (TypeScript, run in JavaScriptCore) and the Swift extension (`swift/`) |
| `apps/desktop/journeys` | `@redlines/journeys`: Playwright journeys in WebKit against the desktop dev page, screenshot baselines, the look review (not shipped) |
| `apps/embed-smoke`      | `@redlines/embed-smoke`: the smallest embed of the core and review, which holds the core's size, measured minified as a host ships it (not shipped) |
| `apps/website-embed`    | `@redlines/website-embed`: the editor, review and a scripted agent, bundled for the website |
| `plugins/review`        | `@redlines/review`: margin notes, change cards and the review bar         |
| `plugins/agents`        | `@redlines/agents`: the @ picker, the runs a posted mention starts, and Ask |
| `plugins/agent-claude`  | `@redlines/agent-claude`: the Claude provider (`claude -p`)               |
| `plugins/agent-codex`   | `@redlines/agent-codex`: the Codex provider (`codex exec`)                |
| `plugins/agent-acp`     | `@redlines/agent-acp`: Agent Client Protocol agents, and OpenClaw's bridge |
| `plugins/code`          | `@redlines/code`: syntax colors in code blocks                            |
| `plugins/find`          | `@redlines/find`: find and replace                                        |
| `plugins/outline`       | `@redlines/outline`: the outline of the headings, in the left margin      |
| `plugins/themes`        | `@redlines/themes`: the built-in themes, their tokens and the fonts       |
| `plugins/formatting`    | `@redlines/formatting`: format commands, shortcuts, Format and Paragraph  |
| `plugins/tables`        | `@redlines/tables`: the Table menu and its commands, the grips and the +  |
| `plugins/emoji`         | `@redlines/emoji`: emoji shortcodes drawn as emoji, and the list after a colon |
| `plugins/sync`          | `@redlines/sync`: binds the editor to a session (pending edits, intents derived again, remote edits) |
| `plugins/toolbar`       | `@redlines/toolbar`: the toolbar, from the title bar's wrench, on right-click and from the keyboard |
| `plugins/`              | Other first-party plugins, planned (workspace members); see its README    |
| `integrations/`         | Redlines in other tools; the agent skills are written, see its README     |
| `.claude-plugin/`       | This repository as a Claude Code marketplace (`marketplace.json`)         |
| `website/`              | Next.js static site; **not** part of the pnpm workspace, uses npm         |
| `docs/`                 | Design, format spec, research, Word export, images                        |

Workspace members are `packages/*`, `plugins/*`, `apps/*`, `apps/desktop/quicklook` and
`apps/desktop/journeys` (`pnpm-workspace.yaml`). Workspace packages export their TypeScript sources; nothing is compiled
before use.

## Commands

Requires Node >=22 and pnpm 10.28.0 (`packageManager`); `.npmrc` sets `engine-strict`. Run from the
repo root.

- `pnpm install` (CI uses `pnpm install --frozen-lockfile`)
- `pnpm typecheck`: `tsc` at the root, then `pnpm -r typecheck`
- `pnpm lint`: ESLint (`eslint.config.js`)
- `pnpm test`: `vitest run`. The timing tests run only with `REDLINES_COST=check`, since a busy
  machine can't time them. They are every test file that reads `REDLINES_COST`, such as
  `cost.test.ts` and `hidden.test.ts` in `packages/editor/src/blocks`, `cost.test.ts` in
  `packages/editor/src/history` (its comparison with CodeMirror's history; the replay's text is
  checked in every run), `indented-code.test.ts` and `delimiter-cost.test.ts` in
  `packages/format/src`, and `markdown-linear.test.ts` in `plugins/agents/src`. CI's `timing` job
  sets it, on a runner of its own, in the full runs (the schedule's and a dispatch's, which test the
  open Epic's branch every two hours) and in every pull request, which runs those its change
  reaches, all of them in the Epic-to-main one. A push skips them (#1346, #432). Tests are
  `src/**/*.test.ts` files under `apps/*`, `packages/*` and `plugins/*`, and `scripts/*.test.ts` for
  the repository's own scripts, next to the code they test, run in Node. A test that needs a DOM
  starts with a `@vitest-environment happy-dom` comment.
- `pnpm format` / `pnpm format:check`: Prettier
- `node scripts/unused.mjs` lists what nothing uses: source files no entry point reaches, exports
  nothing imports, and dependencies no file of their package names, from the workspace's own
  TypeScript parser (no other tool). The entry points an import graph can't see (pages, bundles,
  configs, scripts, tests) are declared in its `ENTRIES`; add one when you add an entry. It is a
  list to read, not a check: a name can be used where imports don't show it. Rust's dead code is
  clippy's (`-D warnings` denies `dead_code`)
- `pnpm build`: `pnpm -r build` (builds the `redlines` program and the desktop frontend; needs
  Rust)
- **Once in a new worktree, after `pnpm install`: `scripts/build-redlines` in `apps/desktop`.**
  Every `cargo` in `src-tauri` needs the program for its target, which isn't in git, and stops
  without it (`bundle.externalBin`). `pnpm build`, `pnpm tauri dev` and `pnpm tauri build` run the
  script for themselves. It bundles `packages/cli` (`pnpm --filter redlines bundle`, to
  `apps/desktop/redlines/bundle/redlines.js`, and `@redlines/word` apart as `word.js`, which the
  program evaluates only for `import-docx` and `export-docx`), compiles the crate and copies the program to
  `src-tauri/binaries/redlines-<triple>` (Python 3; a triple as its argument, or
  `TAURI_ENV_TARGET_TRIPLE`, picks the target, and `universal-apple-darwin` makes three files)
- Desktop app, in `apps/desktop`: `pnpm dev` serves the frontend on port 1420 for a plain browser
  (it opens `src/sample.md`, signs in as Ada, keeps saves in memory and has a scripted agent in place of
  the agent programs, `src/dev-agents.ts`, which answers an Ask); `pnpm tauri dev` runs the
  app; `pnpm tauri build --bundles app` builds `src-tauri/target/release/bundle/macos/Redlines.app`,
  and then `scripts/make-dmg` (Python 3; `--debug` for the debug build) builds and checks the disk
  image `src-tauri/target/release/bundle/dmg/Redlines_<version>_<arch>.dmg`. The image's background,
  `src-tauri/dmg/background.tiff`, goes into the image as `.background/background.tiff` at the
  volume's root, where every Finder reads it (not into the app); `scripts/make-dmg --background`
  draws it again (the icon circled in red pen, and a line under it,
  from code, at 1x and 2x). Started from a mounted image, the app asks to install itself
  (`src-tauri/src/install.rs`) in a small window of its own (`install.html`, `src/install/`; the
  title is "Install Redlines" for VoiceOver, and neither it nor the window buttons are drawn), and
  takes the copy it installs out of quarantine, so that macOS doesn't translocate it and it can
  update itself; a debug build started with `REDLINES_INSTALL_ANSWER` set to `install`,
  `not-now`, `return`, `escape` or `close` answers in that window for you, for unattended checks;
  `REDLINES_QUIT_ANSWER` takes the same words for the second question, asked when the Redlines to be
  replaced is open (nothing else ever quits it)
- Journeys (`apps/desktop/journeys`, [its README](apps/desktop/journeys/README.md)): Playwright in
  WebKit drives the desktop dev page as a person does (keys, typing in bursts, paste, clicks, drags)
  and takes screenshots; they are how a change gets looked at, not only tested. Once per machine,
  `pnpm --filter @redlines/journeys exec playwright install webkit`. `pnpm journeys` runs them (it
  starts the dev server on `JOURNEYS_PORT`, 1482 unless your lane has its own port; `-g @smoke`, or a
  spec file, picks some; `JOURNEYS_PROJECTS=all` runs the four looks, light and dark at 100% and
  200% text). `j.baseline(name)` compares the window with the approved image in
  `journeys/baselines/` (at most 15 pixels differ; a failed run leaves the picture it got and a
  diff in `test-results/`), and `pnpm journeys:accept <spec file or -g …>` approves changes on
  purpose, only in the journeys it names (`--all` for every one): look at each changed image before
  you commit it. A bug that's still open is `known(issue, …)`: green while it
  stands, red when the fix lands, and `JOURNEYS_EVIDENCE=1` shows its failure. `pnpm journeys:look`
  collects a run's pictures into `journeys/look-review/INDEX.md` for the look review
  ([look-review.md](apps/desktop/journeys/look-review.md): the checklist, and how a lane uses it);
  `apps/desktop/scripts/app-windows` screenshots a built `Redlines.app`'s own windows (it needs
  Screen Recording for the terminal, once). Baselines are drawn by WebKit on macOS, as the app is;
  a journey is a `tests/*.spec.ts` file in the package (not a vitest test). `apps/desktop/two-windows.html` (dev only) is the page twice, side by side, as two tabs of one session: `journeys/tests/tabs.spec.ts` drives it.
- PR screenshots (`gh` can't upload images): `node scripts/pr-screenshots.mjs add <file>...`
  pushes them to the one branch `pr-screenshots`, in a folder named after your branch (or
  `--folder <name>`), and prints the `…/blob/pr-screenshots/<folder>/<file>?raw=true` link for each
  to put in the PR's body. It never touches your working tree and never force-pushes. Make no
  other screenshot branches. `fold` folds old `screenshots/*` branches into it, rewrites the links
  to them in every issue, PR and comment, and deletes them; an open Epic's (`screenshots/e<n>-…`)
  wait for `fold --all` at the Epic's close. `--dry-run` shows what it would do
- Checks in WebKit, which happy-dom can't make: in `apps/desktop`, `VITE_BLOCK_CHECK=1 pnpm dev`
  (block editing), `VITE_TABLE_CHECK=1 pnpm dev` (tables: layout, presses, keys, typing, the
  cost of a keystroke), `VITE_STRUCK_CHECK=1 pnpm dev` (deleted and replaced blocks, the caret
  over them, their bars and cards, in Redlines and its simple look) and `VITE_PALETTE_CHECK=1 pnpm
  dev` (the toolbar's right-click and hints, and Ask's bubble, answered by the
  page's scripted agent) serve the page, and `pnpm tauri dev` runs it in WKWebView; each writes its
  results to the console and ends with a `... done <n> passed, <n> failed` line
  (`src/block-check.ts`, `src/table-check.ts`, `src/struck-check.ts`, `src/palette-check.ts`).
  `VITE_SYNC_CHECK=1` (one document in two windows side by side, joined to one authority, typed
  into through the browser's own input path, `src/sync-check.ts`; `/?sync-check` on a dev page does
  the same, and `journeys/tests/sync.spec.ts` runs it) is the same too. `VITE_SHEET_CHECK=1` (the sheet of every interface element, #1208: the page the journey `journeys/tests/sheet.spec.ts` takes through the states, `src/sheet-check.ts`; `/?sheet-check` on a dev page does the same) is the same. `VITE_SIMPLE_CHECK=1` (the click on a change bar through real layout, `src/simple-check.ts`) is
  the same, and `VITE_ZOOM_CHECK=1` (the column and the rail at every text size, and the window
  zoom, which needs `pnpm tauri dev`; `src/zoom-check.ts`) runs in the app. `VITE_PRINT_CHECK=1`
  (`src/print-check.ts`) shows that the printed page holds the document and no mark (and, in `pnpm tauri dev` with `REDLINES_EXPORT_PDF=<path>`, writes the PDF there with no panel). They read nothing in a
  release build, and are no part of CI. `pnpm checks` in `apps/desktop` runs the six a plain page can (not zoom)
  headless in Playwright's WebKit and fails on a red row; its known-red rows and their issues are in `journeys/src/webkit-checks.ts`, and a row whose issue is fixed comes out of the list (the run fails until it does). A Ctrl-C stops a check's server with the run; after a SIGKILL, stop it by the PID on the run's `served on port N by pid P` line (`kill -- -P`)
- Crashes (`apps/desktop/src-tauri/src/crash.rs`, `src/crash.ts`): errors in the page, the web content
  process ending, Rust panics, the last run's macOS crash report (the app's or the `redlines`
  program's: a report whose header names the app's bundle id, or one of the two by its exact name;
  the report of a `cargo test` binary is neither, whatever its name starts with) and a page that
  stops answering are written to `crash.log` in the app's log folder
  (`~/Library/Logs/md.redlines.editor/crash/`, slow timers in `slow.log`, counted only in a window someone is using: shown, focused, input in the last minute, with a line when a window stops counting and one when it starts again, at most one of each in ten minutes, #2081), and a gray notification
  offers **Report…** (a filled-in GitHub issue with the build, system, trace and the document's
  shape, never its text) and **Reveal Log**; Help has both.
  Builds that aren't releases (no `redlines_release` cfg) also keep `dev.log` there
  (`src-tauri/src/dev_log.rs`, `src/dev-log.ts`): refusals, alerts, errors, agent runs, slow
  keystrokes, and entries in `entries/` beside it: Write to Log… (Help, the sidebar's bug button,
  ⌥⇧⌘L) saves a note, screenshots, the whole document and the window's state, and each refusal and
  "Make edit?" question saves the text around it with its marks (`src/dev-log-context.ts`). A
  refusal is the editor's (`onNotice`) or a command's: a plugin says it through its `refuse` option
  beside `notice`, which `src/dev-log-notices.ts` routes to the same entry; the notice of a widened
  edit is a `note` line, and any other notice an `alert` line, with no entry. A release build keeps
  the refusal and question entries and nothing else of it (#1562: the newest 200, 16 MB, no keys,
  no lines, and no file name, length or hash of the document; `KEEPS_REFUSALS` in `dev_log.rs`,
  `createDevLog` in `src/dev-log.ts`), on the Mac, in `~/Library/Logs/md.redlines.editor/refusals/`
  (`entries/` in it), not in the `dev/` of a test build, whose entries its pruning would delete;
  Report a Problem offers the newest five in a sheet (`src/ui/report-refusals.ts`, which says how
  many fit the link) and puts them in the report only if the person says so (`dev_log_recent` gives
  the page just what a report holds, `src/kept-refusals.ts`, `reportFor` in `src/crash-report.ts`).
  In `pnpm tauri dev`, `__simulateFailure('throw' | 'reject' | 'hang' | 'panic' | 'terminate')` in
  the page's console makes each happen
- Recovery (`apps/desktop/src-tauri/src/recovery.rs`, `src/recovery.ts`): while a document has
  unsaved edits its window keeps a copy of the text in the app's support folder
  (`~/Library/Application Support/md.redlines.editor/recovery/`), never next to the file; saving or
  closing without saving deletes it, and so does a quit that asked about every document. A window
  that opens the document after a crash puts the edits back and says so in a notification
- The Quarto check, in `apps/desktop`: `node scripts/quarto-check.ts` (Node 24; Quarto on the PATH)
  renders a marked-up `.qmd` to HTML, Word and Typst and checks that the newest text comes out
  ([docs/research/quarto-check.md](docs/research/quarto-check.md)). CI runs it in an optional
  workflow (`quarto.yml`: the open Epic's schedule, and pull requests that touch Quarto code)
- Releases: [docs/releasing.md](docs/releasing.md). The app's version is written in one place,
  `apps/desktop/src-tauri/Cargo.toml` (`tauri.conf.json` has none, and takes Cargo's). Every build
  has a build tag, which About Redlines shows and nothing else does: `0.1.0 (1a2b3c4)` for a
  release, `0.1.0-dev (1a2b3c4-20261101.1430)` for any other build, and
  `0.1.0-dev (build 25 · 1a2b3c4-20261101.1430)` for a test build given its number
  (`src-tauri/build.rs`, `src-tauri/src/build_tag.rs`; the release workflow sets
  `REDLINES_RELEASE=1` and `REDLINES_COMMIT`, and `REDLINES_TEST_BUILD` from its `build` input). Only a release build updates itself. The app checks, downloads and installs
  for every window, and no window owns any of it (`src-tauri/src/updates.rs`,
  `src-tauri/src/updates/checks.rs`, with the schedule's timings); a window shows what the app says
  and asks it (`src/updates.ts`, `src/update-link.ts`, `src/update-notifications.ts`), and has none
  of the updater's permissions. The updater's public key is in `tauri.conf.json`
- Rust: in `apps/desktop/src-tauri`, `cargo clippy --all-targets -- -D warnings` and `cargo test`
  (they need Tauri's Linux system libraries, see `ci.yml`, and `scripts/build-redlines` above)
- The `redlines` program: in `apps/desktop/redlines`, the same two commands. Its tests run the real
  program on real files (`tests/commands.rs`), and need the bundle: run `scripts/build-redlines`
  again after changing `packages/cli` or `packages/format`. `src/engine.rs` is the host that
  `packages/cli/src/quickjs-entry.ts` describes (it evaluates a script by its length, so a raw NUL
  can't stop it; `pnpm --filter redlines bundle:check`, in CI's `static` job, still fails on one in
  the bundle), `src/app.rs` asks the running app about a file
  open in it, whose window then takes the edit (#1351; the app's end is
  `src-tauri/src/command_line/documents.rs`), and `redlines mcp --relay <socket>`
  (`src/relay.rs`) is the pipe from an agent to the app, with no JavaScript
- The skill (`integrations/skill/body.md`) is one text, and `scripts/build-skills.ts` makes its copies
  for Claude Code, Codex and OpenClaw (`integrations/*/skills/redlines/SKILL.md`), the Claude Code
  plugin's manifest and `integrations/skill/version.json`: after changing the text, or what differs
  per agent in the script, run `node scripts/build-skills.ts --write` in `apps/desktop` (Node 24)
  and commit what it wrote. `src/skills.node.test.ts` fails when a copy isn't what the source
  makes, or shows a command or option that `redlines` doesn't have, and CI runs for these files
  though they are Markdown. The app embeds the copies (`src-tauri/src/agents/skills.rs`) and
  installs them from Preferences › Agents
- The acknowledgements (About Redlines): `src-tauri/notices/third-party-notices.txt` lists every
  npm package of the page and of the Quick Look renderer and every Rust crate of the app and of the
  `redlines` program, each with its license text, and is written, not edited: after a dependency
  changes, run `node scripts/make-notices.ts --write` in `apps/desktop` (Node 24, and Cargo with the
  crates' sources) and commit it. `--check` is a step of CI's desktop job; the works that are no
  package are written by hand in `src-tauri/notices/other-notices.txt`
- The Quick Look extension (macOS only), in `apps/desktop`: `scripts/build-quicklook` bundles the
  renderer (`apps/desktop/quicklook`, with `rolldown`), compiles the Swift extension for both
  architectures with `swiftc` (no Xcode project), and writes
  `apps/desktop/quicklook/build/RedlinesPreview.appex`, signed ad hoc, or with the identity in
  `APPLE_SIGNING_IDENTITY`. `pnpm build` runs it (on a Mac it needs the Xcode command line tools, and
  on any other system it does nothing), and
  `bundle.macOS.files` in `tauri.conf.json` copies it to `Redlines.app/Contents/PlugIns`; Tauri
  signs the app and its programs but never a plug-in, so the release workflow signs the extension
  first (`--sign-only`). `scripts/build-quicklook --check` also runs the renderer in the system's
  JavaScriptCore, through `preview-render`, on `apps/desktop/quicklook/fixtures`, and reads the
  extension's layout, Info.plist, entitlements and signature. Run it on the dev Mac when you change the
  Quick Look code (CI's `quicklook` job runs it only when dispatched with `-f mac=true`).
  `--check-app <Redlines.app> [--signed]` checks the extension inside a built app. Both read
  `QUICK_LOOK_EXTRA_TYPES`, other apps' types for `.qmd`, which the repository never names
  ([docs/releasing.md](docs/releasing.md#quick-look-and-qmd)): don't print it, and write none of
  its types in a file, a commit or a comment. To see a
  preview, register the app (`lsregister -f -R -trusted`, `pluginkit -a <the .appex>`) and run
  `qlmanage -p file.md`; the steps are in [docs/releasing.md](docs/releasing.md#the-quick-look-extension).
  The renderer's tests are ordinary Vitest tests (`apps/desktop/quicklook/src`).
  The Finder thumbnails are a second extension, `RedlinesThumbnail.appex` (the same script builds,
  signs and checks both, and `--check-app` reads both). What decides the picture Finder draws for a
  `.md` file: Quick Look's thumbnail service asks every registered `com.apple.quicklook.thumbnail`
  extension whose `QLSupportedContentTypes` the file's type conforms to; if one answers, its picture
  is drawn, and the document icon of the default app (`document-types.plist`) is only what is drawn
  when none does. So with Redlines as the default app and no thumbnail extension, Finder shows
  Redlines' document icon, and with it, the page. `qlmanage -t` uses the old generators and never
  asks the extension: to see Finder's picture, ask `QLThumbnailGenerator`, as
  `apps/desktop/scripts/thumbnail-probe.swift` does, and says which extension the system launched
  (docs/releasing.md, "Finder thumbnails": a type the extension lists is asked, and one it doesn't isn't).
- Website: in `website/`, `npm ci`, `npm run embed` (builds the embed first), `npm test`,
  `npm run compare:check`, `npm run icons:check`, `npm run sync-release:check`, `npm run build` and
  `npm run test:e2e` (the browser smoke test of `out/`, in Chromium and WebKit) and `npm run perf`
  (after a build: the hero editor's load at 4× CPU throttling, limit 250 ms)
- The website's embed, from the root: `pnpm --filter @redlines/website-embed build` writes the bundle
  (one hashed JS file for the first load, one more that the demo with an agent fetches when it
  mounts, a stylesheet, four woff2 fonts and Vite's `manifest.json`) to
  `website/public/embed/`, which git ignores; `size` builds it and holds it to
  `apps/website-embed/size-budget.json` (the two JS files, the CSS gzipped, fonts as served; CI runs it as the
  "Website embed size budget" step). Raise the budget deliberately, in a commit of its own, with
  the reason in the file's note. On an Epic's branch, and a pull request into one, CI sets
  `REDLINES_SIZE=epic`, and both checks let the JavaScript go past its budget by the file's Epic
  allowance (48 KB for the website's embed, 56 KB for the core's since #2140), with a warning, so that lanes landing in parallel don't fail it in turn or
  wait for a raise; the pull request from the Epic to main is held to the budgets, which the
  Epic's sweep sets to what the Epic measures. Before the check, `size` prints where the bundle's
  bytes are, per module (`size-report`, `apps/website-embed/scripts/size-report.ts`; it fails
  nothing, and `--files <module>`, `--json <file>` and `--against <file>` say more);
  [docs/research/embed-size.md](docs/research/embed-size.md) is the map of what the bundle is made of.
  `PURE` in `apps/website-embed/vite.config.ts` names the calls the bundler may drop when their
  value is unused: never call one of them for its effect, and re-read their definitions when
  CodeMirror is upgraded (`apps/website-embed/src/pure-calls.test.ts` fails until you do)

## CI (`.github/workflows/`)

- **Epics work on an integration branch** (#773). `epic/<issue>` starts from main; lane PRs target
  it and get the **thin** CI below; one PR from it to main, after the final sweep, gets the full
  CI and merges as a merge commit. **Thin** is `ci.yml` on a pull request (but the one from `epic/*` to main, which is full) and on
  a push to `epic/**`: typecheck, lint, format, `vitest run --changed <base>` plus the rule tests,
  the timing tests the change reaches (a pull request only), and the Rust, Quick Look and journeys jobs only when their paths change (the journeys on a pull
  request by the label, as below; a push runs none). A push that makes a branch has no base, so
  it runs every test. **Full** is a push to main, and the scheduled run.
  **Which branch the scheduled run tests:** a schedule always runs main's copy of `ci.yml`, and its
  `changes` job picks the commit: the repository variable `EPIC_BRANCH` when it is set, else the one
  `epic/*` branch there is (the highest number if several; `epic/collab`, a long-lived branch,
  never), else main. Every job checks out that commit. `deploy-website.yml` and `release.yml` stay on main.
- `ci.yml`: a `changes` job (Ubuntu, no install) lists the files a change touches, against the
  pull request's base or the push's previous commit, and sets flags: `rust` (`apps/desktop/src-tauri`,
  `apps/desktop/redlines`, `packages/cli`, and on main `packages/format`), `quicklook`
  (`apps/desktop/quicklook`, `scripts/build-quicklook`, and on main `packages/format`) and `ui` (the desktop's `src` and `journeys`,
  `plugins`, `packages/editor`, `packages/format`); a change to `.github/workflows/**`, or a diff
  that can't be made, sets all. Then:
  - `check` is the one result of the workspace's checks, which a merge reads: it passes when the
    three jobs beside it passed or were skipped (#1120). `static` always runs typecheck, lint,
    format:check and the two size budgets (with the Epic's allowance on an Epic's branch, the
    pull requests into it, and a dispatch of a branch with an open pull request into it, as above). `tests` **on a pull request** is
    `vitest run --changed <base sha>` split across three runners (`tests (changed 1/3)` to
    `tests (changed 3/3)`, `--shard=<n>/3`, since a change to `packages/format` reaches nearly every
    test and one runner passed its 25 minutes): the tests that import, through any
    chain, a file the PR changed (a package's dependents' among them), and all of them when a
    config, `package.json` or a workflow changes (`forceRerunTriggers` in `vitest.config.ts`), plus, in the first shard, the tests that read the source files to hold every change
    to a rule (refusals, text contrast and sizes, styles, hints, command permissions, the skill, the agent's name). **On main** (and the Epic's pull request to main) it runs every test but the timing tests, split across three runners (`vitest run --shard=<n>/3`). `timing` runs the test files that read `REDLINES_COST` with `REDLINES_COST=check`, on a runner of its own: on a pull request into an Epic, those the change reaches (`--changed`, as `tests` picks them); on the Epic's pull request to main and in the scheduled and dispatched full runs, all of them; on a push, none (#432: 17 full runs read every one at most 0.84 of its bound).
  - `desktop` (Rust: build the `redlines` program and the frontend, clippy with warnings denied,
    `cargo test` for the program and `src-tauri`) runs only when its flag is set; otherwise the job
    is skipped, which counts as passing. `quicklook` (macOS) runs only in a dispatch with
    `-f mac=true`.
  **A full run** (`schedule`, `23 */2 * * *`, or `workflow_dispatch`, started by
  `gh workflow run ci.yml --ref <branch>`) sets every flag, runs every test (the timing tests in
  `timing`, with `REDLINES_COST=check`) and, dispatched with `-f mac=true`, the macOS jobs: `quicklook` and `journeys.yml` (the middle tier). It has a concurrency group of its own and is never
  cancelled; a scheduled one is skipped when a finished full run, scheduled or dispatched (not
  cancelled), already tested main's head, meaning nothing has merged since. The workflow **ignores** changes that touch only `docs/**`, `website/**` or `**/*.md`, but for the
  skill's files, which a test checks. The Epic's final sweep runs everything.
- **Macs are the dev machine's, not CI's.** macOS runners are scarce and slow to start, so CI uses
  one only for a release (`release.yml`, which signs) and when someone dispatches `ci.yml` with
  `-f mac=true`. The journeys and the Quick Look check run on the dev Mac: a lane runs them for what
  it changes, and the Epic's sweep runs them all (`JOURNEYS_PROJECTS=all pnpm journeys`, and
  `apps/desktop/scripts/build-quicklook --check`), with the results in the final PR. The baselines
  are drawn by the dev Mac's WebKit.
- `journeys.yml`: the journeys on a macOS runner, only by hand: a dispatch of it runs every
  journey in all four looks, and `ci.yml` dispatched with `-f mac=true` calls its middle tier
  (every journey in the light look, the smoke journeys in the other three). It skips docs, the website and Markdown, as `ci.yml` does (but for the sample document). Every run uploads
  `journeys-test-results` (screenshots, and the picture got, the approved one and the diff for a
  failed comparison) and `look-review` (the pictures in order, with INDEX.md).
- The `windows` job of `ci.yml` runs `cargo check` on the app and the `redlines` program for
  Windows, when the Rust job runs: what is the Mac's alone, and what is shared, is listed in
  [docs/platforms.md](docs/platforms.md). Code for one system adds its row there.
- The tests that hold the whole tree run on every change (#2195): a test that finds the files it
  holds by listing the repository's folders (every style source, every journey spec, every
  workflow), or reads a file outside its own sources (a Rust file, `docs/format.md`, another
  package's code), starts with a `// @whole-tree` line, and `ci.yml`'s thin runs run every file
  with that line, whatever the change reaches; `whole-tree.yml` runs them for the changes `ci.yml`
  leaves out (docs, the website, Markdown). A test that needn't starts with
  `// @not-whole-tree: <why>`. `scripts/whole-tree.test.ts` fails when a test that lists folders or
  reads outside its sources, by itself or through a file it imports, has neither line. An import
  (`?raw` too) needs no mark, nor a read of a `fixtures/` folder, a change to which reruns every
  test (`forceRerunTriggers`); `ci.yml` runs for the Markdown under `src/` and `fixtures/`.
- The `quicklook` job of `ci.yml` runs on macOS, only in a dispatch with `-f mac=true` and when its
  flag is set: it builds the Quick Look extension and checks it (`scripts/build-quicklook --check`).
  The release build compiles the Swift too, so a break is caught there at the latest.
- `deep.yml`: the depth run (#586): every test file that reads `REDLINES_FUZZ` (or calls
  `fuzzCount`) at a deeper draw count, one job per file on GitHub's runners, since a shared Mac
  can't hold it. Only by hand: `gh workflow run deep.yml --ref <branch>`, with `-f fuzz=300` (the
  default) and `-f suites='path1 path2'`. It needs the file on the default branch, and nothing runs
  it on a push or a pull request.
- `quarto.yml`: the optional Quarto check (`apps/desktop/scripts/quarto-check.ts`, with a pinned
  Quarto, the markdown engine only): on a schedule, of the open Epic branch (main when none is
  open, as `ci.yml`'s schedule does), on pull requests that touch Quarto code, and by hand.
- `website.yml`: builds and checks the embed (its size budget and tests), runs the site's checks,
  builds `website/` (no deploy) with `REQUIRE_EMBED=1` and runs the smoke test, on changes to
  `website/**`, `apps/website-embed/**`, the icon masters, `docs/design.md`, the packages and
  plugins the embed bundles (its workspace dependencies and theirs, which
  `apps/website-embed/src/workflows.test.ts` holds the lists to), the lockfile or the workflow
  itself.
- `website-system-packages.yml`: saves the one shared copy of the browsers' system packages
  (`.github/actions/browser-system-packages`), which `website.yml`'s pull requests restore and
  never save (#2195): on pushes to main and `epic/**` that change Playwright's version or how the
  packages are installed, every Monday for the runner's new image, and by hand.
- `release.yml`: on a published release tagged `v<version>`, builds the universal Mac app, signs,
  notarizes and staples it and its disk image, attaches them with the update and its manifest
  (`latest.json`, written and checked by `apps/desktop/scripts/update-manifest.ts`) to the release,
  then calls `deploy-website.yml`. Manual dispatch on `main` makes a test build, attached to the
  run. Its macOS job runs in the `release` environment, whose secrets (listed at the top of the
  workflow) only `main` and `v*` tags can read. A release fails without any of them, and a test
  build without them says loudly what it lacks. Dependencies are installed and the app compiled
  before any credential is unpacked, and third-party actions are pinned to commits. It checks that
  the `redlines` program in the signed app runs with an empty environment.
- Before a lane starts, `node scripts/pr-overlap.mjs --base epic/<n>` (Node, `gh`, no install;
  #2238) lists each pair of open pull requests against the branch that change the same file: the
  hot files first (where Epic #1899's re-merges conflicted: `design.md`, the export lists,
  `decorations.ts`, `formatting.ts`, `widen.ts`, `main.ts`, and `track.ts` and `edits.ts`), each
  one's branch and draft or ready, and how close their changed lines come (not the diffs' context):
  `overlap` where git's merge conflicts, `near` within three lines, or `apart`. It says how far
  behind the base each one is and whether it conflicts with it now, and marks the pairs whose file
  the base changed since, whose numbers may not line up. `--verify` asks `git merge-tree` of the
  two heads for each pair; `--json` for data; it exits 0 unless `--fail-on-hot` and a hot file is
  changed near or over by two.
- An Epic's final PR closes only what its lane PRs fixed: `node scripts/epic-fixes.mjs <n>` (Node
  24, no install) prints the `Fixes #N` lines for it, one for each issue a PR merged into
  `epic/<n>` closes by GitHub's words (`Fixes`, `Closes`, `Resolves`; "Part of" and "Refs" close
  nothing). It names as problems, and exits 1 for, an issue in the milestone labelled
  `fixed-on-epic` that no lane PR fixes, and a final PR (from `epic/<n>` into main, or
  `--final <pr>`) that closes more or fewer than that. It asks GitHub about every number a closing
  word names, and leaves off the list, and names, one that is a pull request: prose can name one
  (#1534). A closing word right after a negation ("does **not** close #N") closes nothing, and the
  PR that says it is named among the problems, since GitHub would close the issue (#1841). It
  also lists each fixed issue whose newest comment says it isn't done ("still open", "is left",
  "not started"), to read before the merge.
- **An Epic is closed by `node scripts/epic-close.mjs <n>`** (#1858; Node 24, no install), and by
  nothing else: one list of every closing step, each proving itself (GitHub and the dev Mac where a
  script can look, a link to what was seen where a person must judge). It exits 1 while a step
  isn't done, `--json` gives the Epic page its data, and `scripts/epic-close-hourly.sh <n>` runs it
  every hour while the Epic is open. How to prove a step, schedule the run and read the data:
  [docs/epics.md](docs/epics.md).
- `deploy-website.yml`: builds and deploys the site to GitHub Pages. Runs on pushes to `main` that
  touch the site, the embed, the icon masters or the packages the embed bundles; when `release.yml`
  calls it; and by manual dispatch.
- `epic-postmortem.yml`: when an Epic's branch (`epic/<n>`) merges into main, it opens an issue,
  `Postmortem: Epic #<n>`, labelled `process` and `area:ci`, with the Epic's scorecard and the coordinator's
  checklist (what went wrong and why, what went right, the rules and the scorecard's row written
  into the Workflow doc, memory, main still green 24 hours on, the milestone emptied, the backlog swept: every open issue judged against main, the done ones closed with their evidence). The scorecard
  is `scripts/epic-scorecard.mjs` (Node 24, no install; `node scripts/epic-scorecard.mjs <n>
  --previous <m>|auto` prints it from anywhere `gh` is signed in): PRs and pace, CI minutes, the
  failure rate and macOS minutes, send-backs (PRs made drafts again, or labelled `sent-back`: put
  that label on a PR you send back), all of them by the lanes' model (from the commits'
  `Co-Authored-By` lines), the issues review and the deep run filed, the milestone, the open
  issues before and after the Epic (#1856), lead time by each issue's `Size:` line (#1824) and the
  final PR, beside the previous Epic's, and "n/a" where GitHub can't tell. Weekly usage isn't on GitHub,
  so the coordinator fills it in. `gh workflow run epic-postmortem.yml -f epic=<n>` runs it by
  hand, and adds the scorecard as a comment when the issue exists. Every hour, the workflow also
  comments once on each open postmortem whose Epic merged a day ago, with every run on main in
  that day and whether main stayed green (`--main-check`), and ticks the checklist's line when it
  did. **An Epic isn't done until its postmortem issue is closed.**

`.syrus.yml` mirrors the `check` job and the jobs it gathers as graders (the full test run).

## Conventions

- TypeScript is strict: `tsconfig.base.json` sets `strict`, `noUncheckedIndexedAccess`,
  `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`, `isolatedModules` and
  `erasableSyntaxOnly` (no enums, namespaces or parameter properties), and `noEmit`. Use `import
  type` for type-only imports.
- The desktop app is checked as two programs, so that Node's types reach only the code that runs in
  Node: `tsconfig.app.json` (the page's types, no Node) and `tsconfig.node.json` (Node's types, for
  `vite.config.ts`, the release scripts in `scripts/*.ts`, which Node runs as they are, and the
  tests that read real files or run the command line). A test that
  needs Node's types is named `*.node.test.ts`, as `watch.node.test.ts` is. The desktop
  `tsconfig.json` only refers to the two, so `tsc --noEmit` run by hand in `apps/desktop` checks
  nothing: use `pnpm typecheck`.
- Prettier (`.prettierrc.json`): print width 100, single quotes. It skips `*.md`, `docs/`,
  `website/`, lockfiles and generated Tauri files (`.prettierignore`).
- `.editorconfig`: UTF-8, LF, 2-space indent (4 for `*.rs`), final newline, trimmed trailing
  whitespace (except in Markdown).
- The app's own commands are permissions: `build.rs` lists every command `generate_handler!`
  registers (`src-tauri/src/lib.rs`), and a window calls only those its capability file
  (`src-tauri/capabilities/`) grants as `allow-<command-with-dashes>`. A new command is added to
  both lists and granted to the windows whose code calls it; `src/command-permissions.node.test.ts`
  fails when a window's grants and the commands its code names (its entry point and what it
  imports) differ. Code a window shouldn't call goes in a file that window doesn't import.
- What the app says is one of four kinds, and its kind decides where it shows (#1556,
  `apps/desktop/src/ui/messages.ts`, [design §5.15](docs/design.md)): a **refusal** (something you
  tried didn't happen) or a **warning** (something went wrong, or may be lost) at the top center,
  under the title bar, where a warning stays until it has been read; **news** (worth knowing, asks
  nothing now) or a **question** (waits for its buttons) in the lower right, where it must not
  interrupt. It is a notification (`apps/desktop/src/ui/notifications.ts`): a small card in the
  theme's grays (never red) that never takes the focus, and it says its kind (`kind`). What a
  person's own action did, in a word or two ("Track Changes on"), is passing words
  (`notice.flash`). The table of design §5.15 has a row for every kind of message each source
  makes: a new message adds its row, and `messages.node.test.ts` fails without it. Updates use
  notifications (`src/update-notifications.ts`); no dialog ever tells of an update. A message that
  leaves by itself stays by its number of words, by one rule (#1863): `stayMs(text, floor)` in
  `packages/plugin-api/src/reading.ts` (two seconds and 0.3 a word, never less than the floor), and
  `leaveWhenRead` beside it (`leaving.ts`), which holds the message while the pointer rests on it. The passing
  line, a notification's `timeout` and the review cards' `flash` use them: give a new one that
  leaves by itself the same, never a timer of its own.
- The menu bar and the palette (`plugins/toolbar`) list the same commands, in the same menus and
  order: a new command goes in the palette's `MENUS` (`plugins/toolbar/src/items.ts`) and gets the
  same `menu` when registered, and each line is named as its row in the menu bar, less a final
  "…". `apps/desktop/src/menu-alignment.test.ts` fails when they differ,
  but for its short list of exceptions, each with its reason.
- Interface text is never too small to read: at least 13 px, and 12 px for a caption, a timestamp
  or a hint. Give it the theme's sizes, `var(--rl-size-ui)` and `var(--rl-size-ui-small)`, or,
  where it follows the text size as the margin notes do, `var(--rl-size-ui-scaled)` and
  `var(--rl-size-ui-small-scaled)` (`plugins/themes/src/tokens.css`), or, in the title bar, the
  sidebar's head and Preferences' top bar, which keep their points at every window zoom beside
  the window buttons, `var(--rl-size-ui-frame)` and `var(--rl-size-ui-small-frame)`
  (`apps/desktop/src/zoom.css`), never a size in em or %.
  The notes' and cards' lengths are multiplied by `--rl-note-scale` (`notePx` in
  `plugins/review/src/styles.ts`), never their font sizes. Borders, focus rings, shadows and the
  review bar keep their size.
  `apps/desktop/src/interface-text.node.test.ts` reads every style source of the app and its
  plugins and holds them to it.
- The agent is called Claude wherever the interface names it (#1870). Claude Code is the program
  Claude runs through, named only where a sentence is about that program and would be wrong without
  it (it says to install it, gives its version or an update of it, or names its plugin).
  `apps/desktop/src/agent-name.node.test.ts` lists those sentences and fails on any other in the
  sources of the app, the plugins, the packages and the website; comments aren't read.
- **`docs/format.md` is the source of truth for `packages/format`.** If code and spec disagree,
  the spec decides; change the spec deliberately, not by accident.
- The app's icon is a red caret on warm paper, one of a family of six marks:
  `apps/desktop/src-tauri/icons/family` holds each as an SVG master and a 1024 px PNG, clear outside
  the tile. The caret is the icon the app is installed with, and the platform icons beside the
  family are generated from it. The gray lines of text are felt-tip strokes (#1895), which
  `scripts/felt-tip-lines` in `apps/desktop` draws in every master and in the website's copies
  (`--check` says whether they are what it writes); change a mark's rows there, not by hand.
  After changing a master, run `scripts/make-icons` in `apps/desktop`
  (it needs `rsvg-convert`: `brew install librsvg`). The running app shows another mark in its Dock
  at every launch (`src-tauri/src/dock_icon.rs`); it never changes the installed bundle or its
  icon, which would break the bundle's signature. The website's favicon and brand mark draw the
  same marks without the filters (`website/public/favicons`, `website/components/icons.tsx`).

## Guidance

- Keep PRs small and focused on one change.
- When you change format behavior, update `docs/format.md` (and `docs/design.md` if it describes
  the behavior) in the same PR. Before you change how an edit is written, read
  [docs/hardening.md](docs/hardening.md): the five properties the format is built to hold, what
  holds them, what is known not to hold, and how to add a rule without loosening one; and
  [docs/soundness.md](docs/soundness.md), how one edit is checked before it is written (the fine
  write, the widen and its gate, and what each checks) and what the tests hold (every order of
  decisions, within its bounds, the random suites, the differential), with the commands.
- Add or update vitest tests for new or changed behavior, next to the code.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm format:check` before finishing. Run
  `pnpm format` to fix formatting.
