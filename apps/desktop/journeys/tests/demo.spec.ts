// The beta demo (docs/demo/README.md), steps 2 to 4, as the presenter does them: the design doc in
// the repository, drawn; Track Changes, an edit, a comment and Bold from the keyboard; then the
// demo's question to @Claude and to @Codex (the page's scripted agents, `?demo`), each answered by a
// status line, a short reply that cites the file and line, and a tracked change, which is accepted
// from its card. A step that refuses (a notice other than Track Changes' own), asks (a question, an
// alert or a sheet), flickers (a run's status line shown more than once) or shows raw markup fails
// it. Every step has a picture, in each look the run is in.

import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';
import { codeOf, scanLines } from '../src/raw-markup.ts';

const repo = (path: string) => new URL(`../../../../${path}`, import.meta.url);
const DOC = readFileSync(repo('docs/demo/line-endings.md'), 'utf8');
const PICTURE = readFileSync(repo('docs/demo/line-endings.png')).toString('base64');
const CITED = 'packages/editor/src/line-breaks.ts';
const SOURCE = readFileSync(repo(CITED), 'utf8');

declare global {
  interface Window {
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
    __redlinesFiles?: { write(path: string, text: string): void };
    __redlinesWindows?: { path: string | null; line: number | null }[];
    /** What the page showed during the demo, seen by the watch the journey puts on it. */
    __demoWatch?: { notices: string[]; asks: string[]; lines: number };
  }
}

/**
 * How long a step that waits on the page's own work may take (an agent's run, the list of agents):
 * a state to wait for, given time enough for a busy machine.
 */
const RUN_MS = 20_000;

/**
 * Holds each of the scripted agent's status lines until the journey has seen it
 * (`linger` in dev-agents.ts): the run waits for the journey, not for a time a busy machine misses.
 */
async function holdStatusLines(page: Page): Promise<void> {
  await page.evaluate(() => {
    const held = window as { __redlinesDemoHold?: () => Promise<void>; __demoLetGo?: () => void };
    held.__redlinesDemoHold = () =>
      new Promise<void>((resolve) => {
        held.__demoLetGo = resolve;
      });
  });
}

/** Lets the held status line go, once the run is waiting on it. */
async function letGo(j: Journey): Promise<void> {
  await j.page.waitForFunction(
    () => typeof (window as { __demoLetGo?: () => void }).__demoLetGo === 'function',
    undefined,
    { timeout: RUN_MS },
  );
  await j.page.evaluate(() => {
    const held = window as { __demoLetGo?: () => void };
    const go = held.__demoLetGo;
    held.__demoLetGo = undefined;
    go?.();
  });
}

/** Notices the demo's own steps bring: turning Track Changes on says so. */
const EXPECTED_NOTICES = new Set(['Track Changes is on']);

/** Watches the page for what must not happen in the demo, for the end of the journey to judge. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = { notices: [] as string[], asks: [] as string[], lines: 0 };
    window.__demoWatch = seen;
    let lineShown = false;
    const look = () => {
      for (const notice of document.querySelectorAll('.rl-notice')) {
        const text = (notice.textContent ?? '').replace(/×$/, '').trim();
        if (text && !seen.notices.includes(text)) seen.notices.push(text);
      }
      for (const question of document.querySelectorAll(
        '.rl-ask, .rl-sheet-backdrop, [role="alertdialog"]',
      )) {
        const text = (question.textContent ?? '').trim().slice(0, 80);
        if (!seen.asks.includes(text)) seen.asks.push(text);
      }
      const line = document.querySelector('.rl-live-line') !== null;
      if (line && !lineShown) seen.lines++;
      lineShown = line;
    };
    new MutationObserver(look).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
}

/** What the window draws holds no raw markup, outside the document's own code. */
async function noRawMarkup(j: Journey, step: string): Promise<void> {
  const lines = (await j.drawn()).split('\n');
  const hits = scanLines(lines, codeOf(await j.cmText()));
  expect(hits, `${step}: no raw markup is drawn`).toEqual([]);
}

/** Posts a comment on `quote` that asks `agent` the demo's question, picking it from the @ list. */
async function ask(j: Journey, quote: string, agent: 'Claude' | 'Codex'): Promise<void> {
  await j.selectText(quote);
  await j.press('ControlOrMeta+Alt+m');
  const box = j.page.getByRole('textbox', { name: 'Comment' });
  await expect(box).toBeFocused();
  await j.type(`@${agent.slice(0, 2)}`, 'fast');
  const option = j.page.getByRole('option', { name: agent });
  await expect(option).toBeVisible({ timeout: RUN_MS });
  await j.press('Enter');
  await j.type('does the importer handle CRLF? If not, fix this section.', 'fast');
  await expect(box).toHaveValue(
    `@${agent} does the importer handle CRLF? If not, fix this section.`,
  );
  await j.press('ControlOrMeta+Enter');
  await openThread(j, quote);
}

