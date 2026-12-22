# `website/`

The product website: one static page, built with Next.js 16 (App Router, Tailwind CSS 4) as a
static export (`output: 'export'`) and served by GitHub Pages. No server runs in production.

It is its own npm project, with its own `package-lock.json` and its own tooling: `npm run build`
type-checks, and there is no separate formatter or linter yet.

## Develop

```sh
pnpm install         # at the repo root, once: the embed is a workspace package
cd website
npm install
npm run embed        # pnpm --filter @redlines/website-embed build, from the repo root
npm run dev          # the panels load from public/embed
npm run embed:watch  # rebuild the bundle on change (vite build --watch)
npm run compare:check && npm run icons:check && npm test
npm run build && npm run test:e2e   # the browser smoke test, against out/
```

Without `npm run embed` the page still builds, with the fallbacks only, so copy can be worked on
with `npm install` alone. `REQUIRE_EMBED=1 npm run build` fails when the bundle is missing, as the
deploy and the pull request's build do. `npm run embed:check` holds the bundle to its size budget.
The smoke test runs in Chromium and WebKit (`npx playwright install chromium webkit`, once); to run
it against a server of your own, `node scripts/serve.mjs out 4173`, then
`PLAYWRIGHT_BASE_URL=http://127.0.0.1:4173 npm run test:e2e -- --project=webkit`.

## Checks by hand

`npm run perf` (after `npm run embed && npm run build`) loads the built page in Chromium at 4× CPU
throttling and prints how long the hero's editor took from the page asking for the bundle to the
editor mounted; it exits 1 over 250 ms. A browser that asks to save data (`Save-Data`) loads nothing
until the visitor chooses "Try it here".

What the spec leaves to Stephan before the first deploy:

- iOS Safari and Chrome on Android: typing, the on-screen keyboard, tapping a change, the rail's dots.
- Desktop Safari, Chrome and Firefox.
- VoiceOver on a panel.

## Build

```sh
npm run sync-release        # refresh lib/release.json from the latest GitHub release (network)
npm run sync-release:check  # validate the committed lib/release.json, without network
npm run build               # type-check and write the static site to out/
node scripts/serve.mjs out 4173   # preview the export, as Pages serves it
```

`sync-release` reads GitHub's public API; `GITHUB_TOKEN=$(gh auth token)` only lifts its rate limit.
You rarely need it locally.

## Deploy

[`deploy-website.yml`](../.github/workflows/deploy-website.yml) builds the site and deploys `out/`
to GitHub Pages. It runs:

- when the release workflow, [`release.yml`](../.github/workflows/release.yml), calls it
  (`workflow_call` with `release_tag`), once a published release has its files, so that the
  Download section shows that release;
- on every push to `main` that touches the site, the embed (`apps/website-embed`), the icon
  masters or the packages the embed bundles (the paths are in the workflow);
- by hand: Actions → Deploy website → Run workflow.

When the embed fails to build, or a check fails, the deploy stops and the site stays as it was.
[`website.yml`](../.github/workflows/website.yml) builds, without deploying, every pull request and
push that touches `website/`.

### One-time setup (repository admin)

1. Settings → Pages → Build and deployment → Source: **GitHub Actions**.
2. Settings → Environments → **github-pages** → Deployment branches and tags: add the tag rule
   `v*`. Release-triggered runs happen on the release's tag, which the environment blocks by
   default.

Until a custom domain is set, Pages serves the site at `https://<owner>.github.io/<repository>/`.
The workflow passes that base path to the build (`BASE_PATH`), so asset URLs work there.

### Custom domain

The site's custom domain is `www.redlines.md`. Once GitHub has issued its certificate, turn on
**Enforce HTTPS** (Settings › Pages). The build needs no change: the base path becomes `/` by
itself. Deploys from Actions ignore a `CNAME` file, but you can add `public/CNAME` to keep the
domain on record in the repository, as Syrus does.

## How it works

- **Name and repository** live in [`site.config.mjs`](site.config.mjs), the only place that spells
  them out. Changing the name there updates the page, the download file names and the release
  sync.
- **Copy** lives in [`lib/site.ts`](lib/site.ts), and the demo panels' in
  [`lib/demos.ts`](lib/demos.ts). The hero's sheet is drawn from data, `lib/demo-text.json`, which
  a test in `apps/website-embed` holds to the sample file the editor opens
  (`apps/website-embed/src/docs/launch-plan.md`): when the file changes, the test says to update the
  JSON, which holds the agent panel's note too, as the scripted Claude leaves it. The illustrations'
  copy and the hand-kept Plain view are gone. The sections' other sheets hold their own sample text.
- **Interactive parts** are the only client components: the demo panels (`components/demo-panel.tsx`,
  with the controls the page draws for them in `components/demo-controls.tsx`) and the tab icon's
  rotation (below), which renders nothing. The agent demo is a panel too: the same editor with a
  scripted Claude the visitor asks (Ask Claude), which answers through the product's own run
  machinery and tools; it is a script, so the page needs no account and makes no request. The
  panels are the real editor, bundled by `apps/website-embed` into `public/embed/` and loaded
  after the page, when the sheet is near the viewport; the server-rendered fallback under it is
  what a visitor without JavaScript, a crawler and the moment before the load see, and what stays
  when the bundle can't load. Everything else is static HTML, and the page reads the same with
  JavaScript off.
- **The page asks nothing of another origin.** A production build carries a Content Security Policy
  in a `<meta>` (`src/app/layout.tsx`) that allows the page's own origin only, so a paragraph pasted
  from another site into a demo can't make the page fetch an image from it. The demos write
  nothing to the visitor's machine; the tab icon's `redlines.mark` in `localStorage` is the only key.
- **The icon** is the app's: a red caret on warm paper. The header's mark (`BrandMark` in
  `components/icons.tsx`) and the tab's icon (`src/app/icon.svg`) draw it the same way, without the
  filters in the app's artwork (`apps/desktop/src-tauri/icons/family/`), so that it stays crisp
  small. With JavaScript, each visit shows the next of the app's six marks in the tab, as its Dock
  icon changes with each launch (`components/favicon-rotation.tsx`, the files in
  `public/favicons/`); crawlers and visitors without JavaScript see the caret.
  Two images stand for the site outside it: `src/app/apple-icon.png` (180 × 180, the tile edge to
  edge, for iOS), which Next links from the page, and `public/opengraph-image.png` (1200 × 630, for
  link previews), which every page's metadata names (`socialImage` in `lib/site.ts`), so that the
  base path is in its address once. When the caret changes, redraw them with `npm run make-social` (after `npx
  playwright install chromium`, once) and commit the results; CI doesn't run it.
  `npm run icons:check` holds the copies of the caret to the app's masters.
- **Downloads** link to `releases/latest/download/<file>`, a permalink to the newest release. A
  release must attach its installers under the exact file names in `site.config.mjs`, for example
  `Redlines-macOS.dmg`. `lib/release.json` holds the latest release's version, date and file
  sizes. Until it lists a release with those files, the Download section shows "Coming soon". The
  committed copy is that empty state; the deploy workflow refreshes it before each build and never
  commits it.
- **Light and dark** follow the system setting. The colors are CSS variables in
  [`src/app/globals.css`](src/app/globals.css), checked for WCAG AA contrast in both themes.
- **Fonts** (Manrope, Open Sans and IBM Plex Mono) come from `next/font/google`: `npm run build`
  downloads them from Google Fonts and serves them with the site, so the build needs network
  access, and visitors never contact Google.
