// @whole-tree: the app's and the plugins' sources
// What a right-click shows is decided in one place (ui/context-menu.ts, #1575), and WebKit's own
// menu (Reload, Look Up, Speech) never shows in a window of the app. These read the sources, because
// a window that forgot to install it, or a control that took the right-click and left the system's
// menu to show, is found by no test of the code that is there:
//
//  - every page of the app (each `*.html` of this folder) starts a window that installs it;
//  - the code that handles a `contextmenu` event itself is a listed few, each of which answers it
//    before the document's listener does (`preventDefault()`, or `offerContextMenu`). A new one is
//    a decision: add it here, with how it answers.

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const repo = new URL('../../../', import.meta.url);
const desktop = new URL('apps/desktop/', repo);

/** The scripts that the app's pages load, which are its windows. */
function windows(): { page: string; script: string }[] {
  return readdirSync(desktop)
    .filter((file) => file.endsWith('.html'))
    .flatMap((page) => {
      const html = readFileSync(new URL(page, desktop), 'utf8');
      return [...html.matchAll(/<script type="module" src="([^"]+)"/g)].map(([, src]) => ({
        page,
        script: (src ?? '').replace(/^\//, ''),
      }));
    });
}

describe('the right-click of the app’s windows', () => {
  it('finds the pages’ scripts', () => {
    expect(windows().map(({ script }) => script)).toEqual(
      expect.arrayContaining([
        'src/main.ts',
        'src/preferences/main.ts',
        'src/about/main.ts',
        'src/install/main.ts',
        'src/openclaw-setup/main.ts',
      ]),
    );
  });

  it('is installed by every window the app opens', () => {
    for (const { page, script } of windows()) {
      const source = readFileSync(new URL(script, desktop), 'utf8');
      expect(source, `${script}, the script of ${page}`).toMatch(/installContextMenus\(document\b/);
    }
  });
});

/** Every non-test TypeScript source of the app, its packages and its plugins. */
function sources(): string[] {
  const folders = [
    'apps/desktop/src',
    ...['packages', 'plugins'].flatMap((group) =>
      readdirSync(new URL(`${group}/`, repo), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => `${group}/${name}/src`),
    ),
  ];
  return folders.flatMap((folder) => {
    try {
      return readdirSync(new URL(`${folder}/`, repo), { recursive: true })
        .map(String)
        .filter((file) => /\.ts$/.test(file) && !/\.test\.ts$/.test(file))
        .map((file) => `${folder}/${file}`);
    } catch {
      return [];
    }
  });
}

/**
 * The sources that handle a `contextmenu` event, and how each answers it before the app's own
 * listener (on the document) hears it.
 */
const HANDLERS: Record<string, string> = {
  'apps/desktop/src/ui/context-menu.ts': 'the document’s listener: the one that decides',
  'plugins/toolbar/src/index.ts': 'the toolbar, in the document’s text (⇧ keeps the system’s menu)',
  'plugins/tables/src/grips.ts':
    'the row and column handles draw their menus; the corner offers its',
  'plugins/review/src/rail.ts': 'a note offers the ⋯ of your entry under the pointer',
  'plugins/review/src/bubble.ts': 'the toolbar’s card offers the ⋯ of your entry under the pointer',
  'plugins/outline/src/outline.ts': 'an entry offers Go to',
  // The pages that the checks drive dispatch right-clicks, as a person's hand does.
  'apps/desktop/src/palette-check.ts': 'dispatches a right-click at the document’s text',
  'apps/desktop/src/table-check.ts': 'dispatches a right-click at a handle',
};

describe('the code that handles a right-click itself', () => {
  it('is the listed few, which answer it before the app’s listener does', () => {
    const found = sources().filter((file) =>
      /['"]contextmenu['"]/.test(readFileSync(new URL(file, repo), 'utf8')),
    );
    expect(
      found.sort(),
      'a new handler of `contextmenu` must answer it (`preventDefault()`, or `offerContextMenu` from @redlines/plugin-api) so that the system’s menu never shows: add it to HANDLERS, with how it does',
    ).toEqual(Object.keys(HANDLERS).sort());
  });
});