/**
 * Where the margin has no room for the notes (a large text size), each is a dot beside its line,
 * and the presenter clicks the one by the question to follow the run: it stays open.
 */
async function openThread(j: Journey, quote: string): Promise<void> {
  if ((await j.page.locator('.rl-rail-compact').count()) === 0) return;
  const line = (await j.content.getByText(quote).first().boundingBox())!;
  const dots = j.page.locator('.rl-note-dot');
  let nearest = -1;
  let distance = Infinity;
  for (let i = 0; i < (await dots.count()); i++) {
    const box = await dots.nth(i).boundingBox();
    if (box && Math.abs(box.y - line.y) < distance) {
      distance = Math.abs(box.y - line.y);
      nearest = i;
    }
  }
  expect(nearest, 'the question has its dot').toBeGreaterThanOrEqual(0);
  await dots.nth(nearest).click();
}

/** The run: its status lines, then its reply with the citation, and its change in the text. */
async function answered(
  j: Journey,
  agent: 'Claude' | 'Codex',
  status: [string, string],
  reply: RegExp,
  shot: string,
): Promise<void> {
  const line = j.page.locator('.rl-live-line');
  const run = { timeout: RUN_MS };
  await expect(line.locator('.rl-live-line-name')).toHaveText(agent, run);
  await expect(line.locator('.rl-live-line-text')).toHaveText(status[0], run);
  await j.shot(`${shot}-status`);
  await letGo(j);
  await expect(line.locator('.rl-live-line-text')).toHaveText(status[1], run);
  await letGo(j);
  const said = j.page.locator('.rl-note-item', { hasText: reply });
  await expect(said).toBeVisible(run);
  await expect(line).toHaveCount(0, run);
  const citation = said.locator('a.rl-citation');
  await expect(citation).toHaveText(`${CITED}:169`);
  // The whole thread in the window, as the presenter scrolls to read it.
  await scrollTo(j, said);
  await j.shot(`${shot}-reply`);
}

