// What agents may read (#1594): Preferences › Agents › Agents may read, with Ask the first time as
// its default and four levels that hold without asking; what each choice lets an agent read, said
// under it; and the remembered answers, one for each folder for every agent, with a choice that
// changes each. In Ask's bubble the first-run question says its answer holds for every agent, and at
// a level nothing is asked.

import { expect, test } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

test.describe('what agents may read', () => {
  test('Preferences offers Ask the first time and four levels, each saying what it reads, and the answers can be changed', async ({
    start,
  }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      settings: {
        consent: {
          '*|/Users/ada/code/importer': 'folder',
          '*|/Users/ada/Documents/notes': 'document',
          'moby|/Users/ada/code/importer': 'folder',
        },
      },
    });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 900, height: 1000 });
    await prefs.goto('/preferences.html');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(prefs, j.info, shotName(name, j.options));
    await prefs.getByRole('tab', { name: 'Agents' }).click();

    const row = prefs.locator('[data-row="Agents may read"]');
    const choice = row.getByRole('combobox');
    await expect(choice).toBeVisible();
    await expect(choice.locator('option')).toHaveText([
      'Ask the first time',
      'Only the document',
      'Its folder',
      'Its project (the git repository)',
      'My home folder',
    ]);
    // The default: the first run in a folder asks, once for every agent.
    await expect(choice).toHaveValue('ask');
    await expect(row).toContainText('Your answer holds for every agent');
    await shot('agents-may-read-ask');

    const says: [string, string][] = [
      ['document', 'no other file'],
      ['folder', 'every file in the folder the document is in'],
      ['project', 'every file in the git repository the document is in'],
      ['everything', 'anywhere in your home folder'],
    ];
    for (const [value, words] of says) {
      await choice.selectOption(value);
      await expect(row).toContainText(words);
      if (value !== 'document') await expect(row).toContainText(/hidden files/i);
      await shot(`agents-may-read-${value}`);
    }
    // Nothing raw shows, and the words are the theme's size.
    expect(await row.innerText()).not.toMatch(/<!--|\{#|\\n/);
    const size = await row
      .locator('.rl-pref-note')
      .first()
      .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    expect(size).toBeGreaterThanOrEqual(12);

    // The answers: one for a folder serves every agent, and has a choice that changes it. An
    // agent that answered for itself has Forget alone.
    await choice.selectOption('ask');
    const remembered = prefs.locator('[data-row="Remembered answers"]');
    await expect(remembered).toContainText('All agents · May read the folder');
    await expect(remembered).toContainText('All agents · This document only');
    await expect(remembered).toContainText('moby · May read the folder');
    await shot('agents-remembered-answers');
    const folder = remembered.getByLabel('What agents may read in /Users/ada/code/importer');
    await expect(folder).toHaveValue('folder');
    await folder.selectOption('document');
    await expect(remembered).not.toContainText('All agents · May read the folder');
    await expect(
      remembered.locator('[data-key="moby|/Users/ada/code/importer"] select'),
    ).toHaveCount(0);
    await shot('agents-remembered-answer-changed');
  });

  test('the first-run question says its answer holds for every agent, and at a level nothing is asked', async ({
    start,
  }) => {
    // A document in a file, so that it has a folder for the answer to be kept for.
    const j = await start({ doc: DOC, file: 'plan.md', tracking: false, view: 'clean' });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await bubble.locator('textarea').fill('Who decides when it ships?');
    await j.press('Enter');
    const question = bubble.locator('.rl-ask');
    await expect(question.locator('.rl-ask-title')).toHaveText('Allow Claude to read this folder?');
    await expect(question.locator('.rl-ask-note')).toContainText(
      'Your answer holds for every agent. To stop being asked, set Agents may read in Preferences › Agents.',
    );
    await j.shot('ask-first-run-every-agent');
    await bubble.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 8000 });
    // One answer for the folder: it is kept for every agent, and not for Claude alone.
    const kept = await j.page.evaluate(() =>
      Object.keys(
        (JSON.parse(localStorage.getItem('redlines.settings') ?? '{}') as { consent?: object })
          .consent ?? {},
      ),
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(/^\*\|/);
  });

  test('Preferences › Agents in the question opens the pane at Agents may read, marked (#1879)', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, file: 'plan.md', tracking: false, view: 'clean' });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await bubble.locator('textarea').fill('Who decides when it ships?');
    await j.press('Enter');
    const note = bubble.locator('.rl-ask .rl-ask-note');
    const link = note.getByRole('button', { name: 'Open Preferences › Agents at Agents may read' });
    await expect(link).toHaveText('Preferences › Agents');
    await link.hover();
    await j.shot('ask-first-run-preferences-link');
    await link.click();
    // The question stays, unanswered: the link is no answer.
    await expect(bubble.locator('.rl-ask-title')).toHaveText('Allow Claude to read this folder?');

    // The app opens its Preferences window, which takes the request: here, the dev page's.
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 560, height: 440 });
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    await prefs.goto('/preferences.html');
    await expect(prefs.getByRole('tab', { name: 'Agents' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const row = prefs.locator('[data-row="Agents may read"]');
    await expect(row).toHaveClass(/rl-pref-row-marked/);
    await expect(row.getByRole('combobox')).toBeFocused();
    await expect(row).toBeInViewport();
    await writeShot(prefs, j.info, shotName('preferences-agents-may-read-marked', j.options));
    // The mark fades, and nothing of it is left; the keyboard stays.
    await expect(row).toHaveClass('rl-pref-row', { timeout: 4000 });
    await expect(row.getByRole('combobox')).toBeFocused();

    // With Preferences open on another pane, the link brings it to Agents may read again: the
    // window hears the request as it comes.
    await prefs.getByRole('tab', { name: 'General' }).click();
    await expect(row).toHaveCount(0);
    await link.click();
    await expect(prefs.getByRole('tab', { name: 'Agents' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(row).toHaveClass(/rl-pref-row-marked/);
    await expect(row.getByRole('combobox')).toBeFocused();
    await expect(row).toBeInViewport();
  });

  test('at Its project, Ask reads without asking', async ({ start }) => {
    const j = await start({
      doc: DOC,
      file: 'plan.md',
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'project' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await bubble.locator('textarea').fill('Who decides when it ships?');
    await j.press('Enter');
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 8000 });
    // No question was put, and nothing was remembered.
    await expect(bubble.locator('.rl-ask')).toHaveCount(0);
    const stored = await j.page.evaluate(
      () =>
        (JSON.parse(localStorage.getItem('redlines.settings') ?? '{}') as { consent?: object })
          .consent ?? {},
    );
    expect(stored).toEqual({});
  });
});
