// What a right-click shows in the app (#1575): WebKit's own menu (Reload, Look Up, Speech) never
// does. The journey walks the controls of every window and every state it can set up, right-clicks
// each as a hand does, and holds the page to it: by the time the right-click reaches the window it
// has been answered (`defaultPrevented`), which is what keeps the system's menu from showing. It
// then looks at the menus the app draws: a text field's, a comment's, an outline entry's and a
// table's.

import type { Locator, Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

declare global {
  interface Window {
    __rightClicks?: { target: string; answered: boolean }[];
  }
}

/** What a walk found: the controls it right-clicked, and the right-clicks nothing answered. */
interface Walked {
  checked: string[];
  unanswered: string[];
}

/**
 * Right-clicks every control the page draws now, each at its middle, with the real mouse, and says
 * which right-clicks reached the window unanswered: the system's menu would have shown for those.
 * A menu that the app draws is put away after each. The controls of the document's own text are the
 * toolbar's, and are not walked.
 */
async function walk(page: Page, scope?: { within?: string; all?: boolean }): Promise<Walked> {
  await page.evaluate(() => {
    window.__rightClicks = [];
    const describe = (el: Element | null): string => {
      if (!el) return '(nothing)';
      const label = el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24) ?? '';
      const classes = [...el.classList].slice(0, 2).join('.');
      return `${el.tagName.toLowerCase()}${classes ? `.${classes}` : ''}${label ? ` “${label}”` : ''}`;
    };
    // Last of the listeners a window has: after the app's, so that it sees what was answered.
    window.addEventListener('contextmenu', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      window.__rightClicks?.push({ target: describe(target), answered: event.defaultPrevented });
    });
  });
  const points = await page.evaluate((scope) => {
    const CONTROLS = scope?.all
      ? '*'
      : [
          'button',
          'a[href]',
          'input',
          'textarea',
          'select',
          'summary',
          '[role="button"]',
          '[role="menuitem"]',
          '[role="menuitemradio"]',
          '[role="menuitemcheckbox"]',
          '[role="tab"]',
          '[role="switch"]',
          '[role="checkbox"]',
          '[role="radio"]',
          '[role="slider"]',
          '[role="option"]',
          '[role="link"]',
          '[tabindex]',
        ].join(',');
    const name = (el: Element) => {
      const label =
        el.getAttribute('aria-label') ??
        el.getAttribute('placeholder') ??
        el.textContent?.trim().slice(0, 20) ??
        '';
      const cls = typeof el.className === 'string' ? el.className.split(' ')[0] : '';
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${label ? ` “${label}”` : ''}`;
    };
    const out: { x: number; y: number; name: string }[] = [];
    const root = scope?.within ? document.querySelector(scope.within) : document;
    for (const el of root?.querySelectorAll(CONTROLS) ?? []) {
      if (el.closest('.cm-content, .rl-context-menu')) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      // The middle, kept inside the window.
      const x = Math.min(Math.max(box.left + box.width / 2, 1), window.innerWidth - 2);
      const y = Math.min(Math.max(box.top + box.height / 2, 1), window.innerHeight - 2);
      if (box.right <= 0 || box.bottom <= 0 || box.left >= window.innerWidth) continue;
      if (box.top >= window.innerHeight) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      // Covered by something else: the right-click is that thing's, which is walked if it is one.
      const top = document.elementFromPoint(x, y);
      if (!top || !(el === top || el.contains(top))) continue;
      out.push({ x, y, name: name(el) });
    }
    return out;
  }, scope ?? null);
  const checked: string[] = [];
  for (const point of points) {
    await page.mouse.click(point.x, point.y, { button: 'right' });
    checked.push(point.name);
    // A menu of the app's is put away with Escape, which only it hears while it is open.
    if (await page.locator('.rl-context-menu').count()) await page.keyboard.press('Escape');
  }
  const log = await page.evaluate(() => window.__rightClicks ?? []);
  return {
    checked,
    unanswered: log.filter((click) => !click.answered).map((click) => click.target),
  };
}

/** Ada's comment (with a reply of Bo's and one of hers) and Bo's comment, as the page signs in as Ada. */
const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c2dk:',
  '    by: ada',
  '    at: 2026-11-27T09:41Z',
  '    replies:',
  '      - id: r5tw',
  '        by: bo',
  '        at: 2026-11-27T09:43Z',
  '        text: |-',
  '          The one that ships in April.',
  '      - id: r6tw',
  '        by: ada',
  '        at: 2026-11-27T09:45Z',
  '        text: |-',
  '          Thanks, Bo.',
  '    text: |-',
  '      Which importer is this?',
  '  c3fm:',
  '    by: bo',
  '    at: 2026-11-27T10:02Z',
  '    text: |-',
  '      Or May?',
  '-->',
].join('\n');

const COMMENTS = `The <!--cmt c2dk-->importer<!--/c2dk--> ships in <!--cmt c3fm-->April<!--/c3fm-->, with the exporter after it.\n\nA second paragraph of text.\n\n${LEDGER}\n`;

const HEADINGS = [
  '# The plan',
  '',
  'Text.',
  '',
  '## Two windows',
  '',
  'Text.',
  '',
  '## Comments',
  '',
  'Text.',
  '',
  '## Lists',
  '',
  'Text.',
  '',
].join('\n');

const TABLE =
  '# Roadmap\n\n| Quarter | Goal |\n| - | - |\n| Q1 | Ship |\n| Q2 | Grow |\n\nAfter.\n';

/** Walks `page` and holds it to the rule: every right-click was answered. */
async function expectAnswered(page: Page, expected: number, scope?: Parameters<typeof walk>[1]) {
  const walked = await walk(page, scope);
  expect(walked.checked.length, 'the controls were walked').toBeGreaterThanOrEqual(expected);
  expect(walked.unanswered, 'right-clicks that the system’s menu would show for').toEqual([]);
}

const note = (j: Journey, n: number) => j.page.locator('.rl-note').nth(n);

test.describe('the right-click of the app @views', () => {
  test('is answered on every control of the window as it opens', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    await expectAnswered(j.page, 4);
  });

  test('is answered on the sidebar, and the file names in it', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    await j.page.getByRole('button', { name: 'Show Sidebar' }).click();
    await j.settle();
    await expectAnswered(j.page, 5);
  });

  test('is answered on the find bar, its field and its close button', async ({ start }) => {
    const j = await start({ doc: 'The cat sat.\n', tracking: false });
    await j.press('ControlOrMeta+f');
    await expect(j.page.locator('.rl-find-bar')).toBeVisible();
    await j.type('cat');
    await expectAnswered(j.page, 6, { within: '.rl-find-bar' });
  });

  test('is answered on a comment’s card, its buttons and its reply box', async ({ start }) => {
    const j = await start({ doc: COMMENTS, tracking: false, view: 'redlines' });
    if (await j.page.locator('.rl-rail-compact').count()) {
      await j.page.locator('.rl-note-dot').first().click();
    }
    await note(j, 0).hover();
    // The editor makes room for an opened card in its next measure: until then the card's foot is
    // clipped by the editor, and the walk would find its controls there covered.
    await j.settle();
    await expectAnswered(j.page, 3, { within: '.rl-note' });
    // With the reply box open: a text field. The card's buttons show while the pointer is on it.
    await note(j, 0).hover();
    await note(j, 0).getByRole('button', { name: 'Reply' }).click();
    await expect(note(j, 0).locator('textarea')).toBeVisible();
    // The card grew by the reply box, and its Cancel and Post are clipped until that measure.
    await j.settle();
    await expectAnswered(j.page, 3, { within: '.rl-note' });
  });

  test('is answered on the outline’s entries', async ({ start }) => {
    const j = await start({ doc: HEADINGS, tracking: false, view: 'clean' });
    await j.page.getByRole('button', { name: 'Outline', exact: true }).click();
    await expect(j.page.locator('.rl-outline[data-floating="true"] .rl-outline-item')).toHaveCount(
      4,
    );
    await expectAnswered(j.page, 4, { within: '.rl-outline' });
  });

  test('is answered on the toolbar a right-click in the text opens', async ({ start }) => {
    const j = await start({ doc: 'Some words in a line.\n', tracking: false });
    await j.click('words', { button: 'right' });
    await expect(j.page.locator('.rl-toolbar')).toBeVisible();
    await expectAnswered(j.page, 5, { within: '.rl-toolbar' });
  });

  test('is answered on the table’s handles', async ({ start }) => {
    const j = await start({ doc: TABLE, tracking: false });
    const cell = await j.pointOf('Ship');
    await j.page.mouse.move(cell.x + 4, cell.y);
    await expect(j.page.locator('.rl-grip')).toBeVisible();
    await expectAnswered(j.page, 2, { within: '.rl-grips', all: true });
  });

  test('is answered on every control of Preferences', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    await j.page.setViewportSize({ width: 900, height: 700 });
    await j.page.goto('/preferences.html');
    await expect(j.page.locator('body')).toBeVisible();
    await expectAnswered(j.page, 5);
  });

  test('is answered on About Redlines', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    await j.page.goto('/about.html');
    await expect(j.page.locator('#name')).toHaveText('Redlines');
    await expectAnswered(j.page, 1);
  });
});

/** The window's rectangle holding what `locators` show, with room around it, for a screenshot. */
async function around(j: Journey, ...locators: Locator[]) {
  const boxes = (await Promise.all(locators.map((each) => each.boundingBox()))).filter(
    (box): box is NonNullable<typeof box> => box !== null,
  );
  expect(boxes.length, 'what the screenshot is of is drawn').toBe(locators.length);
  const size = j.page.viewportSize() ?? { width: 1280, height: 720 };
  const pad = 24;
  const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - pad);
  const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - pad);
  const right = Math.min(size.width, Math.max(...boxes.map((box) => box.x + box.width)) + pad);
  const bottom = Math.min(size.height, Math.max(...boxes.map((box) => box.y + box.height)) + pad);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

const menu = (j: Journey) => j.page.locator('.rl-context-menu');
const rows = (j: Journey) => menu(j).getByRole('menuitem');

test.describe('the menus a right-click shows @views', () => {
  test('a text field has Cut, Copy, Paste and Select All, which work in the field', async ({
    start,
  }) => {
    const j = await start({ doc: 'The cat sat on the mat.\n', tracking: false });
    await j.press('ControlOrMeta+f');
    const query = j.page.locator('.rl-find-query');
    await j.type('cat');
    // A right-click in the field, on its text.
    await query.click({ button: 'right', position: { x: 12, y: 10 } });
    await expect(menu(j)).toBeVisible();
    await expect(rows(j)).toHaveText(['Cut', 'Copy', 'Paste', 'Select All']);
    await j.shot('field-menu', {
      clip: await around(j, j.page.locator('.rl-find-bar'), menu(j)),
    });
    await rows(j).filter({ hasText: 'Select All' }).click();
    await expect(menu(j)).toHaveCount(0);
    // The keyboard stays in the field, with all of its text selected.
    expect(
      await query.evaluate((el: HTMLInputElement) => [
        document.activeElement === el,
        el.selectionStart,
        el.selectionEnd,
      ]),
    ).toEqual([true, 0, 3]);
    // Cut takes the selected text out of the field.
    await query.click({ button: 'right', position: { x: 12, y: 10 } });
    await expect(rows(j).filter({ hasText: 'Cut' })).not.toHaveAttribute('aria-disabled', 'true');
    await rows(j).filter({ hasText: 'Cut' }).click();
    await expect(query).toHaveValue('');
    // Nothing is selected in an empty field: Cut and Copy are gray, Paste and Select All are not.
    await query.click({ button: 'right', position: { x: 12, y: 10 } });
    await expect(rows(j).filter({ hasText: 'Cut' })).toHaveAttribute('aria-disabled', 'true');
    await expect(rows(j).filter({ hasText: 'Copy' })).toHaveAttribute('aria-disabled', 'true');
    await expect(rows(j).filter({ hasText: 'Paste' })).not.toHaveAttribute('aria-disabled', 'true');
    await j.shot('field-menu-empty', {
      clip: await around(j, j.page.locator('.rl-find-bar'), menu(j)),
    });
    await j.press('Escape');
    await expect(menu(j)).toHaveCount(0);
    // Escape went to the menu, which took it: the find bar is still there.
    await expect(j.page.locator('.rl-find-bar')).toBeVisible();
  });

  test('a close button has none, and is not pressed by the right-click', async ({ start }) => {
    const j = await start({ doc: 'The cat sat.\n', tracking: false });
    await j.press('ControlOrMeta+f');
    const close = j.page.getByRole('button', { name: 'Close', exact: true });
    await close.click({ button: 'right' });
    await expect(menu(j)).toHaveCount(0);
    await expect(j.page.locator('.rl-find-bar')).toBeVisible();
    await j.shot('close-button-none', {
      clip: await around(j, j.page.locator('.rl-find-bar')),
    });
  });

  test('your own comment has its ⋯’s Edit and Delete, and somebody else’s has none', async ({
    start,
  }) => {
    const j = await start({ doc: COMMENTS, tracking: false, view: 'redlines' });
    if (await j.page.locator('.rl-rail-compact').count()) {
      await j.page.locator('.rl-note-dot').first().click();
    }
    await note(j, 0).hover();
    const mine = j.page.locator('.rl-note-item[data-entry="c2dk"] .rl-note-text');
    await mine.click({ button: 'right' });
    await expect(rows(j)).toHaveText(['Edit', 'Delete']);
    await j.shot('comment-menu', { clip: await around(j, note(j, 0), menu(j)) });
    await rows(j).filter({ hasText: 'Edit' }).click();
    await expect(j.page.locator('.rl-note-item[data-entry="c2dk"] textarea')).toHaveValue(
      'Which importer is this?',
    );
    await expect(menu(j)).toHaveCount(0);
    // Bo's reply, in the same card: no menu, and the right-click selects no word of it.
    await note(j, 0).hover();
    const bos = j.page.locator('.rl-note-item[data-entry="r5tw"] .rl-note-text');
    await bos.click({ button: 'right' });
    await expect(menu(j)).toHaveCount(0);
    expect(await j.page.evaluate(() => window.getSelection()?.toString())).toBe('');
  });

  test('an outline entry has Go to, which does what its click does, and is not selected', async ({
    start,
  }) => {
    const j = await start({ doc: HEADINGS, tracking: false, view: 'clean' });
    await j.page.getByRole('button', { name: 'Outline', exact: true }).click();
    const entry = j.page.locator('.rl-outline[data-floating="true"] .rl-outline-item', {
      hasText: 'Comments',
    });
    await entry.click({ button: 'right' });
    await expect(rows(j)).toHaveText(['Go to']);
    // No word of the entry is selected, as WebKit selects one under a right-click.
    expect(await j.page.evaluate(() => window.getSelection()?.toString())).toBe('');
    await j.shot('outline-menu', {
      clip: await around(j, j.page.locator('.rl-outline-panel'), menu(j)),
    });
    await rows(j).filter({ hasText: 'Go to' }).click();
    expect((await j.caret()).lineText).toBe('## Comments');
    await expect(j.page.locator('.rl-outline[data-floating="true"]')).toHaveCount(0);
  });

  test('a table’s corner handle selects the table and opens the toolbar’s Table menu (#1883)', async ({
    start,
  }) => {
    const j = await start({ doc: TABLE, tracking: false, view: 'clean' });
    const cell = await j.pointOf('Ship');
    await j.page.mouse.move(cell.x + 4, cell.y);
    const corner = j.page.locator('.rl-table-select');
    await expect(corner).toBeVisible();
    await corner.click({ button: 'right' });
    const table = j.page.locator('.rl-toolbar-menu[aria-label="Table"]');
    await expect(table).toBeVisible();
    await expect(menu(j), 'no menu of the handle’s own').toHaveCount(0);
    await j.shot('table-menu', { clip: await around(j, j.page.locator('.rl-toolbar'), table) });
    await table.locator('[data-command="table.deleteTable"]').click();
    expect(await j.text()).toBe('# Roadmap\n\nAfter.\n');
  });

  test('the row handle opens the same Table menu', async ({ start }) => {
    const j = await start({ doc: TABLE, tracking: false, view: 'clean' });
    const cell = await j.pointOf('Ship');
    await j.page.mouse.move(cell.x + 4, cell.y);
    await j.page.locator('.rl-grip').click({ button: 'right' });
    const table = j.page.locator('.rl-toolbar-menu[aria-label="Table"]');
    await expect(table).toBeVisible();
    await expect(j.page.locator('.rl-grip-menu')).toHaveCount(0);
    await j.shot('row-handle-menu', {
      clip: await around(j, j.page.locator('.rl-toolbar'), table),
    });
  });

  test('⇧ with the right-click in the text keeps the system’s menu, which has Look Up', async ({
    start,
  }) => {
    const j = await start({ doc: 'Some words in a line.\n', tracking: false });
    await j.page.evaluate(() => {
      window.__rightClicks = [];
      window.addEventListener('contextmenu', (event) => {
        window.__rightClicks?.push({ target: '', answered: event.defaultPrevented });
      });
    });
    const { x, y } = await j.pointOf('words');
    // The right-click, with ⇧ held: the toolbar leaves it to the system.
    await j.page.keyboard.down('Shift');
    await j.page.mouse.click(x + 2, y, { button: 'right' });
    await j.page.keyboard.up('Shift');
    await expect(j.page.locator('.rl-toolbar')).toBeHidden();
    await expect(menu(j)).toHaveCount(0);
    const [shifted] = await j.page.evaluate(() => window.__rightClicks ?? []);
    expect(shifted?.answered, 'left unanswered, so that the system’s menu shows').toBe(false);
    // Without ⇧ the toolbar answers it.
    await j.page.mouse.click(x + 2, y, { button: 'right' });
    await expect(j.page.locator('.rl-toolbar')).toBeVisible();
  });

  test('Preferences has the same menu on its fields', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    await j.page.setViewportSize({ width: 900, height: 700 });
    await j.page.goto('/preferences.html');
    await j.page.emulateMedia({ colorScheme: j.options.scheme });
    const name = j.page.locator('input.rl-pref-text').first();
    await name.click({ button: 'right' });
    await expect(rows(j)).toHaveText(['Cut', 'Copy', 'Paste', 'Select All']);
    await writeShot(j.page, j.info, shotName('preferences-field-menu', j.options));
  });
});