test.describe('the beta demo @demo', () => {
  test('steps 2 to 4: the design doc, Track Changes and a comment, and two agents', async ({
    start,
  }) => {
    test.slow();
    const j = await start({
      query: '?demo',
      tracking: false,
      // The rehearsal answered each agent's question about the folder (docs/demo/README.md).
      settings: { consent: { 'claude|': 'folder', 'codex|': 'folder' } },
    });
    await watch(j.page);
    await holdStatusLines(j.page);
    // The repository's files the demo needs beside the doc: its picture, and the cited source.
    await j.page.evaluate(
      ([picture, path, source]) => {
        const bytes = Uint8Array.from(atob(picture as string), (c) => c.charCodeAt(0));
        window.__redlinesImages!.replace(
          'line-endings.png',
          new Blob([bytes], { type: 'image/png' }),
        );
        window.__redlinesFiles!.write(path as string, source as string);
      },
      [PICTURE, CITED, SOURCE],
    );
    await j.page.evaluate((text) => window.__redlines!.openFile('line-endings.md', text), DOC);

    // 2. The design doc, drawn: headings, a table, code in quiet colors, and its picture.
    await expect(j.content.locator('.cm-line', { hasText: 'Line endings' }).first()).toBeVisible({
      timeout: RUN_MS,
    });
    // The picture, once it has loaded.
    await expect(j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first()).toBeVisible({
      timeout: RUN_MS,
    });
    await noRawMarkup(j, 'the doc');
    await j.shot('demo-2-doc');
    const table = j.content.locator('.rl-tbl').first();
    await scrollTo(j, table);
    await j.shot('demo-2-table');
    const code = j.content.locator('.cm-line', { hasText: 'lineBreak ??= match[0];' }).first();
    await scrollTo(j, code);
    // Syntax colors: the code's words are in spans of their own.
    expect(await code.locator('span').count(), 'the code is colored').toBeGreaterThan(1);
    await j.shot('demo-2-code');

    // 3. Track Changes on, an edit, a comment, and Bold from the keyboard.
    await j.caretAfter('Opening a file never writes it');
    await j.press('Shift+ControlOrMeta+e');
    expect((await j.uiState())['tracking'], 'Track Changes is on').toBe(true);
    await j.type(' to disk');
    await j.selectText('byte for byte');
    await j.press('ControlOrMeta+b');
    await j.selectText('the diff shows only what the person changed');
    await j.press('ControlOrMeta+Alt+m');
    await expect(j.page.getByRole('textbox', { name: 'Comment' })).toBeFocused();
    await j.type('A screenshot of such a diff would help here.', 'fast');
    await j.press('ControlOrMeta+Enter');
    await expect(
      j.page.locator('.rl-note-item', { hasText: 'A screenshot of such a diff' }),
    ).toHaveCount(1);
    const text = await j.text();
    expect(text, 'the edit is tracked').toMatch(/<!--ins \w+-->( to disk)?/);
    expect(text, 'the bold is tracked').toContain('**byte for byte**');
    await noRawMarkup(j, 'the edit and the comment');
    await j.shot('demo-3-edit-comment');

    // 4. @Claude, then @Codex: a status line, a reply citing the file and line, a tracked change.
    await ask(j, 'How the editor does it', 'Claude');
    await answered(
      j,
      'Claude',
      ['Searching the importer', 'Editing §3'],
      /CRLF is handled in/,
      'demo-4-claude',
    );
    expect(await j.text(), 'Claude’s change is in the text').toContain(
      '(in `packages/editor/src/line-breaks.ts`) ',
    );
    await noRawMarkup(j, 'Claude’s answer');

    // The citation opens the file, at its line: in the app a new window, which a browser tab only
    // notes (`window.__redlinesWindows`), and here opens no other tab.
    await j.page.evaluate(() => {
      window.open = () => null;
    });
    await j.page.locator('a.rl-citation').first().click();
    expect(await j.page.evaluate(() => window.__redlinesWindows!)).toEqual([
      { path: `/${CITED}`, line: 169 },
    ]);

    // Accept Claude's change from its card.
    await accept(j, 'packages/editor/src/line-breaks.ts');
    expect(await j.text()).toContain(
      'When a file is loaded, `loadFile` (in `packages/editor/src/line-breaks.ts`) splits it',
    );
    await j.shot('demo-4-claude-accepted');

    await ask(j, 'has three cases', 'Codex');
    await answered(
      j,
      'Codex',
      ['Reading line-breaks.ts', 'Editing §3'],
      /splits at CRLF, CR and LF/,
      'demo-4-codex',
    );
    await accept(j, 'in the same file');
    // Without the marks of the comments, one of which is on "has three cases".
    expect((await j.text()).replace(/<!--[^>]*?-->/g, '')).toContain(
      'Saving, `fileText` (in the same file), has three cases:',
    );
    await noRawMarkup(j, 'Codex’s answer');
    await j.shot('demo-4-codex-accepted');

    // Nothing refused, asked or flickered on the way.
    const seen = await j.page.evaluate(() => window.__demoWatch!);
    // The watch sees notices: Track Changes said it was on.
    expect(seen.notices).toContain('Track Changes is on');
    expect(
      seen.notices.filter((notice) => !EXPECTED_NOTICES.has(notice)),
      'no step refused or warned',
    ).toEqual([]);
    expect(seen.asks, 'no step asked').toEqual([]);
    expect(seen.lines, 'each run showed its status line once').toBe(2);
  });
});

/**
 * Scrolls the page with the wheel, as a person does, until `target` is drawn and in the window:
 * the editor draws only the lines near the window.
 */
async function scrollTo(j: Journey, target: Locator): Promise<void> {
  const { width, height } = j.page.viewportSize()!;
  await j.page.mouse.move(width / 2, height / 2);
  for (let turn = 0; turn < 40; turn++) {
    const box = (await target.count()) > 0 ? await target.first().boundingBox() : null;
    if (box && box.y >= 60 && box.y + Math.min(box.height, 200) <= height) return;
    await j.page.mouse.wheel(0, box && box.y < 60 ? -200 : 300);
    await j.page.waitForTimeout(60);
  }
  throw new Error('It never came into the window');
}

/** Accepts the agent's change that holds `words`, from the card its text shows on a click. */
async function accept(j: Journey, words: string): Promise<void> {
  const change = j.content.locator('.rl-ins', { hasText: words }).first();
  await scrollTo(j, change);
  // At its start: an open thread may stand over the rest of it, where the margin is dots.
  await change.click({ position: { x: 4, y: 8 } });
  const card = j.page.locator('.cm-tooltip .rl-card');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(j.content.locator('.rl-ins', { hasText: words })).toHaveCount(0);
}
